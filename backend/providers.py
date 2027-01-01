"""Connecteurs : chaque source est convertie vers le format `Match` attendu par le moteur et l'interface.

  Gratuit, saison en cours
    The Odds API      cotes 1N2 et over-under                  (clé, 500 crédits par mois)
    ESPN              football : tirs, compositions ; NBA : box-scores ; blessures NBA et NHL   (sans clé)
    api-web.nhle.com  NHL : Corsi, Fenwick, gardiens           (sans clé)
    TennisMyLife      ATP et WTA : service, retour, surface    (CSV, usage personnel non commercial)

  Payant, utilisé en priorité si votre clé donne accès à la saison en cours
    API-Football / API-NBA   vrais xG, blessures football      (l'offre gratuite s'arrête à la saison 2024)
    API-Tennis               suivi des tournois en direct
"""
from __future__ import annotations

import csv
import io
from calendar import monthrange
from collections import defaultdict
from datetime import timedelta
from statistics import mean

from engine import devig
from common import ProviderError, context, iso, log, norm, pair, parse_dt, person_match, similarity, since_midnight, utcnow

HOUR, DAY = 3600, 86400


# ================================================================ THE ODDS API
class OddsApi:
    BASE = "https://api.the-odds-api.com/v4/sports"
    PROP_STATS = {
        "nba": {"player_points": "points", "player_rebounds": "rebounds", "player_assists": "assists"},
        "nhl": {"player_shots_on_goal": "sog"},
        "foot": {"player_shots_on_target": "sot"},
    }

    def __init__(self, http, key, regions="fr", daily=20, monthly=480, reserve=10):
        self.http, self.key, self.regions = http, key, regions
        self.daily, self.monthly, self.reserve = daily, monthly, reserve
        self.remaining = None

    def _free(self, path, ttl=0, **params):
        """Points d'accès gratuits : liste des sports, liste des évènements."""
        body = self.http.get("odds", f"{self.BASE}{path}", {"apiKey": self.key, **params}, ttl=ttl)
        self._read_balance()
        return body

    def _read_balance(self):
        left = self.http.last_headers.get("odds", {}).get("x-requests-remaining")
        if left is not None:
            self.remaining = float(left)

    def allowance(self):
        """Crédits encore dépensables maintenant, selon les garde-fous : jour, mois, solde, passage du soir."""
        db, now = self.http.db, utcnow()
        day, month = db.spent("odds-credits"), self.monthly - db.spent("odds-credits", month=True)
        # On garde de quoi finir le mois : 12 crédits pour chaque jour restant.
        later = 12 * (monthrange(now.year, now.month)[1] - now.day)
        left = min(self.daily - day, month, max(month - later, 12 - day))
        if now.hour < 14:
            left -= 4  # réservés aux cotes NBA et NHL du soir
        return left if self.remaining is None else min(left, self.remaining - self.reserve)

    def freshness(self, sport_key):
        """Durée de validité des cotes déjà payées.

        NBA et NHL : 6 h, pour que le passage du soir les actualise avant les matchs de la nuit.
        Football : 3 jours tant qu'aucun match n'a lieu dans les 3 jours, sinon la journée.
        """
        if sport_key in ("basketball_nba", "icehockey_nhl"):
            return min(6 * HOUR, since_midnight())
        if sport_key.startswith("soccer_") and not self._soon(self._free(f"/{sport_key}/events", ttl=3 * HOUR), 3):
            return 3 * DAY
        return since_midnight()

    def _stale(self, url, params):
        """Dernières cotes connues, même dépassées (un jour, trois en football) : mieux vaut les garder que perdre le sport."""
        return self.http.db.cached(self.http.key(url, params), 3 * DAY if "/soccer_" in url else DAY)

    def _paid(self, path, cost, ttl=None, **params):
        """Appel facturé. Une réponse encore fraîche est resservie sans rien consommer."""
        ttl = ttl or since_midnight()
        url, params = f"{self.BASE}{path}", {"apiKey": self.key, **params}
        hit = self.http.db.cached(self.http.key(url, params), ttl)
        if hit is not None:
            return hit
        if cost > self.allowance():
            old = self._stale(url, params)
            if old is not None:
                return old
            raise ProviderError(f"The Odds API : plafond de {self.daily} crédits par jour atteint, {path.split('/')[1]} ignoré")
        self.http.last_headers.pop("odds", None)
        try:
            body = self.http.get("odds", url, params, ttl=3 * DAY if path.startswith("/soccer_") else DAY, fresh=True)
        except ProviderError:
            self.http.db.spend("odds-credits", cost)  # par prudence : l'appel a pu être facturé
            old = self._stale(url, params)
            if old is not None:
                return old
            raise
        self._read_balance()
        self.http.db.spend("odds-credits", float(self.http.last_headers.get("odds", {}).get("x-requests-last") or cost))
        return body

    def _odds_params(self, markets):
        return {"regions": self.regions, "markets": markets, "oddsFormat": "decimal"}

    def plan(self, wanted, days):
        """Choisit les compétitions du jour, par ordre de priorité, sans jamais dépasser le plafond.

        `wanted` : [(sport, clé ou préfixe « tennis_atp », marchés)]. Les vérifications sont gratuites :
        une compétition en pause (trêve, intersaison) ne coûte rien et laisse sa place à la suivante.
        """
        active = [x["key"] for x in self._free("", ttl=3 * HOUR) if x.get("active") and not x.get("has_outrights")]
        budget, chosen, skipped = self.allowance(), [], []
        for sport, key, markets in wanted:
            for k in [x for x in active if x == key or (key.endswith("*") and x.startswith(key[:-1]))]:
                cost = len(markets.split(",")) * len(self.regions.split(","))
                url, params = f"{self.BASE}/{k}/odds", self._odds_params(markets)
                paid = self.http.db.cached(self.http.key(url, params), self.freshness(k)) is not None
                if not paid and cost > budget and self._stale(url, params) is not None:
                    paid = True  # plafond atteint : on ressert les dernières cotes
                if not paid and not self._soon(self._free(f"/{k}/events", ttl=3 * HOUR), days):
                    continue
                if not paid and cost > budget:
                    skipped.append(k)
                    continue
                budget -= 0 if paid else cost
                chosen.append((sport, k, markets))
        return chosen, skipped

    @staticmethod
    def _soon(events, days):
        now = utcnow()
        return [e for e in events if now < parse_dt(e["commence_time"]) < now + timedelta(days=days)]

    def events(self, sport_key, days, markets="h2h,totals"):
        cost = len(markets.split(",")) * len(self.regions.split(","))
        return self._soon(self._paid(f"/{sport_key}/odds", cost, self.freshness(sport_key), **self._odds_params(markets)), days)

    def props(self, sport, sport_key, event_id):
        stats = self.PROP_STATS.get(sport)
        if not stats:
            return []
        # Les cotes joueurs sont surtout publiées par les bookmakers américains.
        data = self._paid(f"/{sport_key}/events/{event_id}/odds", len(stats), regions="us", markets=",".join(stats), oddsFormat="decimal")
        lines = defaultdict(lambda: {"Over": [], "Under": []})
        for b in data.get("bookmakers", []):
            for mk in b.get("markets", []):
                for o in mk["outcomes"]:
                    if mk["key"] in stats and o.get("point") is not None and o["name"] in ("Over", "Under"):
                        lines[stats[mk["key"]], o.get("description", ""), o["point"]][o["name"]].append((o["price"], b["title"]))
        # Une seule ligne par joueur et par statistique : la plus cotée.
        best = {}
        for (stat, player, point), q in lines.items():
            n = len(q["Over"]) + len(q["Under"])
            if player and (stat, player) not in best or n > best.get((stat, player), (0,))[0]:
                best[stat, player] = (n, point, q)
        return [{"stat": s, "player": p, "line": pt, "over": q["Over"], "under": q["Under"]} for (s, p), (_, pt, q) in best.items()]


def consensus(groups, power=None):
    """groups : une liste [(cote, book)] par issue. Meilleure cote + probabilité moyenne du marché sans marge."""
    quotes = [{"odds": max(g)[0], "book": max(g)[1]} if g else None for g in groups]
    if all(groups):
        inv = [mean(1 / o for o, _ in g) for g in groups]
        for q, x in zip(quotes, devig(inv, power)):
            q["fair"] = x
    return quotes


