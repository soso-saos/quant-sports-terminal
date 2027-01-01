"""Test de bout en bout avec de fausses réponses HTTP, au format documenté de chaque API."""
import json
import random
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import engine  # noqa: E402
import providers  # noqa: E402
import run_daily  # noqa: E402
from common import DB, Http, iso, person_match, similarity, utcnow  # noqa: E402
from providers import EspnNba, Nhl, OddsApi, TmlTennis  # noqa: E402

R = random.Random(7)
NOW = utcnow()
T = lambda d, h=0: iso(NOW + timedelta(days=d, hours=h))  # noqa: E731


def book(event):
    draw = [{"name": "Draw", "price": 3.4}] if event["sport"] == "soccer_france_ligue_one" else []
    line = {"soccer_france_ligue_one": 2.5, "basketball_nba": 228.5, "icehockey_nhl": 6.0, "tennis_atp_test": 22.5}[event["sport"]]
    mk = lambda x: [{"key": "h2h", "outcomes": [{"name": event["home_team"], "price": 2.0 + x}, {"name": event["away_team"], "price": 2.1 - x}, *draw]},  # noqa: E731
                    {"key": "totals", "outcomes": [{"name": "Over", "price": 1.9 + x, "point": line}, {"name": "Under", "price": 1.92, "point": line}]}]
    return {**event, "bookmakers": [{"key": "winamax_fr", "title": "Winamax", "markets": mk(0)}, {"key": "unibet_fr", "title": "Unibet", "markets": mk(0.05)}]}


EVENTS = {
    "soccer_france_ligue_one": ("Paris Saint Germain", "Olympique Lyonnais"), "basketball_nba": ("Boston Celtics", "Los Angeles Lakers"),
    "icehockey_nhl": ("Montréal Canadiens", "St Louis Blues"), "tennis_atp_test": ("Jean Dupont-Martin", "Karl Muster"),
}


def fixture(i, day, home, away, done=True, detail=False):
    f = {"fixture": {"id": i, "date": T(day), "status": {"short": "FT" if done else "NS"}}, "league": {"name": "Ligue 1"},
         "teams": {"home": {"id": home[0], "name": home[1]}, "away": {"id": away[0], "name": away[1]}}, "goals": {"home": R.randint(0, 3) if done else None, "away": R.randint(0, 3) if done else None}}
    if detail:
        f["statistics"] = [{"team": {"id": t}, "statistics": [{"type": "expected_goals", "value": "1.52" if i % 3 else None}, {"type": "Shots on Goal", "value": 5}, {"type": "Total Shots", "value": 13}]} for t in (home[0], away[0])]
        f["players"] = [{"team": {"id": t}, "players": [{"player": {"id": t * 100 + n, "name": f"Joueur {t}{n}"}, "statistics": [{"games": {"minutes": 90, "position": "FMD"[n]}, "shots": {"total": 3 - n, "on": None if n else 2}, "goals": {"total": 1 if n == 0 else None}}]} for n in range(3)]} for t in (home[0], away[0])]
    return f


