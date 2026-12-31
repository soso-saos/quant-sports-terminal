#!/usr/bin/env python3
"""QUANT-SPORTS TERMINAL : collecte quotidienne.

    python run_daily.py              collecte, calcule et écrit matches.json
    python run_daily.py --only nhl   un seul sport
    python run_daily.py --evaluate   bilan des pronostics passés : le modèle bat-il le marché ?

Seule la clé The Odds API est obligatoire. Lancé chaque matin par .github/workflows/update-and-deploy.yml.
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import sys
from datetime import timedelta
from pathlib import Path

import engine
from common import DB, ROOT, Http, ProviderError, iso, load_env, log, parse_dt, person_match, utcnow
from providers import ApiSports, EspnFootball, EspnNba, Football, Nba, Nhl, OddsApi, Tennis, TmlTennis, consensus, read_markets

SPORTS = ("foot", "tennis", "nba", "nhl")

# Compétitions par ordre de priorité. Coût = nombre de marchés x nombre de régions.
# Tout activé en même temps, le total ferait 16 crédits : la dernière de la liste saute ce jour-là.
PRIORITY = [
    ("foot", "soccer_france_ligue_one", "h2h,totals"),   # 2 crédits
    ("foot", "soccer_epl", "h2h,totals"),                # 2
    ("nba", "basketball_nba", "h2h,totals"),             # 2
    ("nhl", "icehockey_nhl", "h2h,totals"),              # 2
    ("foot", "soccer_spain_la_liga", "h2h,totals"),      # 2
    ("foot", "soccer_italy_serie_a", "h2h,totals"),      # 2
    ("tennis", "tennis_atp*", "h2h"),                    # 1 par tournoi ATP en cours
    ("tennis", "tennis_wta*", "h2h"),                    # 1 par tournoi WTA en cours
    ("foot", "soccer_germany_bundesliga", "h2h,totals"), # 2
]


def env(name, default=""):
    return os.environ.get(name, "").strip() or default  # un secret GitHub non défini arrive sous forme de chaîne vide


def odds_key():
    return env("THE_ODDS_API_KEY") or env("ODDS_API_KEY")


def read_overrides():
    """Corrections manuelles : gardiens confirmés, blessures de dernière minute, noms d'équipes."""
    path = ROOT / "overrides.json"
    data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    return {"goalies": data.get("goalies", {}), "injuries": data.get("injuries", []), "aliases": data.get("aliases", {})}


def attach_odds(match, event, db):
    """Ajoute 1N2 et total, avec l'historique des relevés quotidiens."""
    h2h, totals = read_markets(event)
    keys = ("home", "draw", "away") if match["sport"] == "foot" or h2h.get("draw") else ("home", "away")
    if not all(h2h.get(k) for k in keys):
        return False
    match["h2h"] = {}
    for k, q in zip(keys, consensus([h2h[k] for k in keys])):
        q["history"] = db.snapshot(f"{match['id']}:{k}", q["odds"])
        match["h2h"][k] = q
    if totals:
        if match["sport"] == "nhl":
            match["warnings"].append("Total de buts : vérifiez si votre bookmaker compte la prolongation. L'algo la compte.")
        line, sides = totals
        over, under = consensus([sides["Over"], sides["Under"]])
        over["history"] = db.snapshot(f"{match['id']}:over:{line}", over["odds"])
        under["history"] = db.snapshot(f"{match['id']}:under:{line}", under["odds"])
        match["totals"] = {"line": line, "over": over, "under": under}
    return True


def attach_props(match, rows, db):
    for r in rows:
        for side in ("home", "away"):
            pl = next((p for p in match[side]["players"] if person_match(p["name"], r["player"])), None)
            if not pl or not pl["logs"].get(r["stat"]):
                continue
            prop = {"side": side, "player": pl["name"], "stat": r["stat"], "line": r["line"]}
            for key, q in zip(("over", "under"), consensus([r["over"], r["under"]])):
                if q:
                    q["history"] = db.snapshot(f"{match['id']}:{pl['name']}:{r['stat']}:{key}:{r['line']}", q["odds"])
                    prop[key] = q
            match["props"].append(prop)
            break