def read_markets(event):
    """Extrait le résultat et l'over/under d'un évènement The Odds API.

    En NHL, certains bookmakers cotent le match à 60 minutes (avec nul), d'autres prolongation incluse
    (sans nul). Ce sont deux paris différents : on garde le format le plus proposé, sans jamais les mélanger.
    """
    totals = defaultdict(lambda: {"Over": [], "Under": []})
    formats = {2: defaultdict(list), 3: defaultdict(list)}
    side = {event["home_team"]: "home", event["away_team"]: "away", "Draw": "draw"}
    for b in event.get("bookmakers", []):
        for mk in b.get("markets", []):
            if mk["key"] == "h2h" and len(mk["outcomes"]) in formats and all(o["name"] in side for o in mk["outcomes"]):
                for o in mk["outcomes"]:
                    formats[len(mk["outcomes"])][side[o["name"]]].append((o["price"], b["title"]))
            for o in mk["outcomes"]:
                if mk["key"] == "totals" and o["name"] in ("Over", "Under") and o.get("point") is not None:
                    totals[o["point"]][o["name"]].append((o["price"], b["title"]))
    h2h = max(formats[3], formats[2], key=lambda f: len(f["home"]))
    # Lignes asiatiques (x,25 / x,75) écartées : elles se règlent par moitié, ce que le moteur ne gère pas.
    lines = {pt: q for pt, q in totals.items() if q["Over"] and q["Under"] and (pt * 2) % 1 == 0}
    line = max(lines, key=lambda pt: len(lines[pt]["Over"]) + len(lines[pt]["Under"]), default=None)
    return h2h, (line, lines[line]) if line is not None else None


# ==================================================================== COMMUNS
def season_year(start_month=7):
    now = utcnow()
    return now.year if now.month >= start_month else now.year - 1


def presence(played5):
    """Un joueur absent depuis 5 matchs n'a plus d'impact : la forme récente de l'équipe l'intègre déjà."""
    return min(5, played5) / 5


def last_games(games, team, before, n=15):
    t = parse_dt(before)
    done = [g for g in games if g["done"] and team in (g["home_id"], g["away_id"]) and parse_dt(g["start"]) < t]
    return sorted(done, key=lambda g: g["start"], reverse=True)[:n]


ESPN = "https://site.api.espn.com/apis/site/v2/sports"


def espn_injuries(http, path):
    """{nom d'équipe: [(joueur, statut, note)]} depuis le flux public ESPN."""
    def slim(data):
        out = {}
        for team in data.get("injuries", []):
            rows = []
            for i in team.get("injuries", []):
                st = i.get("status", "")
                code = "out" if st in ("Out", "Injured Reserve", "Suspension", "Doubtful") else "doubt" if st in ("Day-To-Day", "Questionable") else None
                if code:
                    det = i.get("details") or {}
                    note = " · ".join(x for x in (st, det.get("type"), f"retour estimé {det['returnDate']}" if det.get("returnDate") else None) if x)
                    rows.append([i["athlete"]["displayName"], code, note])
            out[team["displayName"]] = rows
        return out
    return http.get("espn", f"{ESPN}/{path}/injuries", ttl=3 * HOUR, slim=slim)


def espn_games(http, path, back, ahead):
    """Matchs d'une compétition ESPN entre J−back et J+ahead, statistiques d'équipe comprises."""
    def slim(data):
        rows = []
        for e in data.get("events", []):
            c = e["competitions"][0]
            sides = {x["homeAway"]: x for x in c["competitors"]}
            if len(sides) != 2 or e.get("season", {}).get("type") == 1:  # 1 = présaison
                continue
            st, (h, a) = c["status"], (sides["home"], sides["away"])
            done = bool(st["type"].get("completed")) and st["type"]["name"] not in ("STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_ABANDONED")
            rows.append({
                "id": e["id"], "start": iso(parse_dt(e["date"])), "done": done, "periods": st.get("period"),
                "home": h["team"]["displayName"], "away": a["team"]["displayName"], "home_id": h["team"]["id"], "away_id": a["team"]["id"],
                "short": [h["team"].get("abbreviation"), a["team"].get("abbreviation")],
                "score": [int(float(h["score"])), int(float(a["score"]))] if done else [None, None],
                "stats": {x["team"]["id"]: {s["name"]: s.get("displayValue") for s in x.get("statistics") or [] if s["name"] in ("totalShots", "shotsOnTarget")} for x in (h, a)},
            })
        return rows
    rows, now = {}, utcnow()
    lo, hi = now - timedelta(days=back), now + timedelta(days=ahead)
    # Un appel par mois : depuis septembre 2026, ESPN refuse les plages de dates (HTTP 400).
    year, month = lo.year, lo.month
    while (year, month) <= (hi.year, hi.month):
        # Un mois terminé depuis deux semaines ne change plus : gardé en mémoire définitivement.
        closed = (now - timedelta(days=14)).strftime("%Y%m") > f"{year}{month:02d}"
        for g in http.get("espn", f"{ESPN}/{path}/scoreboard", {"dates": f"{year}{month:02d}", "limit": 1000}, ttl=None if closed else 3 * HOUR, slim=slim):
            if lo <= parse_dt(g["start"]) <= hi:
                rows[g["id"]] = g
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    return rows


def mark_injuries(players, rows):
    for p in players:
        for name, code, note in rows:
            if person_match(p["name"], name):
                p["status"], p["note"] = code, note
    return players


def top_players(players, n):
    """Les n joueurs les plus importants, plus tout absent dont l'impact compte."""
    players.sort(key=lambda p: -p["_w"])
    keep = players[:n] + [p for p in players[n:] if p["status"] != "ok" and p["impact"]["att"] + p["impact"]["def"] >= 0.02]
    for p in players:
        p.pop("_w", None)
    return keep


class ApiSports:
    def __init__(self, http, key):
        self.http, self.key = http, key

    def get(self, name, host, path, ttl=0, slim=None, **params):
        def check(body):
            err = body.get("errors")
            if err:  # API-Sports renvoie ses erreurs avec un code HTTP 200
                raise ProviderError("API-Sports : " + ("; ".join(map(str, err.values())) if isinstance(err, dict) else str(err)).rstrip("."))
        # Compteur commun « apisports » : football et NBA se partagent les 100 requêtes quotidiennes.
        return self.http.get("apisports", f"https://{host}{path}", params, {"x-apisports-key": self.key}, ttl, check, lambda b: (slim or list)(b["response"]))