PSG, OL, NICE = (85, "Paris Saint Germain"), (80, "Lyon"), (84, "Nice")
FIX = {i: (i, -3 - 4 * (i // 2), PSG if i % 2 else OL, NICE) for i in range(30)}


def foot(path, p):
    if path == "/injuries":
        return [{"fixture": {"id": 99}, "player": {"id": 8500, "name": "Joueur 850", "type": "Missing Fixture", "reason": "Knee Injury"}, "team": {"id": 85}}]
    if "ids" in p:
        assert len(p["ids"].split("-")) <= 20
        return [fixture(*FIX[int(i)], detail=True) for i in p["ids"].split("-")]
    return [fixture(*v) for v in FIX.values()] + [fixture(99, 1, PSG, OL, done=False)]


BOS, LAL, UTA = {"id": 2, "name": "Boston Celtics"}, {"id": 17, "name": "Los Angeles Lakers"}, {"id": 40, "name": "Utah Jazz"}


def nba_game(i, day, h, v, done=True):
    return {"id": i, "stage": 2, "date": {"start": T(day)}, "status": {"short": 3 if done else 1}, "teams": {"home": h, "visitors": v}, "scores": {"home": {"points": 118 if done else None}, "visitors": {"points": 109 if done else None}}}


def nba(path, p):
    if path == "/games":
        return [nba_game(i, 0.5 - 1 - i, UTA, BOS if i % 2 else LAL) for i in range(30)] + [nba_game(500, 0.5, BOS, LAL, False)]
    i = int(p.get("id", p.get("game")))
    ids = (40, 2 if i % 2 else 17)
    if path == "/games/statistics":
        return [{"team": {"id": t}, "statistics": [{"points": pts, "fgm": 42, "fga": 88, "fta": 21, "tpm": 13, "offReb": 10, "turnovers": 13, "min": "240:00"}]} for t, pts in zip(ids, (118, 109))]
    return [{"player": {"id": t * 10 + n, "firstname": "Jo", "lastname": f"Player{'abc'[n]}"}, "team": {"id": t}, "pos": "PG" if n == 0 else None, "min": "34", "points": 26 - 6 * n, "totReb": 5, "assists": 7 - 2 * n} for t in ids for n in range(3)]


def nhl(path):
    ab = {"MTL": 8, "STL": 19, "BUF": 7}
    if path == "/standings/now":
        return {"standings": [{"teamAbbrev": {"default": a}, "teamName": {"default": n}} for a, n in (("MTL", "Montréal Canadiens"), ("STL", "St. Louis Blues"), ("BUF", "Buffalo Sabres"))]}
    if m := re.match(r"/club-schedule-season/(\w+)/now", path):
        t = m[1]
        g = lambda i, d, h, a, done: {"id": i, "gameType": 2, "startTimeUTC": T(d), "gameState": "OFF" if done else "FUT", "homeTeam": {"abbrev": h, **({"score": 4} if done else {})}, "awayTeam": {"abbrev": a, **({"score": 2} if done else {})}}  # noqa: E731
        return {"games": [g(1000 * ab[t] + i, 1 - 1 - 2 * i, t, "BUF", True) for i in range(16)] + [g(77, 1, "MTL", "STL", False)]}
    if path == "/schedule/now":
        row = lambda i, d, h, a: {"id": i, "gameType": 2, "startTimeUTC": T(d), "gameState": "FUT", "homeTeam": {"abbrev": h}, "awayTeam": {"abbrev": a}}  # noqa: E731
        return {"gameWeek": [{"games": [row(77, 1, "MTL", "STL"), row(78, 3, "BUF", "MTL")]}]}
    if m := re.match(r"/club-stats/(\w+)/now", path):
        return {"goalies": [{"firstName": {"default": "Al"}, "lastName": {"default": n}, "gamesStarted": s, "saves": 900, "shotsAgainst": 1000} for n, s in (("Mask", 20), ("Pad", 8))]}
    gid, what = re.match(r"/gamecenter/(\d+)/(.+)", path).groups()
    t = next(k for k, v in ab.items() if v == int(gid) // 1000)
    if what == "right-rail":
        return {"teamGameStats": [{"category": "powerPlay", "homeValue": "1/4", "awayValue": "0/3"}]}
    if what == "play-by-play":
        plays = [{"typeDescKey": k, "situationCode": c, "details": {("scoringPlayerId" if k == "goal" else "shootingPlayerId"): pl}} for k, c, pl, n in
                 (("shot-on-goal", "1551", 1, 20), ("blocked-shot", "1551", 1, 10), ("goal", "1551", 9, 2), ("missed-shot", "1551", 9, 18), ("shot-on-goal", "1451", 9, 50)) for _ in range(n)]
        return {"homeTeam": {"id": ab[t]}, "awayTeam": {"id": 7}, "rosterSpots": [{"playerId": 1, "teamId": ab[t]}, {"playerId": 9, "teamId": 7}], "plays": plays}
    sk = lambda b: {"forwards": [{"playerId": b + i, "name": {"default": f"F. Skater{'xyz'[i]}"}, "sog": 3, "points": 1, "toi": "19:30"} for i in range(3)], "defense": [{"playerId": b + 5, "name": {"default": "D. Wall"}, "sog": 1, "points": 0, "toi": "24:10"}], "goalies": [{"name": {"default": "A. Mask"}, "starter": True}]}  # noqa: E731
    return {"homeTeam": {"abbrev": t, "sog": 33}, "awayTeam": {"abbrev": "BUF", "sog": 27}, "playerByGameStats": {"homeTeam": sk(ab[t] * 100), "awayTeam": sk(700)}}


def tennis(p):
    if p["method"] == "get_players":
        return [{"stats": [{"season": "2026", "type": "singles", "rank": "12", "hard_won": "30", "hard_lost": "10", "clay_won": "5", "clay_lost": "9", "grass_won": "", "grass_lost": ""}]}]
    st = lambda k, n, w, t: {"player_key": k, "stat_period": "match", "stat_name": n, "stat_value": "7" if n == "Aces" else "60%", "stat_won": w, "stat_total": t}  # noqa: E731
    row = lambda i, day, a, b, done: {"event_key": i, "event_date": T(day)[:10], "event_time": T(day)[11:16], "event_first_player": a[1], "first_player_key": a[0], "event_second_player": b[1], "second_player_key": b[0], "event_type_type": "Atp Singles",  # noqa: E731
                                      "tournament_name": "Test Open", "event_final_result": "2 - 1" if done else "-", "event_status": "Finished" if done else "", "event_winner": "First Player" if done else None,
                                      "statistics": [x for k in (a[0], b[0]) for x in (st(k, "1st serve points won", 35, 48), st(k, "2nd serve points won", 16, 30), st(k, "Break Points Saved", 3, 5), st(k, "Aces", None, None))] if done else []}
    D, M, O = (1, "J. Dupont-Martin"), (2, "K. Muster"), (3, "O. Other")
    if p.get("player_key"):
        me = D if p["player_key"] == 1 else M
        return [row(900 + i, -1 - 3 * i, me, O, True) for i in range(18)]
    return [row(1, 1, M, D, False)]  # ordre inversé par rapport aux cotes, volontairement


def espn(path, p):
    """Formats relevés le 31/12/2026 sur site.api.espn.com."""
    comp = lambda i, name, side, score, st: {"id": i, "homeAway": side, "score": str(score), "team": {"id": i, "displayName": name, "abbreviation": name[:3].upper()}, "statistics": st}  # noqa: E731
    shots = [{"name": "shotsOnTarget", "displayValue": "4"}, {"name": "totalShots", "displayValue": "11"}]

    def game(i, day, h, a, done, period=2):
        return {"id": str(i), "date": T(day)[:16] + "Z", "season": {"type": 14308 if "soccer" in path else 2}, "competitions": [{
            "status": {"period": period, "type": {"name": "STATUS_FULL_TIME" if done else "STATUS_SCHEDULED", "completed": done}},
            "competitors": [comp(*h, "home", 3 if done else 0, shots if done else []), comp(*a, "away", 1 if done else 0, shots if done else [])]}]}
    if path.endswith("/scoreboard"):
        assert re.fullmatch(r"\d{6}|\d{8}", p["dates"]), "ESPN refuse les plages de dates (HTTP 400)"
        inside = lambda g: g["date"][:10].replace("-", "").startswith(p["dates"])  # noqa: E731
        if path.startswith("/soccer/fra.1"):
            P, L, N = ("160", "Paris Saint-Germain"), ("167", "Lyon"), ("2502", "Nice")
            gs = [game(1000 + i, -2 - 4 * (i // 2), P if i % 2 else L, N, True) for i in range(30)] + [game(1, 1, P, L, False)]
        elif path.startswith("/soccer/uefa.champions"):
            gs = [game(5000, -1.2, ("999", "Ajax"), ("160", "Paris Saint-Germain"), True)]
        elif path.startswith("/soccer"):
            gs = []
        else:
            B, K, U = ("2", "Boston Celtics"), ("13", "Los Angeles Lakers"), ("26", "Utah Jazz")
            gs = [game(2000 + i, 0.5 - 1 - i, U, B if i % 2 else K, True, 5 if i == 1 else 4) for i in range(30)] + [game(2, 0.5, B, K, False)]
        return {"events": [g for g in gs if inside(g)]}
    if path.startswith("/soccer"):
        ids = ("999", "160") if p["event"] == "5000" else ("160" if int(p["event"]) % 2 else "167", "2502")
        man = lambda t, n: {"starter": n < 2, "subbedIn": n == 2, "athlete": {"id": f"{t}{n}", "displayName": f"Joueur {t}{n}"}, "position": {"abbreviation": ("F", "CD-L", "SUB")[n]}, "stats": [{"name": "totalShots", "value": 3.0 - n}, {"name": "shotsOnTarget", "value": 1.0}]}  # noqa: E731
        return {"rosters": [{"team": {"id": t}, "roster": [man(t, n) for n in range(3)] + [{"starter": False, "subbedIn": False, "athlete": {"id": "x", "displayName": "Banc"}}]} for t in ids]}
    ids = ("26", "2" if int(p["event"]) % 2 else "13")
    return {"boxscore": {
        "teams": [{"team": {"id": t}, "statistics": [{"name": "fieldGoalsMade-fieldGoalsAttempted", "displayValue": "41-95"}, {"name": "threePointFieldGoalsMade-threePointFieldGoalsAttempted", "displayValue": "15-41"}, {"name": "freeThrowsMade-freeThrowsAttempted", "displayValue": "14-18"},
                                                     {"name": "offensiveRebounds", "displayValue": "11"}, {"name": "turnovers", "displayValue": "13"}, {"name": "totalTurnovers", "displayValue": "14"}]} for t in ids],
        "players": [{"team": {"id": t}, "statistics": [{"keys": ["minutes", "points", "rebounds", "assists"], "athletes": [
            *({"athlete": {"id": f"{t}{n}", "displayName": f"Jo Player{'abcd'[n]}", "position": {"abbreviation": "G"}}, "didNotPlay": False, "stats": ["36", "28", "5", "7"]} for n in range(4)),
            {"athlete": {"id": "z", "displayName": "Dnp"}, "didNotPlay": True, "stats": []}]}]} for t in ids]}}


COLS = "tourney_id,surface,tourney_date,winner_name,winner_rank,loser_name,loser_rank,score,best_of,round,w_ace,w_svpt,w_1stIn,w_1stWon,w_2ndWon,w_bpSaved,w_bpFaced,l_ace,l_svpt,l_1stIn,l_1stWon,l_2ndWon,l_bpSaved,l_bpFaced"


def tml(name):
    if name != f"{NOW.year}.csv":
        return None if name.startswith(str(NOW.year)) else COLS + "\n"
    rows = [f"t{i},{'Clay' if i % 5 == 0 else 'Hard'},{(NOW - timedelta(days=2 + 6 * i)).strftime('%Y%m%d')},{w},12,{l},40,6-4 3-6 7-5,3,R16,8,80,50,38,16,4,6,3,85,50,33,17,5,9"
            for i in range(18) for w, l in (("Jean Dupont-Martin", "Otto Other"), ("Karl Muster", "Otto Other"))]
    return "\n".join([COLS, *rows, f"tx,Hard,{NOW:%Y%m%d},Karl Muster,30,Jean Dupont-Martin,12,6-3 6-3,3,F" + "," * 14]) + "\n"


class Response:
    def __init__(self, body, code=200, cost=None):
        self.body, self.status_code, self.text = body, code, body if isinstance(body, str) else ""
        self.headers = {"x-requests-remaining": "480", **({} if cost is None else {"x-requests-last": str(cost)})}

    def json(self):
        return json.loads(json.dumps(self.body))


class Session:
    def __init__(self, free_plan=False):
        self.calls, self.credits, self.free_plan = [], 0, free_plan

    def get(self, url, params=None, headers=None, timeout=None):
        self.calls.append(url)
        host, path = re.match(r"https://([^/]+)(/.*)", url).groups()
        if host == "api.the-odds-api.com":
            path = path.removeprefix("/v4/sports")
            if not path:
                return Response([{"key": k, "active": True, "has_outrights": False} for k in EVENTS], cost=0)
            key = path.split("/")[1]
            if path.endswith("/events"):
                h, a = EVENTS[key]
                return Response([{"id": f"ev{key[:4]}", "commence_time": T(1), "home_team": h, "away_team": a}], cost=0)
            cost = len(params["markets"].split(",")) * len(params["regions"].split(","))
            self.credits += cost
            if "/events/" in path:
                assert key in ("basketball_nba", "icehockey_nhl", "soccer_france_ligue_one")
                who, mk, pt = {"basketball_nba": ("Jo Playera", "player_points", 24.5), "icehockey_nhl": ("Foo Skaterx", "player_shots_on_goal", 2.5)}.get(key, ("Inconnu", "player_shots_on_target", 0.5))
                return Response({"bookmakers": [{"title": "DraftKings", "markets": [{"key": mk, "outcomes": [{"name": n, "description": who, "price": 1.9, "point": pt} for n in ("Over", "Under")]}]}]}, cost=cost)
            h, a = EVENTS[key]
            e = book({"id": f"ev{key[:4]}", "sport": key, "commence_time": T(0.5 if "nba" in key else 1), "home_team": h, "away_team": a})
            for b in e["bookmakers"]:
                b["markets"] = [m for m in b["markets"] if m["key"] in params["markets"].split(",")]
            return Response([e], cost=cost)
        if host.endswith("api-sports.io") and self.free_plan:
            return Response({"errors": {"plan": "Free plans do not have access to this season, try from 2022 to 2024."}, "response": []})
        if host == "stats.tennismylife.org":
            body = tml(path.removeprefix("/data/"))
            return Response(body or "", 200 if body is not None else 404)
        if host == "v3.football.api-sports.io":
            return Response({"errors": [], "response": foot(path, params or {})})
        if host == "v2.nba.api-sports.io":
            return Response({"errors": [], "response": nba(path, params)})
        if host == "api-web.nhle.com":
            return Response(nhl(path.removeprefix("/v1")))
        if host == "api.api-tennis.com":
            return Response({"success": 1, "result": tennis(params)})
        path = path.removeprefix("/apis/site/v2/sports")
        if not path.endswith("/injuries"):
            return Response(espn(path, params))
        team, who = ("Boston Celtics", "Jo Playera") if "nba" in path else ("Montreal Canadiens", "Al Mask")
        return Response({"injuries": [{"displayName": team, "injuries": [{"status": "Day-To-Day" if "nba" in path else "Out", "athlete": {"displayName": who}, "details": {"type": "Ankle"}}]}]})


def run(tmp_path, monkeypatch, session, **env):
    for k, v in {"THE_ODDS_API_KEY": "SECRET1", "API_SPORTS_KEY": "SECRET2", "API_TENNIS_KEY": "SECRET3", "PROPS_MAX_EVENTS": "10", "API_SPORTS_DAILY": "95", "GITHUB_STEP_SUMMARY": str(tmp_path / "summary.md"), **env}.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setattr(run_daily, "load_env", lambda: None)
    code = run_daily.main(["--db", str(tmp_path / "t.db"), "--out", str(tmp_path / "m.json")], session=session, sleep=lambda _: None)
    out = tmp_path / "m.json"
    return code, json.loads(out.read_text()) if out.exists() else None


def test_full_run(tmp_path, monkeypatch, caplog):
    s = Session()
    code, data = run(tmp_path, monkeypatch, s)
    assert code == 0, caplog.text
    ms = {m["sport"]: m for m in data["matches"]}
    assert set(ms) == {"foot", "tennis", "nba", "nhl"}, caplog.text
    assert "ignoré" not in caplog.text
    assert "SECRET" not in caplog.text and "SECRET" not in json.dumps(data)

    f = ms["foot"]
    assert (f["home"]["name"], f["away"]["name"]) == ("Paris Saint Germain", "Lyon")
    assert len(f["home"]["form"]) == 15 and any(p["status"] == "out" for p in f["home"]["players"])
    assert any("xG" in w for w in f["warnings"])

    b = ms["nba"]
    assert b["home"]["ctx"]["b2b"] is False or b["away"]["ctx"]["b2b"] is True or b["home"]["ctx"]["restDays"] <= 2
    assert 95 < b["home"]["form"][0]["pace"] < 105 and b["away"]["ctx"]["travelKm"] > 3000
    assert next(p for p in b["home"]["players"] if p["name"] == "Jo Playera")["status"] == "doubt"
    assert b["props"][0]["stat"] == "points" and b["props"][0]["over"]["fair"] == 0.5

    h = ms["nhl"]
    assert abs(h["home"]["form"][0]["cf"] - 0.6) < 1e-9 and h["home"]["form"][0]["ff"] == 0.5
    assert h["home"]["goalie"]["name"] == "Al Pad" and h["away"]["goalie"]["alt"]["name"] == "Al Mask" and not h["home"]["goalie"]["confirmed"]  # titulaire blessé -> doublure
    assert h["totals"]["line"] == 6.0

    t = ms["tennis"]
    assert t["home"]["name"] == "Jean Dupont-Martin" and t["home"]["form"][0]["fi"] == 0.615
    assert t["home"]["surfaceAff"] > 0 and t["home"]["ctx"]["longMatches"] >= 2
    for m in data["matches"]:
        r = engine.evaluate(m)
        assert abs(sum(r["probs"].values()) - 1) < 1e-9 and len(r["picks"]) >= 2

    # Relance le même jour : tout est en cache, aucun crédit ni requête API-Sports.
    n, credits = len(s.calls), s.credits
    assert credits <= 20
    assert run(tmp_path, monkeypatch, s)[0] == 0
    assert s.credits == credits and not [u for u in s.calls[n:] if "api-sports" in u]


def test_free_tier(tmp_path, monkeypatch, caplog):
    """Le cas réel à 0 € : API-Sports refuse la saison en cours, pas de clé API-Tennis."""
    caplog.set_level("INFO")
    s = Session(free_plan=True)
    code, data = run(tmp_path, monkeypatch, s, API_TENNIS_KEY="", PROPS_MAX_EVENTS="0")
    ms = {m["sport"]: m for m in data["matches"]}
    assert code == 0 and set(ms) == {"foot", "tennis", "nba", "nhl"}, caplog.text
    assert "ignoré" not in caplog.text and "Free plans" in caplog.text and "incomplet" not in caplog.text
    # Le calendrier signale les matchs sans cote, jamais ceux déjà chargés.
    assert [(g["home"], g["away"]) for g in data["upcoming"] if g["sport"] == "nhl"] == [("Buffalo Sabres", "Montréal Canadiens")]
    assert data["results"]["sports"][0]["n"] == 0
    assert s.credits == 2 + 2 + 2 + 1  # foot, NBA, NHL à 2 marchés, tennis à 1
    assert len([u for u in s.calls if "api-sports" in u]) <= 2

    f = ms["foot"]
    assert (f["home"]["name"], f["home"]["short"], len(f["home"]["form"])) == ("Paris Saint-Germain", "PAR", 15)
    assert f["home"]["form"][0] == {"res": "L", "gf": 1, "ga": 3, "xgf": 1.18, "xga": 1.18}  # le match européen compte
    assert f["home"]["ctx"]["restDays"] == 2 and len(f["home"]["players"]) == 3
    assert {p["role"] for p in f["home"]["players"]} >= {"Attaquant", "Défenseur"}

    b = ms["nba"]["home"]
    ot, reg = b["form"][0], b["form"][1]  # le dernier match de Boston est allé en prolongation
    assert ot["ortg"] == reg["ortg"] and ot["pace"] < reg["pace"] and 95 < reg["pace"] < 108
    assert next(p for p in b["players"] if p["name"] == "Jo Playera")["status"] == "doubt"

    t = ms["tennis"]
    assert t["home"]["form"][1]["fi"] == 0.625 and t["home"]["rank"] == 12 and abs(t["home"]["surfaceAff"]) < 0.05
    assert t["home"]["ctx"]["longMatches"] == 1 and "totals" not in t
    for m in data["matches"]:
        assert abs(sum(engine.evaluate(m)["probs"].values()) - 1) < 1e-9
    assert "crédits aujourd'hui (plafond 20)" in (tmp_path / "summary.md").read_text()

    # La base est publique : aucune clé ni fichier TennisMyLife brut ne doit s'y trouver.
    raw = (tmp_path / "t.db").read_bytes()
    assert b"SECRET" not in raw and b"Otto Other" not in raw


def test_tennis_results(tmp_path):
    p = TmlTennis(Http(DB(tmp_path / "x.db"), Session(), lambda _: None))
    ref = f"tml|ATP|{NOW:%Y-%m-%d}|Jean Dupont-Martin|Karl Muster"
    assert p.finals([ref, "nba:1"]) == {ref: (0, 2)}


def test_quota_is_strict(tmp_path, monkeypatch):
    """Un mois de 31 jours, quatre passages par jour plus une relance, plus de compétitions que le budget n'en permet."""
    keys = ["soccer_france_ligue_one", "soccer_epl", "basketball_nba", "icehockey_nhl", "soccer_spain_la_liga", "soccer_italy_serie_a", "tennis_atp_x", "tennis_atp_y", "tennis_wta_x", "tennis_wta_y", "soccer_germany_bundesliga"]
    clock = {"day": 1, "hour": 7}
    now = lambda: datetime(2027, 1, clock["day"], clock["hour"], tzinfo=timezone.utc)  # noqa: E731
    monkeypatch.setattr("common.utcnow", now), monkeypatch.setattr("providers.utcnow", now)
    monkeypatch.setattr("common.time.time", lambda: now().timestamp())

    class Many(Session):
        def get(self, url, params=None, **_):
            ev = [{"id": "e", "commence_time": iso(now() + timedelta(days=1)), "home_team": "A", "away_team": "B", "bookmakers": []}]
            if url.endswith("/odds"):
                cost = len(params["markets"].split(","))
                self.credits += cost
                self.paid.append(url.split("/")[-2])
                return Response(ev, cost=cost)
            return Response(ev if url.endswith("/events") else [{"key": k, "active": True} for k in keys], cost=0)
    db, total = DB(tmp_path / "q.db"), 0
    for day in range(1, 32):
        s = Many()
        s.paid = []
        for hour in (7, 8, 12, 17, 21):
            clock.update(day=day, hour=hour)
            odds = OddsApi(Http(db, s, lambda _: None), "k")
            plan, _ = odds.plan(run_daily.PRIORITY, 7)
            # NBA et NHL restent affichées à chaque passage, même plafond atteint.
            assert {"basketball_nba", "icehockey_nhl"} <= {k for _, k, _ in plan}, (day, hour)
            for _sport, k, markets in plan:
                odds.events(k, 7, markets)
        assert 12 <= s.credits <= 20 and s.paid.count("basketball_nba") == s.paid.count("icehockey_nhl") == 2, (day, s.paid)
        total += s.credits
    assert 460 <= total <= 480


def test_football_is_not_refreshed_for_nothing(tmp_path, monkeypatch):
    odds = OddsApi(Http(DB(tmp_path / "f.db"), Session(), lambda _: None), "k")
    monkeypatch.setattr(odds, "_free", lambda *_a, **_k: [{"commence_time": T(5)}])
    assert odds.freshness("soccer_epl") == 3 * 86400
    monkeypatch.setattr(odds, "_free", lambda *_a, **_k: [{"commence_time": T(2)}])
    assert odds.freshness("soccer_epl") <= 86400


def test_football_ratings():
    """Deux groupes de niveaux différents : battre des forts doit compter plus que battre des faibles."""
    rows, r = [], random.Random(3)
    level = {str(i): 1.6 if i < 6 else 0.7 for i in range(12)}
    for d in range(1, 300, 3):
        h, a = r.sample(sorted(level), 2)
        rows.append({"id": f"g{d}", "start": T(-d), "done": True, "home_id": h, "away_id": a, "score": [round(1.5 * level[h] / level[a]), round(1.2 * level[a] / level[h])], "stats": {}})
    base, ratios = providers.football_ratings(rows, NOW)
    strong, weak = ([base["teams"][t] for t, v in level.items() if v == x] for x in (1.6, 0.7))
    assert min(t["att"] for t in strong) > max(t["att"] for t in weak) and max(t["def"] for t in strong) < min(t["def"] for t in weak)
    assert base["home"] > 1 and len(ratios) == 2 * len(rows)
    assert providers.football_ratings(rows[:20], NOW) == (None, {})


def test_espn_overtime():
    assert EspnNba._slim({"boxscore": {}}) == {"teams": {}, "players": []}


def test_budget_and_outage(tmp_path, monkeypatch, caplog):
    code, data = run(tmp_path, monkeypatch, Session(), API_SPORTS_DAILY="3")
    assert code == 0 and "budget de 3 requêtes" in caplog.text
    assert DB(tmp_path / "t.db").spent("apisports") == 3

    class Down(Session):
        def get(self, *a, **k):
            return Response({}, 500)
    before = (tmp_path / "m.json").read_text()
    (tmp_path / "t.db").unlink()
    code, _ = run(tmp_path, monkeypatch, Down())
    assert code == 1 and (tmp_path / "m.json").read_text() == before  # l'ancien fichier est conservé


def test_settle(tmp_path, capsys):
    db = DB(tmp_path / "s.db")
    row = lambda i, kind, side, line: db.c.execute("INSERT INTO picks VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,NULL)", (i, "foot:1", "foot", T(-1), kind, side, line, "", 2.0, .55, .6, .5, .1, 60, 1, i))  # noqa: E731
    row("a", "1N2", "home", None), row("b", "1N2", "draw", None), row("c", "OU", "over", 2.5), row("d", "OU", "under", 3.0)
    run_daily.settle(db, {"foot:1": (2, 1)})
    assert dict(db.c.execute("SELECT id, won FROM picks")) == {"a": 1, "b": 0, "c": 1, "d": 2}  # 2 = mise remboursée
    res = run_daily.results(db)
    assert res["sports"][0] | {"clv": 0} == {"sport": "all", "n": 3, "model": 0.2267, "market": 0.25, "signals": 3, "won": 2, "expected": 1.65, "profit": 1.0, "clv": 0}
    assert res["curve"][-1]["v"] == 1.0 and len(res["last"]) == 3
    run_daily.evaluate(db)
    assert "Brier" in capsys.readouterr().out


def test_names():
    assert similarity("Paris Saint Germain", "Paris FC") < 1
    assert similarity("Olympique Lyonnais", "Lyon") >= 0.6
    assert person_match("Jannik Sinner", "J. Sinner") and not person_match("Alexander Zverev", "M. Zverev")
    assert Nhl.corsi({"rosterSpots": [], "plays": []})[0] == {}


def test_nhl_formats_are_not_mixed(tmp_path):
    """Cotes réelles du 31/12/2026 : trois bookmakers à 60 minutes, un prolongation incluse."""
    book = lambda t, h, a, d=None: {"title": t, "markets": [{"key": "h2h", "outcomes": [{"name": "Red Wings", "price": h}, {"name": "Hurricanes", "price": a}] + ([{"name": "Draw", "price": d}] if d else [])}]}  # noqa: E731
    ev = {"home_team": "Red Wings", "away_team": "Hurricanes", "bookmakers": [book("Unibet", 4.35, 1.53, 4.4), book("Winamax", 4.3, 1.52, 4.6), book("NetBet", 3.05, 1.24)]}
    h2h, _ = providers.read_markets(ev)
    assert len(h2h["home"]) == len(h2h["draw"]) == 2 and all(b != "NetBet" for _, b in h2h["home"])
    ev["bookmakers"] = ev["bookmakers"][2:]
    assert not providers.read_markets(ev)[0].get("draw")

    db = DB(tmp_path / "t.sqlite3")
    for i, (side, line) in enumerate((("draw", 60), ("home", 60), ("home", None))):
        db.c.execute("INSERT INTO picks(id, ref, sport, kind, side, line) VALUES(?, 'nhl:1', 'nhl', '1N2', ?, ?)", (str(i), side, line))
    run_daily.settle(db, {"nhl:1": (4, 3)}, {"nhl:1"})
    assert [w for (w,) in db.c.execute("SELECT won FROM picks ORDER BY id")] == [1, 0, 1]


def test_nhl_finals_for_idle_teams(monkeypatch):
    """Un match fini se règle même si aucune des deux équipes ne rejoue dans les jours couverts."""
    nhl = providers.Nhl(None)
    landing = {"gameState": "OFF", "homeTeam": {"score": 4}, "awayTeam": {"score": 3}, "periodDescriptor": {"periodType": "OT"}}
    monkeypatch.setattr(nhl, "get", lambda path, ttl, slim: slim(landing))
    assert nhl.finals(["nhl:2026020001", "nba:1"]) == {"nhl:2026020001": [4, 3]}
    assert nhl.overtime() == {"nhl:2026020001"}


def test_nba_ratings():
    from providers import nba_ratings
    now_ = datetime(2026, 12, 1, tzinfo=timezone.utc)
    level = {"A": 8, "B": 3, "C": 0, "D": -4, "E": -7}
    rows, day = [], 0
    for _ in range(12):
        for h in level:
            for v in level:
                if h != v:
                    day += 0.25
                    rows.append({"id": len(rows), "start": iso(now_ - timedelta(days=day)), "done": True, "home_id": h, "away_id": v,
                                 "score": [115 + level[h] / 2 - level[v] / 2 + 1, 115 + level[v] / 2 - level[h] / 2 - 1]})
    r = nba_ratings(rows, now_)
    net = {t: x["att"] - x["def"] for t, x in r["teams"].items()}
    assert sorted(net, key=net.get, reverse=True) == list("ABCDE")
    assert abs(r["mu"] - 115) < 0.5 and abs(r["home"] - 1) < 0.1 and 12 < net["A"] - net["E"] <= 15.1
    assert nba_ratings(rows[:50], now_) is None


def test_old_odds_are_kept_when_the_cap_is_reached(tmp_path, monkeypatch):
    clock = {"h": 0}
    base = datetime(2027, 1, 1, 7, tzinfo=timezone.utc)
    now = lambda: base + timedelta(hours=clock["h"])  # noqa: E731
    monkeypatch.setattr("common.utcnow", now), monkeypatch.setattr("providers.utcnow", now)
    monkeypatch.setattr("common.time.time", lambda: now().timestamp())
    db = DB(tmp_path / "o.db")
    odds = OddsApi(Http(db, None, lambda _: None), "k")
    monkeypatch.setattr(odds, "_free", lambda path, **_k: [{"commence_time": iso(now() + timedelta(days=1))}] if path else [{"key": "icehockey_nhl", "active": True}])
    url, params = f"{odds.BASE}/icehockey_nhl/odds", odds._odds_params("h2h,totals")
    db.store(Http.key(url, params), [{"vieilles": "cotes"}], 86400)
    db.spend("odds-credits", 20)
    clock["h"] = 8  # cotes dépassées, plafond atteint
    want = [("nhl", "icehockey_nhl", "h2h,totals")]
    assert odds.plan(want, 7) == (want, [])
    assert odds._paid("/icehockey_nhl/odds", 2, 6 * 3600, **odds._odds_params("h2h,totals")) == [{"vieilles": "cotes"}]
    db.c.execute("DELETE FROM cache")
    assert odds.plan(want, 7) == ([], ["icehockey_nhl"])