def record(match, picks, db):
    """Archive le premier pronostic de chaque sélection : c'est lui qui sera jugé."""
    for p in picks:
        if p["kind"] == "PROP":
            continue
        side = p["id"].rsplit(":", 1)[1]
        # 60 = pari NHL à 60 minutes, réglé comme un nul si le match va en prolongation.
        line = match["totals"]["line"] if p["kind"] == "OU" else 60 if match["sport"] == "nhl" and match["h2h"].get("draw") else None
        signal = int(p["ev"] >= 0.02 and p["confidence"] >= 45 and not p["suspect"])
        qid = f"{match['id']}:{side}" + (f":{line}" if line is not None else "")
        db.c.execute("INSERT OR IGNORE INTO picks VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)",
                     (qid, match["ref"], match["sport"], match["start"], p["kind"], side, line, p["label"], p["odds"], p["p"], p["pModel"], p["pMarket"], p["ev"], p["confidence"], signal, qid))


def settle(db, finals, overtime=()):
    """Attribue gagné / perdu aux pronostics dont le match est terminé."""
    for pid, ref, sport, kind, side, line in db.c.execute("SELECT id, ref, sport, kind, side, line FROM picks WHERE won IS NULL").fetchall():
        if ref not in finals or None in finals[ref]:
            continue
        h, a = finals[ref]
        if kind == "1N2" and line == 60 and ref in overtime:
            h = a  # fini en prolongation : match nul pour un pari à 60 minutes
        if kind == "1N2":
            won = {"home": h > a, "draw": h == a, "away": h < a}[side]
        elif sport == "tennis" or h + a == line:  # total de jeux inconnu, ou mise remboursée
            continue
        else:
            won = (h + a > line) == (side == "over")
        db.c.execute("UPDATE picks SET won=? WHERE id=?", (int(won), pid))


def evaluate(db):
    rows = db.c.execute("SELECT sport, won, odds, p, p_model, p_market, signal, qid, start FROM picks WHERE won IS NOT NULL").fetchall()
    if not rows:
        print("Aucun pronostic terminé pour l'instant. Relancez cette commande dans quelques jours.")
        return
    brier = lambda rs, i: sum((r[i] - r[1]) ** 2 for r in rs) / len(rs)  # noqa: E731
    print(f"{'Sport':8} {'n':>5} {'Modèle':>8} {'Marché':>8} {'Algo':>8}   (score de Brier : plus bas = meilleur)")
    for s in (*SPORTS, "total"):
        rs = [r for r in rows if s in (r[0], "total")]
        if rs:
            print(f"{s:8} {len(rs):5} {brier(rs, 4):8.4f} {brier(rs, 5):8.4f} {brier(rs, 3):8.4f}")
    print("\nCalibration (probabilité annoncée -> fréquence observée)")
    for lo in range(0, 100, 10):
        rs = [r for r in rows if lo <= r[3] * 100 < lo + 10]
        if len(rs) >= 10:
            print(f"  {lo:2}-{lo + 10:<3} % : {100 * sum(r[1] for r in rs) / len(rs):5.1f} %  (n={len(rs)})")
    sig = [r for r in rows if r[6]]
    if sig:
        gain = sum(r[2] - 1 if r[1] else -1 for r in sig)
        clv = []
        for r in sig:
            last = db.c.execute("SELECT odds FROM odds WHERE qid=? AND at<=? ORDER BY day DESC LIMIT 1", (r[7], r[8])).fetchone()
            if last:
                clv.append(r[2] / last[0] - 1)
        print(f"\nSignaux : {len(sig)} · réussite {100 * sum(r[1] for r in sig) / len(sig):.1f} % · rendement à mise fixe {100 * gain / len(sig):+.1f} %")
        if clv:
            print(f"Écart avec la dernière cote relevée avant match : {100 * sum(clv) / len(clv):+.2f} % (positif = vous prenez de meilleures cotes que la clôture)")
    if len(sig) < 500:
        print("\nMoins de 500 signaux : le rendement affiché relève surtout du hasard.")
    if brier(rows, 4) > brier(rows, 5):
        print("Le marché prédit mieux que le modèle : baissez « Crédit donné au modèle » et ne misez pas sur ces signaux.")


def choose_source(sport, paid, free, key, errors):
    """Source payante si la clé donne accès à la saison en cours, sinon source gratuite."""
    if paid:
        try:
            paid.schedule(key)
            log.info("%s : source %s", sport, type(paid).__name__)
            return paid
        except (ProviderError, KeyError, TypeError, IndexError) as e:
            errors.append(f"{sport} : {e}. Relais par la source gratuite.")
    log.info("%s : source %s", sport, type(free).__name__)
    return free