# =================================================================== FOOTBALL
class Football:
    HOST = "v3.football.api-sports.io"
    LEAGUES = {"soccer_france_ligue_one": 61, "soccer_epl": 39, "soccer_spain_la_liga": 140, "soccer_italy_serie_a": 135, "soccer_germany_bundesliga": 78}
    DONE = {"FT", "AET", "PEN"}
    ratios = {}  # performance par match corrigée de l'adversaire, remplie par EspnFootball

    def __init__(self, api, all_competitions=False):
        self.api, self.all_comp, self.games = api, all_competitions, {}

    def _row(self, f):
        return {
            "id": f["fixture"]["id"], "start": iso(parse_dt(f["fixture"]["date"])), "done": f["fixture"]["status"]["short"] in self.DONE,
            "home": f["teams"]["home"]["name"], "away": f["teams"]["away"]["name"], "home_id": f["teams"]["home"]["id"], "away_id": f["teams"]["away"]["id"],
            "score": (f["goals"]["home"], f["goals"]["away"]), "league": f["league"]["name"],
        }

    def _rows(self, fixtures):
        return [self._row(f) for f in fixtures]

    def schedule(self, sport_key):
        rows = self.api.get("football", self.HOST, "/fixtures", ttl=since_midnight(), slim=self._rows, league=self.LEAGUES[sport_key], season=season_year())
        self.games.update({g["id"]: g for g in rows})
        return rows

    def _details(self, ids):
        """/fixtures?ids= renvoie jusqu'à 20 matchs avec statistiques et joueurs en un seul appel."""
        db, out = self.api.http.db, {}
        for i in ids:
            hit = db.cached(f"foot:{i}", None)
            if hit:
                out[i] = hit
        todo = [i for i in ids if i not in out]
        for k in range(0, len(todo), 20):
            for f in self.api.get("football", self.HOST, "/fixtures", ids="-".join(map(str, todo[k:k + 20]))):
                slim = {"stats": {}, "players": {}}
                for s in f.get("statistics") or []:
                    slim["stats"][str(s["team"]["id"])] = {x["type"]: x["value"] for x in s["statistics"]}
                for t in f.get("players") or []:
                    slim["players"][str(t["team"]["id"])] = [
                        {"id": p["player"]["id"], "name": p["player"]["name"], "min": s["games"]["minutes"] or 0, "pos": s["games"]["position"],
                         "shots": s["shots"]["total"] or 0, "sot": s["shots"]["on"] or 0, "goals": s["goals"]["total"] or 0}
                        for p in t["players"] for s in p["statistics"][:1]]
                db.store(f"foot:{f['fixture']['id']}", slim)
                out[f["fixture"]["id"]] = slim
        return out

    @staticmethod
    def _xg(stats):
        v = stats.get("expected_goals")
        if v is not None:
            return float(v), False
        on, total = stats.get("Shots on Goal"), stats.get("Total Shots")
        if on is None or total is None:
            return None, True
        return 0.26 * on + 0.02 * (total - on), True  # approximation quand l'xG n'est pas fourni

    def side(self, tid, name, game, rows, injuries):
        past = last_games(rows, tid, game["start"])
        det = self._details([g["id"] for g in past])
        form, logs, proxy = [], {}, False
        for n, g in enumerate(past):
            home = g["home_id"] == tid
            gf, ga = g["score"] if home else g["score"][::-1]
            row = {"res": "W" if gf > ga else "L" if gf < ga else "D", "gf": gf, "ga": ga}
            d = det.get(g["id"], {"stats": {}, "players": {}})
            for key, team in (("xgf", tid), ("xga", g["away_id"] if home else g["home_id"])):
                xg, approx = self._xg(d["stats"].get(str(team), {}))
                proxy |= approx
                if xg is not None:
                    row[key] = round(xg, 2)
            row.update(self.ratios.get((g["id"], tid), {}))
            form.append(row)
            for p in d["players"].get(str(tid), []):
                if p["min"] > 0:
                    x = logs.setdefault(p["id"], {"name": p["name"], "pos": p["pos"], "g": [], "recent": 0})
                    x["pos"] = x["pos"] or p["pos"]
                    x["g"].append(p)
                    x["recent"] += n < 5
        hurt = {i["player"]["id"]: i["player"] for i in injuries if i["team"]["id"] == tid}
        team_sot = sum(p["sot"] for x in logs.values() for p in x["g"]) or 1
        players = []
        for pid, x in logs.items():
            mins = sum(p["min"] for p in x["g"]) / (90 * max(1, len(past)))
            share, here = sum(p["sot"] for p in x["g"]) / team_sot, presence(x["recent"])
            i = hurt.get(pid)
            players.append({
                "name": x["name"], "role": {"G": "Gardien", "D": "Défenseur", "M": "Milieu", "F": "Attaquant"}.get(x["pos"], "Joueur"),
                "status": ("doubt" if i.get("type") == "Questionable" else "out") if i else "ok", "note": i.get("reason") if i else None,
                # Un remplaçant compense environ la moitié de la contribution perdue.
                "impact": {"att": round(min(0.15, 0.5 * share) * here, 3), "def": round((0.08 if x["pos"] in ("D", "G") else 0.03 if x["pos"] == "M" else 0) * min(1, mins) * here, 3)},
                "logs": {k: [p[k] for p in x["g"]][:15] for k in ("sot", "shots", "goals")}, "_w": share + 0.3 * mins,
            })
        return {"name": name, "short": name[:3].upper(), "form": form, "ctx": context(name, past, game["start"], game["home"]), "players": top_players(players, 6)}, proxy

    def prefetch(self, sport_key, events, aliases):
        """Regroupe les matchs passés de toutes les équipes : 20 par requête au lieu d'une requête par équipe."""
        rows, ids = self.schedule(sport_key), set()
        for ev in events:
            g = pair(ev, rows, aliases)
            for tid in (g["home_id"], g["away_id"]) if g else ():
                ids |= {x["id"] for x in last_games(self.pool(tid, rows), tid, g["start"])}
        self._details(sorted(ids))

    def pool(self, tid, rows):
        """Matchs pris en compte pour la forme et la fatigue."""
        if not self.all_comp:
            return rows
        return self.api.get("football", self.HOST, "/fixtures", ttl=since_midnight(), slim=self._rows, team=tid, season=season_year())

    def injuries(self, g, sport_key):
        """Une requête par championnat et par jour, au lieu d'une par match."""
        if parse_dt(g["start"]) - utcnow() > timedelta(days=2):
            return []
        slim = lambda rs: [{"fixture": r["fixture"]["id"], "player": {k: r["player"].get(k) for k in ("id", "type", "reason")}, "team": {"id": r["team"]["id"]}} for r in rs]  # noqa: E731
        rows = self.api.get("football", self.HOST, "/injuries", ttl=since_midnight(), slim=slim, league=self.LEAGUES[sport_key], season=season_year(), date=g["start"][:10])
        return [r for r in rows if r["fixture"] == g["id"]]

    def notes(self):
        return [] if self.all_comp else ["Fatigue calculée sur le championnat seul (FOOT_ALL_COMPETITIONS=0)."]

    def build(self, event, sport_key, aliases):
        rows = self.schedule(sport_key)
        g = pair(event, rows, aliases)
        if not g:
            return None
        injuries, sides, warn = self.injuries(g, sport_key), [], self.notes()
        for s in ("home", "away"):
            side, proxy = self.side(g[f"{s}_id"], g[s], g, self.pool(g[f"{s}_id"], rows), injuries)
            if g.get("short"):
                side["short"] = g["short"][s == "away"] or side["short"]
            if proxy:
                warn.append(f"{g[s]} : xG estimé à partir des tirs et tirs cadrés.")
            sides.append(side)
        return {"ref": f"foot:{g['id']}", "league": g["league"], "start": g["start"], "home": sides[0], "away": sides[1], "warnings": warn}

    def finals(self, _refs=()):
        return {f"foot:{i}": g["score"] for i, g in self.games.items() if g["done"]}

    def calendar(self):
        return [(f"foot:{i}", g["league"], g) for i, g in self.games.items() if g["league"] != "Coupe d'Europe"]


def football_ratings(rows, now, days=400, half_life=300, prior=1.5, goals_weight=0.5):
    """Niveau d'attaque et de défense de chaque équipe d'un championnat, adversaires pris en compte.

    Chaque match compte moitié buts, moitié xG estimés par les tirs, et pèse moins en vieillissant.
    Réglages choisis sur 2021-2024 et vérifiés sur 2024-2026 (8 661 matchs des cinq grands championnats).
    Retourne ({mu, home, teams: {id: {att, def}}}, {(match, équipe): {ra, rd}}).
    """
    games = []
    for g in rows:
        age = (now - parse_dt(g["start"])).total_seconds() / 86400
        if g["done"] and 0 < age <= days:
            xg = []
            for t in (g["home_id"], g["away_id"]):
                st = g["stats"].get(t) or {}
                on, total = st.get("shotsOnTarget"), st.get("totalShots")
                xg.append(None if on is None or total is None else Football._xg({"Shots on Goal": float(on), "Total Shots": float(total)})[0])
            games.append((g, age, g["score"], xg))
    if len(games) < 60:
        return None, {}
    shot = [(s, x) for _, _, s, x in games if None not in x]
    ratio = sum(map(sum, (s for s, _ in shot))) / (sum(map(sum, (x for _, x in shot))) or 1)
    data = []
    for g, age, score, xg in games:
        val = [s if None in xg else goals_weight * s + (1 - goals_weight) * ratio * x for s, x in zip(score, xg)]
        data.append((g["id"], g["home_id"], g["away_id"], val[0], val[1], 0.5 ** (age / half_life)))
    sh, sa, sw = (sum(f(d) for d in data) for f in (lambda d: d[5] * d[3], lambda d: d[5] * d[4], lambda d: d[5]))
    hm, mu = (sh / sa) ** 0.5, (sh + sa) / (2 * sw)
    teams = {t for d in data for t in d[1:3]}
    # Promus : absents la saison précédente, ils partent d'un niveau plus faible que la moyenne.
    known = {t for g, age, *_ in games if age > 150 for t in (g["home_id"], g["away_id"])} or teams
    pa, pd = ({t: 1 if t in known else x for t in teams} for x in (0.75, 1.25))
    att, dfn = dict.fromkeys(teams, 1.0), dict.fromkeys(teams, 1.0)
    for _ in range(12):
        for out, other, mine, prior_of in ((att, dfn, 0, pa), (dfn, att, 1, pd)):
            num, den = ({t: prior * mu * (prior_of[t] if k == 0 else 1) for t in teams} for k in (0, 1))
            for _, h, a, x, y, w in data:
                for t, o, v, adv in ((h, a, (x, y)[mine], (hm, 1 / hm)[mine]), (a, h, (y, x)[mine], (1 / hm, hm)[mine])):
                    num[t] += w * v
                    den[t] += w * mu * other[o] * adv
            out.update({t: num[t] / den[t] for t in teams})
    ratios = {}
    for i, h, a, x, y, _ in data:
        ratios[i, h] = {"ra": round(x / (mu * dfn[a] * hm), 3), "rd": round(y / (mu * att[a] / hm), 3)}
        ratios[i, a] = {"ra": round(y / (mu * dfn[h] / hm), 3), "rd": round(x / (mu * att[h] * hm), 3)}
    return {"mu": round(mu, 4), "home": round(hm, 4), "teams": {t: {"att": round(att[t], 4), "def": round(dfn[t], 4)} for t in teams}}, ratios


