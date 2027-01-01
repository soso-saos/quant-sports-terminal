"""Le moteur Python et le moteur TypeScript doivent produire les mêmes chiffres.

Régénérer la référence après une modification : cd frontend && npm run export:demo
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import engine  # noqa: E402

REF = json.loads((Path(__file__).parent / "fixtures" / "demo.json").read_text())


def test_parity():
    checked = 0
    for case in REF["cases"]:
        for match, ts in zip(REF["data"]["matches"], case["results"]):
            py = engine.evaluate(match, case["params"])
            for k in ("home", "draw", "away"):
                assert abs(py["probs"][k] - ts["probs"][k]) < 1e-9, (match["id"], k)
            ref = {p["id"]: p for p in ts["picks"]}
            assert {p["id"] for p in py["picks"]} == set(ref)
            for p in py["picks"]:
                for k in ("p", "pModel", "pMarket", "ev", "confidence"):
                    assert abs(p[k] - ref[p["id"]][k]) < 1e-7, (p["id"], k)
                assert p["suspect"] == ref[p["id"]]["suspect"]
                checked += 1
    assert checked > 1000


def test_sanity():
    # Joueurs identiques -> 50/50, et la probabilité augmente avec la qualité du service.
    assert abs(engine.match_dist(0.64, 0.64, 3)[0] - 0.5) < 1e-9
    assert abs(sum(engine.match_dist(0.66, 0.6, 5)[1]) - 1) < 1e-9
    assert engine.match_dist(0.68, 0.6, 3)[0] > engine.match_dist(0.65, 0.6, 3)[0]
    assert abs(engine.hold_prob(0.5) - 0.5) < 1e-12
    # Avec 100 % de crédit au marché, la marge rend toute value négative.
    for m in REF["data"]["matches"]:
        assert all(p["ev"] < 0 for p in engine.evaluate(m, {"modelWeight": 0})["picks"])


def test_missing_stats_keep_their_place():
    w = engine.weighted
    full = [2.0] * 5 + [1.0] * 10
    assert abs(w(full) - 1.6) < 1e-12
    # Deux matchs récents sans statistique : aucun match ancien ne passe parmi les cinq derniers.
    assert abs(w([None, None, 2.0, 2.0, 2.0] + [1.0] * 10) - (0.36 * 2 + 0.4) / 0.76) < 1e-12
    side = {"form": [{"sf": 30}, {}, {"sf": 28, "sa": 25}]}
    assert engine.known(side, "sf") == 2 and engine.known(side, "sf", "sa") == 1


def test_devig():
    fair = engine.devig([1 / 1.25, 1 / 6, 1 / 13])
    assert abs(sum(fair) - 1) < 1e-12
    total = 1 / 1.25 + 1 / 6 + 1 / 13
    assert fair[0] > 1 / 1.25 / total and fair[2] < 1 / 13 / total  # la marge pèse surtout sur la grosse cote


def test_goalie_dependent_value_is_not_a_signal():
    m = json.loads(json.dumps(next(x for x in REF["data"]["matches"] if x["sport"] == "nhl")))
    m["totals"], m["props"] = None, []
    m["home"]["goalie"] = {"name": "A", "svPct": 0.9, "confirmed": True}
    bad, good = {"name": "B", "svPct": 0.87}, {"name": "C", "svPct": 0.93}
    m["away"]["goalie"] = {**bad, "confirmed": True}
    p = next(x for x in engine.evaluate(m)["picks"] if x["id"].endswith(":home"))
    fair = {"home": p["pMarket"], "away": 1 - p["pMarket"]}
    m["h2h"] = {k: {"odds": (1.05 if k == "home" else 0.9) / (p["p"] if k == "home" else 1 - p["p"]), "book": "x", "fair": v} for k, v in fair.items()}
    pick = lambda: next(x for x in engine.evaluate(m)["picks"] if x["id"].endswith(":home"))  # noqa: E731
    sure = pick()
    m["away"]["goalie"] = {**bad, "confirmed": False, "alt": good}
    unsure = pick()
    assert abs(sure["ev"] - unsure["ev"]) < 1e-12 and unsure["pLow"] < unsure["p"]
    if abs(sure["pModel"] - sure["pMarket"]) <= 0.15:
        assert not sure["suspect"] and unsure["suspect"]


def test_tennis_margin_uses_power():
    two = [1 / 1.1, 1 / 7]
    assert engine.devig(two)[0] < engine.devig(two, True)[0] < 1  # le gros favori est sous-estimé par la règle de trois
    fair = engine.no_vig([{"odds": 1.1}, {"odds": 7}], True)
    assert abs(sum(fair) - 1) < 1e-12 and fair == engine.devig(two, True)
