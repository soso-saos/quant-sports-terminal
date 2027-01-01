"""Configuration, base SQLite, client HTTP avec cache et rapprochement de noms."""
from __future__ import annotations

import json
import logging
import math
import os
import re
import sqlite3
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
from pathlib import Path

import requests

log = logging.getLogger("quant")
ROOT = Path(__file__).resolve().parent


def load_env(path=ROOT / ".env"):
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip("\"'"))


def utcnow():
    return datetime.now(timezone.utc)


def parse_dt(s):
    d = datetime.fromisoformat(s.replace("Z", "+00:00"))
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def iso(d):
    return d.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class ProviderError(RuntimeError):
    """Erreur d'API. Le message ne contient jamais de clé."""


def since_midnight():
    """Secondes écoulées depuis 00:00 UTC : durée de vie d'une donnée valable « pour aujourd'hui »."""
    n = utcnow()
    return max(1, n.hour * 3600 + n.minute * 60 + n.second)


class DB:
    """Cache, relevés de cotes, pronostics et compteur de quotas, dans un seul fichier versionné par le robot."""

    def __init__(self, path):
        self.c = sqlite3.connect(path)
        cols = [r[1] for r in self.c.execute("PRAGMA table_info(cache)")]
        if cols and "exp" not in cols:  # ancienne structure : le cache se reconstruit tout seul
            self.c.execute("DROP TABLE cache")
        self.c.executescript("""
            CREATE TABLE IF NOT EXISTS cache(key TEXT PRIMARY KEY, at REAL, exp REAL, used REAL, body TEXT);
            CREATE TABLE IF NOT EXISTS usage(day TEXT, name TEXT, n REAL, PRIMARY KEY(day, name));
            CREATE TABLE IF NOT EXISTS odds(qid TEXT, day TEXT, at TEXT, odds REAL, PRIMARY KEY(qid, day));
            CREATE TABLE IF NOT EXISTS picks(
                id TEXT PRIMARY KEY, ref TEXT, sport TEXT, start TEXT, kind TEXT, side TEXT, line REAL, label TEXT,
                odds REAL, p REAL, p_model REAL, p_market REAL, ev REAL, confidence REAL, signal INTEGER, qid TEXT, won INTEGER);
        """)
        if self.c.execute("PRAGMA user_version").fetchone()[0] < 1:
            # Les premiers pronostics NHL mélangeaient cotes à 60 minutes et prolongation incluse : on les écarte.
            self.c.execute("DELETE FROM picks WHERE sport='nhl'")
            self.c.execute("DELETE FROM odds WHERE qid LIKE 'nhl-%'")
            self.c.execute("PRAGMA user_version = 1")
        if self.c.execute("PRAGMA user_version").fetchone()[0] < 2:
            # Nouveau modèle football (niveau des adversaires) : on repart de zéro pour juger le bon modèle.
            self.c.execute("DELETE FROM picks WHERE sport IN ('foot', 'nba') AND won IS NULL")
            for col in ("title", "league"):
                self.c.execute(f"ALTER TABLE picks ADD COLUMN {col} TEXT")
            self.c.execute("PRAGMA user_version = 2")
        if self.c.execute("PRAGMA user_version").fetchone()[0] < 3:
            # Nouveau modèle NBA (niveau sur la saison). Seuls les matchs pas encore commencés sont repris.
            self.c.execute("DELETE FROM picks WHERE sport='nba' AND won IS NULL AND start > ?", (iso(utcnow()),))
            self.c.execute("PRAGMA user_version = 3")

    def cached(self, key, ttl):
        row = self.c.execute("SELECT at, used, body FROM cache WHERE key=?", (key,)).fetchone()
        now = time.time()
        if not row or not (ttl is None or now - row[0] < ttl):
            return None
        if ttl is None and now - row[1] > 7 * 86400:
            self.c.execute("UPDATE cache SET used=? WHERE key=?", (now, key))
        return json.loads(row[2])

    def store(self, key, body, ttl=None):
        now = time.time()
        self.c.execute("REPLACE INTO cache VALUES(?,?,?,?,?)", (key, now, None if ttl is None else now + ttl, now, json.dumps(body, ensure_ascii=False, separators=(",", ":"))))
        self.c.commit()

    def spend(self, name, n):
        """Compteur de consommation par jour UTC. Il survit aux relances car il est stocké dans la base."""
        self.c.execute("INSERT INTO usage VALUES(?,?,?) ON CONFLICT(day, name) DO UPDATE SET n = n + excluded.n", (utcnow().strftime("%Y-%m-%d"), name, n))
        self.c.commit()

    def spent(self, name, month=False):
        prefix = utcnow().strftime("%Y-%m" if month else "%Y-%m-%d")
        return self.c.execute("SELECT COALESCE(SUM(n), 0) FROM usage WHERE name=? AND day LIKE ?", (name, prefix + "%")).fetchone()[0]

    def cleanup(self):
        """Garde un fichier léger : il est commité chaque jour dans le dépôt."""
        now = time.time()
        old = (utcnow() - timedelta(days=120)).strftime("%Y-%m-%d")
        self.c.execute("DELETE FROM cache WHERE exp < ? OR (exp IS NULL AND used < ?)", (now, now - 75 * 86400))
        self.c.execute("DELETE FROM odds WHERE day < ?", (old,))
        self.c.commit()
        free, total = (self.c.execute(f"PRAGMA {p}").fetchone()[0] for p in ("freelist_count", "page_count"))
        if free > 0.25 * total:
            self.c.execute("VACUUM")

    def snapshot(self, qid, odds):
        """Enregistre la cote (un relevé le matin, un le soir) et renvoie l'historique complet de cette sélection."""
        now = utcnow()
        self.c.execute("REPLACE INTO odds VALUES(?,?,?,?)", (qid, now.strftime("%Y-%m-%d") + ("s" if now.hour >= 14 else ""), iso(now), odds))
        return [{"t": t, "o": o} for t, o in self.c.execute("SELECT at, odds FROM odds WHERE qid=? ORDER BY day", (qid,))]