class EspnFootball(Football):
    """Même calcul qu'avec API-Football, à partir des données publiques d'ESPN : gratuit et sur la saison en cours."""

    PATHS = {"soccer_france_ligue_one": ("fra.1", "Ligue 1"), "soccer_epl": ("eng.1", "Premier League"), "soccer_spain_la_liga": ("esp.1", "LaLiga"),
             "soccer_italy_serie_a": ("ita.1", "Serie A"), "soccer_germany_bundesliga": ("ger.1", "Bundesliga")}
    CUPS = ("uefa.champions", "uefa.europa", "uefa.europa.conf")

    def __init__(self, http):
        self.http, self.games, self.leagues, self.ratios, self.ratings = http, {}, {}, {}, {}

    def schedule(self, sport_key):
        if not self.games:  # les coupes d'Europe comptent dans la forme et la fatigue
            for cup in self.CUPS:
                try:
                    self.games.update({i: {**g, "league": "Coupe d'Europe", "path": cup} for i, g in espn_games(self.http, f"soccer/{cup}", 150, 8).items()})
                except ProviderError as e:
                    log.warning("Coupe d'Europe ignorée : %s", e)
        if sport_key not in self.leagues:
            path, label = self.PATHS[sport_key]
            rows = {i: {**g, "league": label, "path": path} for i, g in espn_games(self.http, f"soccer/{path}", 400, 8).items()}
            self.games.update(rows)
            self.leagues[sport_key] = list(rows.values())
            self.ratings[sport_key], ratios = football_ratings(self.leagues[sport_key], utcnow())
            self.ratios.update(ratios)
        return self.leagues[sport_key]

    def pool(self, tid, rows):
        return list(self.games.values())

    def injuries(self, g, sport_key):
        return []

    def build(self, event, sport_key, aliases):
        match = super().build(event, sport_key, aliases)
        base = self.ratings.get(sport_key)
        g = match and self.games[match["ref"].split(":")[1]]
        if g and base and {g["home_id"], g["away_id"]} <= set(base["teams"]):
            match["ratings"] = {"mu": base["mu"], "home": base["home"]}
            for s in ("home", "away"):
                match[s]["rating"] = base["teams"][g[f"{s}_id"]]
        return match

    def notes(self):
        return ["Blessures non fournies gratuitement pour le football : vérifiez les compositions."]

    @staticmethod
    def _players(data):
        out = {}
        for t in data.get("rosters") or []:
            rows = []
            for p in t.get("roster") or []:
                if not (p.get("starter") or p.get("subbedIn")):
                    continue
                st = {x.get("name"): x.get("value", x.get("displayValue")) for x in p.get("stats") or []}
                num = lambda k: int(float(st.get(k) or 0))  # noqa: E731
                pos = ((p.get("position") or {}).get("abbreviation") or "").upper()
                rows.append({"id": p["athlete"]["id"], "name": p["athlete"]["displayName"], "min": 25 if p.get("subbedIn") else 90,
                             "pos": "G" if pos.startswith("G") else "M" if pos.startswith("DM") else "D" if pos.startswith(("CD", "LB", "RB", "D", "SW", "WB", "LWB", "RWB")) else "F" if pos.startswith(("F", "CF", "LF", "RF", "ST", "LW", "RW", "S-")) else "M" if pos != "SUB" else None,
                             "shots": num("totalShots"), "sot": num("shotsOnTarget"), "goals": num("totalGoals")})
            out[t["team"]["id"]] = rows
        return out

    def _details(self, ids):
        out = {}
        for i in ids:
            try:
                players = self.http.get("espn", f"{ESPN}/soccer/{self.games[i]['path']}/summary", {"event": i}, ttl=None, slim=self._players)
            except ProviderError as e:
                log.debug("Composition %s indisponible : %s", i, e)
                players = {}
            st = {}
            for t, x in self.games[i]["stats"].items():
                if x.get("totalShots") is not None and x.get("shotsOnTarget") is not None:
                    st[t] = {"Shots on Goal": int(x["shotsOnTarget"]), "Total Shots": int(x["totalShots"])}
            out[i] = {"stats": st, "players": players}
        return out


# ======================================================================== NBA
def solve(a, b):
    """Système linéaire par élimination de Gauss avec pivot."""
    a = [row[:] + [v] for row, v in zip(a, b)]
    n = len(a)
    for i in range(n):
        p = max(range(i, n), key=lambda r: abs(a[r][i]))
        a[i], a[p] = a[p], a[i]
        for r in range(i + 1, n):
            f = a[r][i] / a[i][i]
            if f:
                a[r] = [x - f * y for x, y in zip(a[r], a[i])]
    x = [0.0] * n
    for i in reversed(range(n)):
        x[i] = (a[i][n] - sum(a[i][j] * x[j] for j in range(i + 1, n))) / a[i][i]
    return x


def nba_ratings(rows, now, half_life=100, prior=6, last_season=0.4):
    """Points marqués et encaissés par équipe par rapport à la moyenne, adversaires pris en compte.

    Un match perd la moitié de son poids en 100 jours ; la saison passée compte pour 40 %. Réglages choisis sur
    6 808 matchs (2015-2021) et vérifiés sur 5 140 autres (2021-2026) : erreur 0,623 contre 0,640 avec 15 matchs de forme.
    Retourne {mu, home, teams: {id: {att, def}}}, ou None s'il y a trop peu de matchs.
    """
    games = sorted((g for g in rows if g["done"] and None not in g["score"] and parse_dt(g["start"]) < now), key=lambda g: g["start"], reverse=True)
    if len(games) < 100:
        return None
    ids = {t: i for i, t in enumerate(sorted({t for g in games for t in (g["home_id"], g["away_id"])}, key=str))}
    k = len(ids)
    a, b = [[0.0] * (2 * k + 2) for _ in range(2 * k + 2)], [0.0] * (2 * k + 2)
    for i in range(2 * k):
        a[i][i] = prior
    a[2 * k][2 * k] = a[2 * k + 1][2 * k + 1] = 1e-3
    w, later = 1.0, now
    for g in games:
        t = parse_dt(g["start"])
        gap = (later - t).total_seconds() / 86400
        # L'intersaison ne compte que pour une semaine de vieillissement, plus la décote « saison passée ».
        w *= 0.5 ** (min(gap, 7) / half_life) * (last_season if gap > 60 else 1)
        later = t
        h, v = ids[g["home_id"]], ids[g["away_id"]]
        for att, dfn, side, pts in ((h, k + v, 1, g["score"][0]), (v, k + h, -1, g["score"][1])):
            cols = ((att, 1), (dfn, 1), (2 * k, 1), (2 * k + 1, side))
            for i, x in cols:
                b[i] += w * x * (pts - 110)
                for j, y in cols:
                    a[i][j] += w * x * y
    x = solve(a, b)
    return {"mu": round(110 + x[2 * k], 2), "home": round(x[2 * k + 1], 2), "teams": {t: {"att": round(x[i], 2), "def": round(x[k + i], 2)} for t, i in ids.items()}}


