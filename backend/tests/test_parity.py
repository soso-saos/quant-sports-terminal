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