class Http:
    """GET avec cache SQLite, reprises, limite de débit, plafond quotidien et coupe-circuit par source."""

    AGENT = {"User-Agent": "Mozilla/5.0 (compatible; quant-sports-terminal; usage personnel)"}

    def __init__(self, db, session=None, sleep=time.sleep):
        self.db, self.s, self.sleep = db, session or requests.Session(), sleep
        self.budget, self.pause, self.down = {}, {}, {}
        self.last_headers = {}

    @staticmethod
    def key(url, params=None):
        """La clé d'API n'entre jamais dans la clé de cache : la base est publique."""
        return f"{url}?{json.dumps({k: v for k, v in (params or {}).items() if k.lower() != 'apikey'}, sort_keys=True)}"

    def get(self, name, url, params=None, headers=None, ttl=0, check=None, slim=None, text=False, fresh=False):
        """ttl en secondes, None = permanent. `slim` réduit la réponse à l'utile avant de la mettre en cache. `fresh` ignore le cache."""
        key = self.key(url, params)
        if not fresh and (ttl is None or ttl > 0):
            hit = self.db.cached(key, ttl)
            if hit is not None:
                return hit
        if self.down.get(name, 0) >= 3:
            raise ProviderError(f"{name} : source indisponible, abandon après 3 échecs")
        for attempt in range(4):
            if name in self.budget:
                if self.db.spent(name) >= self.budget[name]:
                    raise ProviderError(f"{name} : budget de {self.budget[name]} requêtes atteint pour aujourd'hui")
                self.db.spend(name, 1)
            self.sleep(self.pause.get(name, 0.1))
            try:
                r = self.s.get(url, params=params, headers={**self.AGENT, **(headers or {})}, timeout=30)
            except requests.RequestException as e:
                # type(e) seulement : le message complet contiendrait l'URL et donc la clé.
                err = f"réseau ({type(e).__name__})"
            else:
                if r.status_code == 200:
                    try:
                        body = r.text if text else r.json()
                    except ValueError:
                        raise ProviderError(f"{name} : réponse illisible") from None
                    self.down[name] = 0
                    self.last_headers[name] = r.headers
                    if check:
                        check(body)
                    if slim:
                        body = slim(body)
                    if ttl is None or ttl > 0:
                        self.db.store(key, body, ttl)
                    return body
                err = f"HTTP {r.status_code}"
                if r.status_code not in (429, 500, 502, 503, 504):
                    raise ProviderError(f"{name} : {err} sur {url.split('/', 3)[-1]}")
            self.sleep(2 ** attempt * (5 if "429" in err else 1))
        self.down[name] = self.down.get(name, 0) + 1
        raise ProviderError(f"{name} : {err} après 4 essais")


# -------------------------------------------------------- noms et géographie
STOP = {"fc", "cf", "afc", "ac", "as", "sc", "ssc", "rc", "ogc", "losc", "stade", "olympique", "real", "club", "de", "the", "1", "04", "05"}


def norm(s, stop=True):
    s = unicodedata.normalize("NFKD", s.replace("ø", "o").replace("ß", "ss")).encode("ascii", "ignore").decode().lower()
    toks = re.sub(r"[^a-z0-9 ]", " ", s).split()
    kept = [t for t in toks if t not in STOP] if stop else toks
    return " ".join(kept or toks)


# Noms qui diffèrent trop entre The Odds API et les sources de statistiques.
ALIASES = {
    "Inter Milan": "Internazionale", "Los Angeles Clippers": "LA Clippers", "Athletic Bilbao": "Athletic Club",
    "1. FC Köln": "FC Cologne", "Montréal Canadiens": "Montreal Canadiens",
}