class Nba:
    HOST = "v2.nba.api-sports.io"

    def __init__(self, api):
        self.api, self.http, self.games, self.inj = api, api.http, [], None
        self.history, self.levels = [], None

    def level(self):
        """Niveaux de la saison, calculés une seule fois par passage."""
        if self.levels is None:
            self.levels = nba_ratings(self.history or self.games, utcnow()) or {}
        return self.levels

    @staticmethod
    def _rows(games):
        out = []
        for g in games:
            if g.get("stage") == 1 or not g["date"].get("start"):  # 1 = présaison
                continue
            h, v = g["teams"]["home"], g["teams"]["visitors"]
            out.append({
                "id": g["id"], "start": iso(parse_dt(g["date"]["start"])), "done": g["status"]["short"] == 3, "home": h["name"], "away": v["name"],
                "home_id": h["id"], "away_id": v["id"], "score": (g["scores"]["home"]["points"], g["scores"]["visitors"]["points"])})
        return out

    def schedule(self, _key=None):
        if not self.games:
            self.games = self.api.get("nba", self.HOST, "/games", ttl=since_midnight(), slim=self._rows, league="standard", season=season_year())
        return self.games

    def _box(self, gid):
        db = self.api.http.db
        hit = db.cached(f"nba:{gid}", None)
        if hit:
            return hit
        teams = {str(t["team"]["id"]): t["statistics"][0] for t in self.api.get("nba", self.HOST, "/games/statistics", id=gid) if t.get("statistics")}
        players = [{"id": p["player"]["id"], "name": f"{p['player'].get('firstname') or ''} {p['player'].get('lastname') or ''}".strip(), "team": p["team"]["id"], "pos": p.get("pos"),
                    "min": _minutes(p.get("min")), "points": p.get("points") or 0, "rebounds": p.get("totReb") or 0, "assists": p.get("assists") or 0}
                   for p in self.api.get("nba", self.HOST, "/players/statistics", game=gid)]
        box = {"teams": teams, "players": players}
        if len(teams) == 2:
            db.store(f"nba:{gid}", box)
        return box

    @staticmethod
    def ratings(own, opp):
        """Ratings sur 100 possessions, possessions estimées par la formule FGA + 0,44·FTA − ORB + TOV."""
        def poss(s):
            return s["fga"] + 0.44 * s["fta"] - s["offReb"] + s["turnovers"]
        p = (poss(own) + poss(opp)) / 2
        minutes = float(str(own.get("min") or "240").split(":")[0]) / 5
        return {"ortg": round(100 * own["points"] / p, 1), "drtg": round(100 * opp["points"] / p, 1),
                "pace": round(p * 48 / max(48, minutes), 1), "efg": round((own["fgm"] + 0.5 * own["tpm"]) / own["fga"], 3)}

    def side(self, tid, name, game):
        past = last_games(self.games, tid, game["start"])
        form, logs = [], {}
        for n, g in enumerate(past):
            home = g["home_id"] == tid
            own, opp = g["score"] if home else g["score"][::-1]
            row, box = {"res": "W" if own > opp else "L"}, self._box(g["id"])
            a, b = box["teams"].get(str(tid)), box["teams"].get(str(g["away_id"] if home else g["home_id"]))
            if a and b and a.get("fga") and b.get("fga"):
                row.update(self.ratings(a, b))
            form.append(row)
            for p in box["players"]:
                if p["team"] == tid and p["min"] >= 5:
                    x = logs.setdefault(p["id"], {"name": p["name"], "pos": p["pos"], "g": [], "recent": 0})
                    x["pos"] = x["pos"] or p["pos"]
                    x["g"].append(p)
                    x["recent"] += n < 5
        players = []
        for x in logs.values():
            pts, reb, ast = (mean(p[k] for p in x["g"]) for k in ("points", "rebounds", "assists"))
            # Le niveau de la saison date d'avant l'absence : on retire la part des matchs que le joueur a vraiment joués.
            here = len(x["g"]) / len(past) if self.level() else presence(x["recent"])
            players.append({
                "name": x["name"], "role": {"PG": "Meneur", "SG": "Arrière", "SF": "Ailier", "PF": "Ailier fort", "C": "Pivot", "G": "Arrière", "F": "Ailier"}.get(x["pos"] or "", "Joueur"),
                "status": "ok", "note": None,
                # Heuristique : valeur au-dessus d'un remplaçant (8 pts, 2 passes, 4 rebonds), en pts/100.
                "impact": {"att": round((max(0, 0.13 * (pts - 8)) + max(0, 0.12 * (ast - 2))) * here, 2), "def": round(min(1.8, max(0, 0.2 * (reb - 4))) * here, 2)},
                "logs": {k: [p[k] for p in x["g"]][:15] for k in ("points", "rebounds", "assists")}, "_w": pts + ast + 0.7 * reb})
        rows = next((v for k, v in (self.inj or {}).items() if similarity(k, name) > 0.85), [])
        return {"name": name, "short": name.split()[-1][:3].upper(), "form": form, "ctx": context(name, past, game["start"], game["home"]),
                "players": top_players(mark_injuries(players, rows), 6)}

    def build(self, event, _key, aliases):
        g = pair(event, self.schedule(), aliases)
        if not g:
            return None
        warn = []
        if self.inj is None:
            try:
                self.inj = espn_injuries(self.http, "basketball/nba")
            except ProviderError as e:
                log.warning("Blessures NBA indisponibles : %s", e)
                self.inj = {}
        if not self.inj:
            warn.append("Flux de blessures indisponible : absences non prises en compte.")
        out = {"ref": f"nba:{g['id']}", "league": "NBA", "start": g["start"], "home": self.side(g["home_id"], g["home"], g), "away": self.side(g["away_id"], g["away"], g), "warnings": warn}
        lv = self.level()
        if lv and g["home_id"] in lv["teams"] and g["away_id"] in lv["teams"]:
            out["ratings"] = {"mu": lv["mu"], "home": lv["home"]}
            for s in ("home", "away"):
                out[s]["rating"] = lv["teams"][g[f"{s}_id"]]
        return out

    def finals(self, _refs=()):
        return {f"nba:{g['id']}": g["score"] for g in self.games if g["done"]}

    def calendar(self):
        return [(f"nba:{g['id']}", "NBA", g) for g in self.games]


class EspnNba(Nba):
    """Box-scores ESPN : gratuits, sans clé et sans limite quotidienne."""

    def __init__(self, http):
        self.http, self.games, self.inj = http, [], None
        self.history, self.levels = [], None

    def schedule(self, _key=None):
        if not self.games:
            # Saison passée comprise pour les niveaux ; 60 jours suffisent pour la forme.
            self.history = list(espn_games(self.http, "basketball/nba", 440, 8).values())
            self.games = [g for g in self.history if parse_dt(g["start"]) > utcnow() - timedelta(days=60)]
        return self.games

    @staticmethod
    def _slim(data):
        def split(v):
            made, tried = str(v or "0-0").split("-")
            return int(made), int(tried)
        box, points = data.get("boxscore") or {}, {}
        players = []
        for t in box.get("players") or []:
            tid = t["team"]["id"]
            for st in t["statistics"][:1]:
                col = {k: i for i, k in enumerate(st["keys"])}
                for a in st["athletes"]:
                    if a.get("didNotPlay") or not a.get("stats"):
                        continue
                    num = lambda k: int(_minutes(a["stats"][col[k]]))  # noqa: B023, E731
                    p = {"id": a["athlete"]["id"], "name": a["athlete"]["displayName"], "team": tid, "pos": (a["athlete"].get("position") or {}).get("abbreviation"),
                         "min": num("minutes"), "points": num("points"), "rebounds": num("rebounds"), "assists": num("assists")}
                    points[tid] = points.get(tid, 0) + p["points"]
                    players.append(p)
        teams = {}
        for t in box.get("teams") or []:
            s = {x["name"]: x.get("displayValue") for x in t["statistics"]}
            if "fieldGoalsMade-fieldGoalsAttempted" not in s:
                continue
            (fgm, fga), (tpm, _), (_, fta) = (split(s.get(f"{k}Made-{k}Attempted")) for k in ("fieldGoals", "threePointFieldGoals", "freeThrows"))
            teams[t["team"]["id"]] = {"points": points.get(t["team"]["id"], 0), "fgm": fgm, "fga": fga, "tpm": tpm, "fta": fta,
                                      "offReb": int(s.get("offensiveRebounds") or 0), "turnovers": int(s.get("totalTurnovers") or s.get("turnovers") or 0)}
        return {"teams": teams, "players": players}

    def _box(self, gid):
        box = self.http.get("espn", f"{ESPN}/basketball/nba/summary", {"event": gid}, ttl=None, slim=self._slim)
        extra = max(0, next((g["periods"] or 4 for g in self.games if g["id"] == gid), 4) - 4)
        for t in box["teams"].values():
            t["min"] = str(240 + 25 * extra)  # 5 minutes et 5 joueurs par prolongation
        return box


def _minutes(v):
    try:
        return float(str(v or 0).split(":")[0])
    except ValueError:
        return 0.0