def collect(db, http, only, days):
    """Retourne (matchs, erreurs, résultats finaux, client de cotes). Un sport en panne n'empêche pas les autres."""
    ov, errors = read_overrides(), []
    odds = OddsApi(http, odds_key(), env("ODDS_REGIONS", "fr"), int(env("ODDS_DAILY_CREDITS", "15")), int(env("ODDS_MONTHLY_CREDITS", "480")), int(env("ODDS_CREDIT_RESERVE", "10")))
    plan, skipped = odds.plan([x for x in PRIORITY if x[0] in only], days)
    log.info("Compétitions du jour : %s", ", ".join(k for _, k, _ in plan) or "aucune")
    if skipped:
        errors.append(f"Hors plafond de crédits aujourd'hui : {', '.join(skipped)}")

    api = ApiSports(http, env("API_SPORTS_KEY")) if env("API_SPORTS_KEY") else None
    build = {
        "foot": lambda k: choose_source("foot", api and Football(api, env("FOOT_ALL_COMPETITIONS", "0") == "1"), EspnFootball(http), k, errors),
        "nba": lambda k: choose_source("nba", api and Nba(api), EspnNba(http), k, errors),
        "nhl": lambda k: Nhl(http, ov["goalies"]),
        "tennis": lambda k: choose_source("tennis", env("API_TENNIS_KEY") and Tennis(http, env("API_TENNIS_KEY")), TmlTennis(http), k, errors),
    }
    pending = [r for (r,) in db.c.execute("SELECT DISTINCT ref FROM picks WHERE won IS NULL AND start < ?", (iso(utcnow()),))]
    matches, finals, overtime, providers = [], {}, set(), {}
    for sport, key, markets in plan:
        missed = 0
        try:
            provider = providers.get(sport) or providers.setdefault(sport, build[sport](key))
            events = odds.events(key, days, markets)
            if hasattr(provider, "prefetch"):
                provider.prefetch(key, events, ov["aliases"])
            for ev in events:
                try:
                    match = assemble(sport, key, ev, provider, ov, db)
                    if match:
                        matches.append(match)
                    else:
                        missed += 1
                except (KeyError, IndexError, TypeError, ValueError, ZeroDivisionError) as e:
                    # Format inattendu sur un match : on le saute, on garde les autres.
                    errors.append(f"{sport} : {ev['home_team']} - {ev['away_team']} ignoré ({type(e).__name__}: {e})")
                    log.debug("détail", exc_info=True)
        except ProviderError as e:
            errors.append(str(e))
        except (KeyError, IndexError, TypeError, ValueError) as e:
            errors.append(f"{sport} : format inattendu de la source ({type(e).__name__}: {e})")
            log.debug("détail", exc_info=True)
        log.info("%s : %d matchs retenus, %d sans statistiques correspondantes", key, sum(m["_key"] == key for m in matches), missed)
    for sport, provider in providers.items():
        try:
            finals.update(provider.finals(pending))
            if hasattr(provider, "overtime"):
                overtime |= provider.overtime()
        except (ProviderError, KeyError, ValueError) as e:
            errors.append(f"{sport} : résultats passés non récupérés ({e})")

    # Cotes joueurs : payantes à l'unité, désactivées par défaut, et soumises au même plafond.
    limit, soon = int(env("PROPS_MAX_EVENTS", "0")), utcnow() + timedelta(hours=36)
    near = sorted((m for m in matches if m["sport"] in OddsApi.PROP_STATS and parse_dt(m["start"]) < soon), key=lambda m: m["start"])[:limit]
    for m in near:
        try:
            attach_props(m, odds.props(m["sport"], m["_key"], m["id"].split("-", 1)[1]), db)
        except ProviderError as e:
            errors.append(str(e))
            break
    for m in matches:
        m.pop("_key", None)
    return sorted(matches, key=lambda m: m["start"]), errors, (finals, overtime), odds


def assemble(sport, key, ev, provider, ov, db):
    """Réunit statistiques, corrections manuelles et cotes d'un match. None si les données manquent."""
    extra = {"overrides": ov["injuries"]} if sport == "tennis" else {}
    built = provider.build(ev, key, ov["aliases"], **extra)
    if not built:
        log.info("Sans correspondance : %s - %s (ajoutez un alias dans overrides.json)", ev["home_team"], ev["away_team"])
        return None
    match = {"id": f"{sport}-{ev['id']}", "sport": sport, "props": [], **built}
    for o in ov["injuries"]:
        for side in ("home", "away"):
            for p in match[side]["players"]:
                if o.get("sport") == sport and person_match(p["name"], o["player"]):
                    p["status"], p["note"] = o["status"], o.get("note", "Correction manuelle")
    if min(len(match["home"]["form"]), len(match["away"]["form"])) < 3:
        return None  # trop peu d'historique pour une projection sérieuse
    if not attach_odds(match, ev, db):
        return None
    match["_key"] = key
    return match