def similarity(a, b, aliases=None):
    table = {**ALIASES, **(aliases or {})}
    a, b = table.get(a, a), table.get(b, b)
    x, y = norm(a), norm(b)
    if x == y:
        return 1.0
    tx, ty = set(x.split()), set(y.split())
    overlap = len(tx & ty) / min(len(tx), len(ty))
    return max(0.92 * overlap, SequenceMatcher(None, x, y).ratio())


def person_match(a, b):
    """« Jannik Sinner » correspond à « J. Sinner » : même nom, initiale compatible."""
    x, y = norm(a, False).split(), norm(b, False).split()
    if not x or not y:
        return False
    if x == y or sorted(x) == sorted(y):
        return True
    last = x[-1] == y[-1] or " ".join(x[1:]) == " ".join(y[1:]) or x[-1] == y[0] or x[0] == y[-1]
    initials = {t[0] for t in x} & {t[0] for t in y}
    return last and len(initials) >= 2


def pair(event, games, aliases=None, hours=30):
    """Trouve dans `games` ({home, away, start, ...}) le match correspondant à un évènement de cotes."""
    best, score = None, 0.0
    t = parse_dt(event["commence_time"])
    for g in games:
        if abs((parse_dt(g["start"]) - t).total_seconds()) > hours * 3600:
            continue
        a, b = similarity(event["home_team"], g["home"], aliases), similarity(event["away_team"], g["away"], aliases)
        if min(a, b) >= 0.6 and a + b > score:
            best, score = g, a + b
    return best


CITY = {
    "Anaheim": (33.81, -117.88), "Atlanta": (33.76, -84.4), "Boston": (42.37, -71.06), "Brooklyn": (40.68, -73.98), "Buffalo": (42.88, -78.88),
    "Calgary": (51.04, -114.05), "Carolina": (35.8, -78.72), "Charlotte": (35.23, -80.84), "Chicago": (41.88, -87.67), "Cleveland": (41.5, -81.69),
    "Colorado": (39.75, -105.01), "Columbus": (39.97, -83.01), "Dallas": (32.79, -96.81), "Denver": (39.75, -105.01), "Detroit": (42.34, -83.06),
    "Edmonton": (53.55, -113.5), "Florida": (26.16, -80.33), "Golden State": (37.77, -122.39), "Houston": (29.75, -95.36), "Indiana": (39.76, -86.16),
    "LA": (34.04, -118.27), "Los Angeles": (34.04, -118.27), "Memphis": (35.14, -90.05), "Miami": (25.78, -80.19), "Milwaukee": (43.05, -87.92),
    "Minnesota": (44.98, -93.28), "Montr": (45.5, -73.57), "Nashville": (36.16, -86.78), "New Jersey": (40.73, -74.17), "New Orleans": (29.95, -90.08),
    "New York": (40.75, -73.99), "Oklahoma": (35.46, -97.52), "Orlando": (28.54, -81.38), "Ottawa": (45.3, -75.93), "Philadelphia": (39.9, -75.17),
    "Phoenix": (33.45, -112.07), "Pittsburgh": (40.44, -79.99), "Portland": (45.53, -122.67), "Sacramento": (38.58, -121.5), "San Antonio": (29.43, -98.44),
    "San Jose": (37.33, -121.9), "Seattle": (47.62, -122.35), "St": (38.63, -90.2), "Tampa": (27.94, -82.45), "Toronto": (43.64, -79.38),
    "Utah": (40.77, -111.9), "Vancouver": (49.28, -123.11), "Vegas": (36.1, -115.18), "Washington": (38.9, -77.02), "Winnipeg": (49.89, -97.14),
}


def distance(home_a, home_b):
    """Kilomètres entre les salles de deux équipes nord-américaines (0 si ville inconnue)."""
    def find(name):
        return next((v for k, v in CITY.items() if name.startswith(k)), None)
    p, q = find(home_a), find(home_b)
    if not p or not q:
        return 0
    la1, lo1, la2, lo2 = map(math.radians, (*p, *q))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return round(12742 * math.asin(math.sqrt(h)))


def context(team, past, start, venue_home):
    """Repos, back-to-back, densité et déplacement. `past` : matchs de l'équipe, le plus récent en premier."""
    t = parse_dt(start)
    if not past:
        return {"restDays": 7, "b2b": False, "games7d": 0, "travelKm": 0}
    gap = (t - parse_dt(past[0]["start"])).total_seconds() / 3600
    return {
        "restDays": max(0, round(gap / 24)), "b2b": gap < 32,
        "games7d": sum(timedelta(0) < t - parse_dt(g["start"]) <= timedelta(days=7) for g in past),
        # Au-delà de 5 jours de repos, le voyage est digéré.
        "travelKm": distance(past[0]["home"], venue_home) if gap < 120 else 0,
    }