# ======================================================================== NHL
class Nhl:
    BASE = "https://api-web.nhle.com/v1"
    DONE = {"OFF", "FINAL"}

    def __init__(self, http, goalies=None):
        self.http, self.games, self.teams, self.inj, self.starters = http, {}, None, None, goalies or {}
        self.settled, self.ended = {}, {}

    def get(self, path, ttl=0, slim=None):
        return self.http.get("nhl", self.BASE + path, ttl=ttl, slim=slim)

    def _teams(self):
        if self.teams is None:
            self.teams = self.get("/standings/now", 12 * HOUR, lambda d: {t["teamAbbrev"]["default"]: t["teamName"]["default"] for t in d["standings"]})
        return self.teams

    def schedule(self, abbr):
        def slim(d):
            return [{"id": g["id"], "startTimeUTC": g["startTimeUTC"], "gameState": g["gameState"], "period": (g.get("gameOutcome") or {}).get("lastPeriodType"), **{k: {"abbrev": g[k]["abbrev"], "score": g[k].get("score")} for k in ("homeTeam", "awayTeam")}}
                    for g in d["games"] if g["gameType"] in (2, 3)]
        out = []
        for g in self.get(f"/club-schedule-season/{abbr}/now", 3 * HOUR, slim):
            h, a = g["homeTeam"], g["awayTeam"]
            row = {"id": g["id"], "start": iso(parse_dt(g["startTimeUTC"])), "done": g["gameState"] in self.DONE, "home": self.teams.get(h["abbrev"], h["abbrev"]), "away": self.teams.get(a["abbrev"], a["abbrev"]),
                   "home_id": h["abbrev"], "away_id": a["abbrev"], "score": (h.get("score"), a.get("score")), "ot": g.get("period") in ("OT", "SO")}
            self.games[g["id"]] = row
            out.append(row)
        return out

    @staticmethod
    def corsi(pbp):
        """Compte les tentatives de tir à 5 contre 5, gardiens en place (situationCode 1551)."""
        team = {r["playerId"]: r["teamId"] for r in pbp["rosterSpots"]}
        cf, ff = defaultdict(int), defaultdict(int)
        for p in pbp["plays"]:
            kind = p.get("typeDescKey")
            if p.get("situationCode") != "1551" or kind not in ("shot-on-goal", "missed-shot", "blocked-shot", "goal"):
                continue
            d = p.get("details") or {}
            # On passe par le tireur : eventOwnerTeamId est ambigu sur un tir bloqué.
            t = team.get(d.get("shootingPlayerId") or d.get("scoringPlayerId"))
            if t is None:
                continue
            cf[t] += 1
            ff[t] += kind != "blocked-shot"
        return cf, ff

    def _game(self, gid):
        hit = self.http.db.cached(f"nhl:{gid}", None)
        if hit:
            return hit
        pbp, box, rail = (self.get(f"/gamecenter/{gid}/{x}") for x in ("play-by-play", "boxscore", "right-rail"))
        cf, ff = self.corsi(pbp)
        pp = next((s for s in rail.get("teamGameStats", []) if s["category"] == "powerPlay"), {})
        out, ids = {}, {"homeTeam": pbp["homeTeam"]["id"], "awayTeam": pbp["awayTeam"]["id"]}
        for side, other in (("homeTeam", "awayTeam"), ("awayTeam", "homeTeam")):
            me, op, st = ids[side], ids[other], box["playerByGameStats"][side]
            goals, chances = (int(x) for x in str(pp.get("homeValue" if side == "homeTeam" else "awayValue") or "0/0").split("/"))
            out[box[side]["abbrev"]] = {
                "cf": cf[me] / (cf[me] + cf[op]) if cf[me] + cf[op] else None, "ff": ff[me] / (ff[me] + ff[op]) if ff[me] + ff[op] else None,
                "sog": box[side].get("sog"), "ppg": goals, "ppo": chances, "goalie": next((x["name"]["default"] for x in st["goalies"] if x.get("starter")), None),
                "players": [{"id": p["playerId"], "name": p["name"]["default"], "d": grp == "defense", "sog": p.get("sog") or 0, "points": p.get("points") or 0, "toi": _minutes(p.get("toi"))}
                            for grp in ("forwards", "defense") for p in st[grp]]}
        self.http.db.store(f"nhl:{gid}", out)
        return out

    def side(self, abbr, name, game):
        past = last_games(self.schedule(abbr), abbr, game["start"])
        form, logs, starts = [], {}, []
        ppg = ppo = pkg = pko = 0
        for n, g in enumerate(past):
            home = g["home_id"] == abbr
            gf, ga = g["score"] if home else g["score"][::-1]
            d = self._game(g["id"])
            me, op = d[abbr], d[g["away_id"] if home else g["home_id"]]
            form.append({k: v for k, v in {"res": "W" if gf > ga else "L", "gf": gf, "ga": ga, "sf": me["sog"], "sa": op["sog"],
                                           "cf": me["cf"] and round(me["cf"], 3), "ff": me["ff"] and round(me["ff"], 3)}.items() if v is not None})
            ppg, ppo, pkg, pko = ppg + me["ppg"], ppo + me["ppo"], pkg + op["ppg"], pko + op["ppo"]
            starts.append(me["goalie"])
            for p in me["players"]:
                x = logs.setdefault(p["id"], {"name": p["name"], "d": p["d"], "g": [], "recent": 0})
                x["g"].append(p)
                x["recent"] += n < 5
        ctx = context(name, past, game["start"], game["home"])
        rows = next((v for k, v in (self.inj or {}).items() if similarity(k, name) > 0.85), [])
        players = []
        for x in logs.values():
            pts, toi, here = mean(p["points"] for p in x["g"]), mean(p["toi"] for p in x["g"]), presence(x["recent"])
            players.append({"name": x["name"], "role": "Défenseur" if x["d"] else "Attaquant", "status": "ok", "note": None,
                            "impact": {"att": round(min(0.1, 0.06 * pts) * here, 3), "def": round((0.035 if x["d"] else 0.008) * min(1.2, toi / 20) * here, 3)},
                            "logs": {k: [p[k] for p in x["g"]][:15] for k in ("sog", "points")}, "_w": pts + toi / 60})
        return {"name": name, "short": abbr, "form": form, "ctx": ctx, "players": top_players(mark_injuries(players, rows), 6),
                "goalie": self._goalie(abbr, starts, ctx, rows),
                # 20 unités spéciales « moyennes » ajoutées : 15 matchs ne suffisent pas à stabiliser ces taux.
                "pp": round((ppg + 0.21 * 20) / (ppo + 20), 3), "pk": round(1 - (pkg + 0.21 * 20) / (pko + 20), 3)}

    def _goalie(self, abbr, starts, ctx, injured):
        """Titulaire confirmé si présent dans overrides.json ; sinon titulaire probable."""
        stats = [{"name": f"{g['firstName']['default']} {g['lastName']['default']}", "started": g.get("gamesStarted") or 0, "sv": g.get("saves") or 0, "sa": g.get("shotsAgainst") or 0}
                 for g in self.get(f"/club-stats/{abbr}/now", since_midnight(), lambda d: d["goalies"])]
        fixed = self.starters.get(abbr)
        ok = [g for g in stats if not any(c == "out" and person_match(n, g["name"]) for n, c, _ in injured)] or stats
        if not ok:
            return None
        if fixed:
            pick = next((g for g in stats if person_match(fixed, g["name"])), ok[0])
        else:
            def rank(g):
                recent = sum(bool(s) and person_match(s, g["name"]) for s in starts[:10])
                rested = not (ctx["b2b"] and starts and starts[0] and person_match(starts[0], g["name"]))
                return rested, recent, g["started"]
            pick = max(ok, key=rank)
        show = lambda g: {"name": g["name"], "svPct": round((g["sv"] + 0.897 * 300) / (g["sa"] + 300), 4)}  # noqa: E731
        out = {**show(pick), "confirmed": bool(fixed)}
        # Titulaire non confirmé : la doublure sert à vérifier que la value ne dépend pas de ce choix.
        rest = [g for g in ok if g is not pick and g["started"]]
        if not fixed and rest:
            out["alt"] = show(max(rest, key=lambda g: g["started"]))
        return out

    def build(self, event, _key, aliases):
        teams = self._teams()
        abbr = max(teams, key=lambda t: similarity(event["home_team"], teams[t], aliases))
        g = pair(event, self.schedule(abbr), aliases)
        if not g:
            return None
        warn = []
        if self.inj is None:
            try:
                self.inj = espn_injuries(self.http, "hockey/nhl")
            except ProviderError as e:
                log.warning("Blessures NHL indisponibles : %s", e)
                self.inj = {}
        if not self.inj:
            warn.append("Flux de blessures indisponible : absences non prises en compte.")
        home, away = self.side(g["home_id"], g["home"], g), self.side(g["away_id"], g["away"], g)
        return {"ref": f"nhl:{g['id']}", "league": "NHL", "start": g["start"], "home": home, "away": away, "warnings": warn}

    def finals(self, refs=()):
        # Équipes sans match coté aujourd'hui : leur calendrier n'a pas été chargé, on lit la fiche du match.
        slim = lambda d: {"done": d["gameState"] in self.DONE, "score": [d["homeTeam"].get("score"), d["awayTeam"].get("score")], "ot": (d.get("periodDescriptor") or {}).get("periodType") in ("OT", "SO")}  # noqa: E731
        for i in sorted({int(r[4:]) for r in refs if r.startswith("nhl:")} - self.games.keys())[:30]:
            try:
                self.settled[i] = self.get(f"/gamecenter/{i}/landing", 3 * HOUR, slim)
            except (ProviderError, KeyError):
                continue
        self.ended = {i: g for i, g in {**self.settled, **self.games}.items() if g["done"]}
        return {f"nhl:{i}": g["score"] for i, g in self.ended.items()}

    def calendar(self):
        """Toute la semaine, y compris les équipes dont aucune cote n'est encore ouverte."""
        teams = self._teams()
        slim = lambda d: [{"id": g["id"], "start": g["startTimeUTC"], "done": g["gameState"] in self.DONE, "home": g["homeTeam"]["abbrev"], "away": g["awayTeam"]["abbrev"]} for day in d["gameWeek"] for g in day["games"] if g["gameType"] in (2, 3)]  # noqa: E731
        try:
            week = self.get("/schedule/now", 3 * HOUR, slim)
        except (ProviderError, KeyError):
            week = []
        rows = {g["id"]: g for g in self.games.values()}
        rows.update({g["id"]: {**g, "start": iso(parse_dt(g["start"])), "home": teams.get(g["home"], g["home"]), "away": teams.get(g["away"], g["away"])} for g in week})
        return [(f"nhl:{i}", "NHL", g) for i, g in rows.items()]

    def overtime(self):
        return {f"nhl:{i}" for i, g in self.ended.items() if g["ot"]}