def report(matches, ranked, errors, odds, db):
    """Résumé lisible dans l'onglet Actions de GitHub."""
    path = env("GITHUB_STEP_SUMMARY")
    if not path:
        return
    day, month = db.spent("odds-credits"), db.spent("odds-credits", month=True)
    lines = ["## QUANT-SPORTS TERMINAL", "", "| Sport | Matchs |", "|---|---|"]
    lines += [f"| {s} | {sum(m['sport'] == s for m in matches)} |" for s in SPORTS]
    lines += ["", f"- Signaux : {len(ranked)}", f"- The Odds API : {day:.0f} crédits aujourd'hui (plafond {odds.daily}), {month:.0f} ce mois-ci, solde annoncé {odds.remaining if odds.remaining is not None else 'inconnu'}",
              f"- API-Sports : {db.spent('apisports'):.0f} requêtes aujourd'hui"]
    if errors:
        lines += ["", "### À noter", *[f"- {e}" for e in dict.fromkeys(errors)]]
    with open(path, "a", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def main(argv=None, session=None, sleep=None):
    ap = argparse.ArgumentParser(description="Collecte quotidienne de QUANT-SPORTS TERMINAL")
    ap.add_argument("--only", nargs="+", choices=SPORTS, default=list(SPORTS))
    ap.add_argument("--days", type=int, default=7)
    ap.add_argument("--out", type=Path)
    ap.add_argument("--db", type=Path, default=ROOT / "quant.sqlite3")
    ap.add_argument("--evaluate", action="store_true")
    ap.add_argument("-v", "--verbose", action="store_true")
    a = ap.parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if a.verbose else logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("urllib3").setLevel(logging.WARNING)  # ses messages de debug contiennent les clés
    load_env()
    db = DB(a.db)
    if a.evaluate:
        evaluate(db)
        return 0
    if not odds_key():
        log.error("THE_ODDS_API_KEY manquante : secret du dépôt GitHub, ou fichier backend/.env en local.")
        return 2

    http = Http(db, session, **({"sleep": sleep} if sleep else {}))
    # Football et NBA partagent ce plafond. Offre gratuite : 100 requêtes par jour, 10 par minute.
    http.budget = {"apisports": int(env("API_SPORTS_DAILY", "95"))}
    http.pause = {"apisports": float(env("API_SPORTS_PAUSE", "6.5"))}

    try:
        matches, errors, results, odds = collect(db, http, a.only, a.days)
    except ProviderError as e:  # clé refusée ou The Odds API injoignable : rien à calculer
        log.error("%s", e)
        return 1
    settle(db, *results)
    ranked = []
    for m in matches:
        picks = engine.evaluate(m)["picks"]
        record(m, picks, db)
        ranked += [(p, m) for p in picks if p["ev"] >= 0.02 and p["confidence"] >= 45 and not p["suspect"]]
    db.c.commit()
    db.cleanup()
    for e in dict.fromkeys(errors):
        log.warning(e)
    log.info("The Odds API : %.0f crédits aujourd'hui, %.0f ce mois-ci", db.spent("odds-credits"), db.spent("odds-credits", month=True))
    report(matches, ranked, errors, odds, db)
    if not matches:
        log.error("Aucun match collecté : matches.json n'est pas modifié.")
        return 1

    out = a.out or Path(env("OUTPUT_FILE") or ROOT.parent / "frontend" / "public" / "data" / "matches.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".tmp")  # écriture atomique : l'interface ne lit jamais un fichier à moitié écrit
    tmp.write_text(json.dumps({"source": "live", "generatedAt": iso(utcnow()), "matches": matches}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(out)
    log.info("%d matchs écrits dans %s, %d signaux", len(matches), out, len(ranked))
    for p, m in sorted(ranked, key=lambda x: -x[0]["ev"])[:10]:
        log.info("  EV %+5.1f %%  conf. %2.0f  cote %5.2f  %s (%s - %s)", 100 * p["ev"], p["confidence"], p["odds"], p["label"], m["home"]["name"], m["away"]["name"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