# ===================================================================== TENNIS
class Tennis:
    URL = "https://api.api-tennis.com/tennis/"
    CLAY = ("french_open", "monte_carlo", "madrid", "italian", "rome", "barcelona", "munich", "hamburg", "wta_stuttgart", "charleston", "rio", "strasbourg")
    GRASS = ("wimbledon", "atp_stuttgart", "halle", "queens", "berlin", "eastbourne", "bad_homburg")
    SLAMS = ("aus_open", "french_open", "wimbledon", "us_open")

    def __init__(self, http, key):
        self.http, self.key, self.upcoming = http, key, None

    def get(self, method, ttl=0, **params):
        def check(body):
            if str(body.get("success")) != "1" and body.get("error") not in (None, "0", 0):
                raise ProviderError(f"API-Tennis : {method} refusé (vérifier la clé et l'abonnement)")
        return self.http.get("tennis", self.URL, {"method": method, "APIkey": self.key, **params}, ttl=ttl, check=check).get("result") or []

    def schedule(self, _key=None):
        if self.upcoming is None:
            now, self.upcoming = utcnow(), []
            for f in self.get("get_fixtures", 5 * HOUR, date_start=(now - timedelta(days=3)).strftime("%Y-%m-%d"), date_stop=(now + timedelta(days=7)).strftime("%Y-%m-%d"), timezone="UTC"):
                if "singles" not in f["event_type_type"].lower():
                    continue
                self.upcoming.append({"id": f["event_key"], "start": f"{f['event_date']}T{f['event_time'] or '12:00'}:00Z", "home": f["event_first_player"], "away": f["event_second_player"],
                                      "home_id": f["first_player_key"], "away_id": f["second_player_key"], "league": f["tournament_name"], "result": f.get("event_final_result"), "done": f.get("event_status") == "Finished"})
        return self.upcoming

    @staticmethod
    def _stats(f, me, op):
        """Métriques de service et de retour ; le retour se déduit du service adverse."""
        d = defaultdict(dict)
        for s in f.get("statistics") or []:
            if s.get("stat_period") == "match":
                d[str(s["player_key"])][s["stat_name"].lower()] = s

        def serve(k):
            a, b = d[k].get("1st serve points won"), d[k].get("2nd serve points won")
            if not a or not b or not a.get("stat_total") or not b.get("stat_total"):
                return None
            w1, t1, w2, t2 = (int(x) for x in (a["stat_won"], a["stat_total"], b["stat_won"], b["stat_total"]))
            return t1 / (t1 + t2), w1 / t1, w2 / t2, (w1 + w2) / (t1 + t2)
        mine, his = serve(str(me)), serve(str(op))
        if not mine or not his:
            return None
        out = {"fi": round(mine[0], 3), "fsw": round(mine[1], 3), "ssw": round(mine[2], 3), "rpw": round(1 - his[3], 3)}
        bp = d[str(me)].get("break points saved")
        if bp and bp.get("stat_total") and int(bp["stat_total"]) > 0:
            # 3 balles de break « moyennes » ajoutées : l'échantillon par match est minuscule.
            out["bps"] = round((int(bp["stat_won"]) + 0.6 * 3) / (int(bp["stat_total"]) + 3), 3)
        ace = d[str(me)].get("aces")
        return out, int(ace["stat_value"]) if ace and str(ace.get("stat_value")).isdigit() else None

    def side(self, key, name, start, surface, override):
        t = parse_dt(start)
        rows = self.get("get_fixtures", 20 * HOUR, player_key=key, date_start=(t - timedelta(days=240)).strftime("%Y-%m-%d"), date_stop=(utcnow()).strftime("%Y-%m-%d"), timezone="UTC")
        rows = [f for f in rows if f.get("event_status") == "Finished" and "singles" in f["event_type_type"].lower() and f"{f['event_date']}T{f['event_time'] or '12:00'}:00Z" < start]
        rows.sort(key=lambda f: (f["event_date"], f["event_time"] or ""), reverse=True)
        form, aces, long = [], [], 0
        for f in rows[:15]:
            first = str(f["first_player_key"]) == str(key)
            row = {"res": "W" if (f["event_winner"] == "First Player") == first else "L"}
            st = self._stats(f, key, f["second_player_key"] if first else f["first_player_key"])
            if st:
                row.update(st[0])
                if st[1] is not None:
                    aces.append(st[1])
            form.append(row)
            sets = [int(x) for x in (f.get("event_final_result") or "0 - 0").split("-") if x.strip().isdigit()]
            if t - parse_dt(f"{f['event_date']}T00:00:00Z") <= timedelta(days=7) and len(sets) == 2 and abs(sets[0] - sets[1]) == 1 and min(sets) > 0:
                long += 1
        last = parse_dt(f"{rows[0]['event_date']}T{rows[0]['event_time'] or '12:00'}:00Z") if rows else t - timedelta(days=14)
        aff, rank = self._surface(key, surface)
        status = (override or {}).get("status", "ok")
        return {"name": name, "short": norm_last(name), "form": form, "surfaceAff": aff, "rank": rank,
                "ctx": {"restDays": max(0, (t - last).days), "b2b": False, "games7d": sum(t - parse_dt(f"{f['event_date']}T00:00:00Z") <= timedelta(days=7) for f in rows[:15]), "travelKm": 0, "longMatches": long},
                "players": [{"name": name, "role": "Joueur", "status": status, "note": (override or {}).get("note"), "impact": {"att": 0.02, "def": 0}, "logs": {"aces": aces}}]}

    def _surface(self, key, surface):
        """% de victoires sur la surface moins % global (2 saisons), tiré vers 0 sur petit échantillon."""
        data = self.get("get_players", 3 * DAY, player_key=key)
        num = lambda s, k: int(s.get(k) or 0)  # noqa: E731
        stats = sorted((s for s in (data[0].get("stats") if data else []) or [] if s.get("type") == "singles"), key=lambda s: str(s["season"]), reverse=True)[:2]
        w, l = (sum(num(s, f"{surface}_{x}") for s in stats) for x in ("won", "lost"))
        tw, tl = (sum(num(s, f"{f}_{x}") for s in stats for f in ("hard", "clay", "grass")) for x in ("won", "lost"))
        rank = next((num(s, "rank") for s in stats if num(s, "rank")), None)
        return (round((w / (w + l) - tw / (tw + tl)) * (w + l) / (w + l + 15), 3) if w + l else 0), rank

    def build(self, event, sport_key, aliases, overrides=()):
        t = parse_dt(event["commence_time"])
        for g in self.schedule():
            if g["done"] or abs((parse_dt(g["start"]) - t).total_seconds()) > 30 * HOUR:
                continue
            straight = person_match(event["home_team"], g["home"]) and person_match(event["away_team"], g["away"])
            if not straight and not (person_match(event["home_team"], g["away"]) and person_match(event["away_team"], g["home"])):
                continue
            # L'ordre des joueurs doit rester celui des cotes.
            ids = (g["home_id"], g["away_id"]) if straight else (g["away_id"], g["home_id"])
            surface, tour, best_of = self.setting(sport_key)
            find = lambda n: next((o for o in overrides if o.get("sport") == "tennis" and person_match(o["player"], n)), None)  # noqa: E731
            home, away = (self.side(i, n, event["commence_time"], surface, find(n)) for i, n in zip(ids, (event["home_team"], event["away_team"])))
            warn = [f"{s['name']} : statistiques de service disponibles sur {sum('fi' in x for x in s['form'])} match(s) seulement." for s in (home, away) if sum("fi" in x for x in s["form"]) < 6]
            return {"ref": f"tennis:{g['id']}:{'h' if straight else 'a'}", "league": g["league"], "start": event["commence_time"], "home": home, "away": away, "warnings": warn,
                    "surface": surface, "tour": tour, "bestOf": best_of}
        return None

    @classmethod
    def setting(cls, sport_key):
        """Surface, circuit et format déduits du nom du tournoi."""
        surface = "clay" if any(x in sport_key for x in cls.CLAY) else "grass" if any(x in sport_key for x in cls.GRASS) else "hard"
        tour = "WTA" if "_wta_" in sport_key else "ATP"
        return surface, tour, 5 if tour == "ATP" and any(x in sport_key for x in cls.SLAMS) else 3

    def finals(self, _refs=()):
        out = {}
        for g in self.upcoming or []:
            sets = [int(x) for x in (g["result"] or "").split("-") if x.strip().isdigit()]
            if g["done"] and len(sets) == 2:
                out[f"tennis:{g['id']}:h"], out[f"tennis:{g['id']}:a"] = tuple(sets), tuple(sets[::-1])
        return out


class TmlTennis(Tennis):
    """Résultats et statistiques de service ATP / WTA, publiés chaque jour par TennisMyLife.

    Usage personnel et non commercial. Les fichiers bruts ne sont ni mis en cache ni commités :
    leur redistribution n'est pas autorisée. Seules des statistiques dérivées quittent la mémoire.
    """

    DATA = "https://stats.tennismylife.org/data/"
    ROUNDS = {r: i for i, r in enumerate(("Q1", "Q2", "Q3", "RR", "R128", "R64", "R32", "R16", "QF", "SF", "BR", "F"))}

    def __init__(self, http):
        self.http, self.tours = http, {}

    def rows(self, tour):
        if tour not in self.tours:
            y, sfx, pre = utcnow().year, "_wta" if tour == "WTA" else "", "wta_" if tour == "WTA" else ""
            seen, errors = {}, []
            for name in (f"{y - 1}{sfx}", f"{y}{sfx}", f"{pre}ongoing_tourneys"):
                try:
                    text = self.http.get("tml", f"{self.DATA}{name}.csv", text=True)
                except ProviderError as e:  # début janvier, le fichier de l'année peut ne pas exister encore
                    errors.append(str(e))
                    continue
                for r in csv.DictReader(io.StringIO(text)):
                    if r.get("winner_name") and r.get("loser_name") and len(r.get("tourney_date") or "") == 8:
                        seen[r["tourney_id"], r["winner_name"], r["loser_name"], r["round"]] = r
            if not seen:
                raise ProviderError(errors[0] if errors else "tml : fichiers vides")
            self.tours[tour] = sorted(seen.values(), key=lambda r: (r["tourney_date"], self.ROUNDS.get(r["round"], 3)), reverse=True)
        return self.tours[tour]

    def schedule(self, _key=None):
        return self.rows("WTA" if "_wta_" in (_key or "") else "ATP")

    def _name(self, tour, name):
        names = {n for r in self.rows(tour) for n in (r["winner_name"], r["loser_name"])}
        target = norm(name, False)
        return next((n for n in names if norm(n, False) == target), None) or next((n for n in names if person_match(n, name)), None)

    @staticmethod
    def _line(r, me, op):
        """Statistiques d'un joueur sur un match ; `me` / `op` valent « w » (vainqueur) ou « l »."""
        def v(side, k):
            try:
                return float(r[f"{side}_{k}"])
            except (KeyError, TypeError, ValueError):
                return None
        svpt, fin, w1, w2 = (v(me, k) for k in ("svpt", "1stIn", "1stWon", "2ndWon"))
        o_svpt, o1, o2 = (v(op, k) for k in ("svpt", "1stWon", "2ndWon"))
        if None in (svpt, fin, w1, w2, o_svpt, o1, o2) or not (0 < fin < svpt) or o_svpt <= 0:
            return {}, None
        out = {"fi": round(fin / svpt, 3), "fsw": round(w1 / fin, 3), "ssw": round(w2 / (svpt - fin), 3), "rpw": round(1 - (o1 + o2) / o_svpt, 3)}
        saved, faced = v(me, "bpSaved"), v(me, "bpFaced")
        if saved is not None and faced:
            out["bps"] = round((saved + 0.6 * 3) / (faced + 3), 3)
        ace = v(me, "ace")
        return out, None if ace is None else int(ace)

    def player(self, tour, name, start, surface, override):
        known, t = self._name(tour, name), parse_dt(start)
        day = lambda r: parse_dt(f"{r['tourney_date'][:4]}-{r['tourney_date'][4:6]}-{r['tourney_date'][6:]}T00:00:00Z")  # noqa: E731
        rows = [r for r in self.rows(tour) if known in (r["winner_name"], r["loser_name"]) and day(r) < t] if known else []
        form, aces, long = [], [], 0
        for r in rows[:15]:
            won = r["winner_name"] == known
            st, ace = self._line(r, *(("w", "l") if won else ("l", "w")))
            form.append({"res": "W" if won else "L", **st})
            if ace is not None:
                aces.append(ace)
            sets = sum("-" in x for x in (r.get("score") or "").split())
            long += t - day(r) <= timedelta(days=7) and sets == int(r.get("best_of") or 3)
        w = {s: [0, 0] for s in ("hard", "clay", "grass")}
        for r in rows:
            if (r.get("surface") or "").lower() in w:
                w[r["surface"].lower()][r["winner_name"] != known] += 1
        (a, b), tw, tl = w[surface], sum(x[0] for x in w.values()), sum(x[1] for x in w.values())
        rank = next((x for r in rows for x in [r["winner_rank" if r["winner_name"] == known else "loser_rank"]] if x), None)
        gap = (t - day(rows[0])).days if rows else 14
        return {"name": name, "short": norm_last(name), "form": form, "rank": int(float(rank)) if rank else None,
                "surfaceAff": round((a / (a + b) - tw / (tw + tl)) * (a + b) / (a + b + 15), 3) if a + b else 0,
                "ctx": {"restDays": max(0, gap), "b2b": False, "games7d": sum(t - day(r) <= timedelta(days=7) for r in rows[:15]), "travelKm": 0, "longMatches": long},
                "players": [{"name": name, "role": "Joueur" if tour == "ATP" else "Joueuse", "status": (override or {}).get("status", "ok"), "note": (override or {}).get("note"),
                             "impact": {"att": 0.02, "def": 0}, "logs": {"aces": aces}}]}

    def build(self, event, sport_key, aliases, overrides=()):
        surface, tour, best_of = self.setting(sport_key)
        find = lambda n: next((o for o in overrides if o.get("sport") == "tennis" and person_match(o["player"], n)), None)  # noqa: E731
        home, away = (self.player(tour, aliases.get(n, n), event["commence_time"], surface, find(n)) for n in (event["home_team"], event["away_team"]))
        warn = [f"{s['name']} : statistiques de service disponibles sur {sum('fi' in x for x in s['form'])} match(s) seulement." for s in (home, away) if sum("fi" in x for x in s["form"]) < 6]
        league = sport_key.removeprefix("tennis_").replace("_", " ").title().replace("Atp", "ATP").replace("Wta", "WTA")
        return {"ref": f"tml|{tour}|{event['commence_time'][:10]}|{event['home_team']}|{event['away_team']}", "league": league, "start": event["commence_time"],
                "home": home, "away": away, "warnings": warn, "surface": surface, "tour": tour, "bestOf": best_of}

    def finals(self, refs=()):
        out = {}
        for ref in {r for r in refs if r.startswith("tml|")}:
            _, tour, day, home, away = ref.split("|")
            for r in self.rows(tour):
                gap = (parse_dt(f"{day}T00:00:00Z") - parse_dt(f"{r['tourney_date'][:4]}-{r['tourney_date'][4:6]}-{r['tourney_date'][6:]}T00:00:00Z")).days
                if -3 <= gap <= 15 and not any(x in (r.get("score") or "") for x in ("RET", "W/O", "DEF")):
                    for h, a, res in ((home, away, (2, 0)), (away, home, (0, 2))):
                        if person_match(r["winner_name"], h) and person_match(r["loser_name"], a):
                            out[ref] = res
        return out


def norm_last(name):
    return name.split()[-1][:3].upper()
