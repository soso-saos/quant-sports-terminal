"""Moteur prédictif : port exact de frontend/src/engine/engine.ts.

`tests/test_parity.py` vérifie que les deux versions donnent les mêmes chiffres.
Toute modification d'un côté doit être reportée de l'autre.
"""
from __future__ import annotations

import math
from functools import lru_cache

DEFAULT_PARAMS = {"modelWeight": 0.5, "recentWeight": 0.6, "fatigue": True, "absences": True}

LG = {
    "foot": {"xg": 1.38, "home": 1.11, "away": 0.9, "rho": -0.08, "formWeight": 0.15, "spread": 1.2},
    "tennis": {"ATP": 0.64, "WTA": 0.565, "surface": {"hard": 0.005, "clay": -0.02, "grass": 0.025}},
    "nba": {"ortg": 111.7, "pace": 100, "efg": 0.536, "hca": 1.1, "sdMargin": 13.5, "sdTotal": 18, "prior": 12, "spread": 1.2},
    "nhl": {"goals": 3.05, "shots": 29, "sv": 0.897, "pp": 0.21, "pk": 0.79, "home": 1.028, "away": 0.972, "prior": 25, "tie": 1.4},
}
STATUS_WEIGHT = {"ok": 0.0, "doubt": 0.5, "out": 1.0}
OTHER = {"home": "away", "away": "home"}
SIDES = ("home", "away")


# --------------------------------------------------------------------- outils
def clamp(x, a, b):
    return min(b, max(a, x))


def mean(xs):
    return sum(xs) / len(xs)


def sd(xs):
    if len(xs) < 2:
        return 0.0
    m = mean(xs)
    return math.sqrt(sum((x - m) ** 2 for x in xs) / (len(xs) - 1))


def weighted(xs, recent=0.6):
    """5 derniers matchs = `recent` (60 %), les 10 suivants = le reste (40 %).

    Un match sans la statistique (None) garde sa place : aucun match plus ancien ne devient « récent »,
    et un groupe incomplet pèse en proportion des matchs renseignés.
    """
    g, h = xs[:5], xs[5:15]
    a, b = [x for x in g if x is not None], [x for x in h if x is not None]
    if not a and not b:
        return math.nan
    wa = recent * len(a) / len(g)
    wb = (1 - recent) * len(b) / len(h) if h else 0.0
    return ((wa * mean(a) if a else 0.0) + (wb * mean(b) if b else 0.0)) / (wa + wb)


def phi(z):
    """Même approximation que la version TypeScript (Abramowitz & Stegun 7.1.26)."""
    x = abs(z) / math.sqrt(2)
    t = 1 / (1 + 0.3275911 * x)
    erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * math.exp(-x * x)
    return 0.5 * (1 + erf) if z >= 0 else 0.5 * (1 - erf)


def poisson_pmf(lam, n):
    out = [math.exp(-lam)]
    for k in range(1, n + 1):
        out.append(out[-1] * lam / k)
    return out


def over_from_dist(dist, line):
    over = sum(p for t, p in enumerate(dist) if t > line)
    push = sum(p for t, p in enumerate(dist) if t == line)
    return over / (1 - push)


def shrink(value, avg, n, prior=5):
    """Régression vers la moyenne : peu de matchs = équipe ramenée vers la ligue."""
    return avg + (value - avg) * (n / (n + prior))


def form(side, key, recent, fallback):
    v = weighted([g.get(key) for g in side["form"]], recent)
    return fallback if math.isnan(v) else v


def known(side, *keys):
    """Nombre de matchs où ces statistiques existent : c'est lui qui règle le retour à la moyenne."""
    return min(sum(g.get(k) is not None for g in side["form"]) for k in keys)


def absence(players, on):
    att = dfn = 0.0
    if on:
        for p in players:
            w = STATUS_WEIGHT[p["status"]]
            att += w * p["impact"]["att"]
            dfn += w * p["impact"]["def"]
    return att, dfn


# ------------------------------------------------------------------- football
def project_foot(m, k):
    L, rw = LG["foot"], k["recentWeight"]

    def strength(s):
        n = known(s, "xgf", "xga")
        att = 0.8 * form(s, "xgf", rw, L["xg"]) + 0.2 * form(s, "gf", rw, L["xg"])
        dfn = 0.8 * form(s, "xga", rw, L["xg"]) + 0.2 * form(s, "ga", rw, L["xg"])
        return shrink(att, L["xg"], n) / L["xg"], shrink(dfn, L["xg"], n) / L["xg"]

    def rated(s):
        """Niveau de la saison, adversaires pris en compte, ajusté par la forme récente."""
        n = known(s, "ra")
        w = L["formWeight"]
        return tuple((s["rating"][x] ** (1 - w) * shrink(form(s, key, rw, 1), 1, n) ** w) ** L["spread"] for x, key in (("att", "ra"), ("def", "rd")))

    base = m.get("ratings")
    if base:
        # Calibré sur 8 661 matchs (2021-2026) : voir « Test sur le passé » dans l'onglet Résultats.
        mu, mul = base["mu"], {"home": base["home"], "away": 1 / base["home"]}
        st = {s: rated(m[s]) for s in SIDES}
    else:
        mu, mul = L["xg"], L
        st = {s: strength(m[s]) for s in SIDES}
    lam = {s: mu * st[s][0] * st[OTHER[s]][1] * mul[s] for s in SIDES}
    for s in SIDES:
        opp, ctx = OTHER[s], m[s]["ctx"]
        att, dfn = absence(m[s]["players"], k["absences"])
        lam[s] *= 1 - att
        lam[opp] *= 1 + dfn
        if k["fatigue"] and ctx["restDays"] <= 3:
            lam[s] *= 0.96
            lam[opp] *= 1.03
        if k["fatigue"] and ctx["travelKm"] > 1500:
            lam[s] *= 0.98

    N, rho = 10, L["rho"]
    ph, pa = poisson_pmf(lam["home"], N), poisson_pmf(lam["away"], N)
    # Correction de Dixon-Coles sur les petits scores.
    tau = {(0, 0): 1 - lam["home"] * lam["away"] * rho, (0, 1): 1 + lam["home"] * rho, (1, 0): 1 + lam["away"] * rho, (1, 1): 1 - rho}
    totals, home, draw, away = [0.0] * (2 * N + 1), 0.0, 0.0, 0.0
    for h in range(N + 1):
        for a in range(N + 1):
            p = ph[h] * pa[a] * tau.get((h, a), 1)
            totals[h + a] += p
            if h > a:
                home += p
            elif h < a:
                away += p
            else:
                draw += p
    z = home + draw + away
    dist = [x / z for x in totals]
    return {
        "probs": {"home": home / z, "draw": draw / z, "away": away / z}, "expected": dict(lam),
        "over": lambda line: over_from_dist(dist, line),
        "propScale": {s: 1 + 0.5 * (lam[s] / L["xg"] - 1) for s in SIDES},
    }


# --------------------------------------------------------------------- tennis
def hold_prob(p):
    q = 1 - p
    return p**4 * (1 + 4 * q + 10 * q * q) + 20 * p**3 * q**3 * p * p / (p * p + q * q)


def tiebreak_prob(pa, pb):
    w, l = pa * (1 - pb), (1 - pa) * pb

    @lru_cache(maxsize=None)
    def f(a, b):
        if a == 6 and b == 6:
            return w / (w + l)
        if a == 7:
            return 1.0
        if b == 7:
            return 0.0
        p = pa if ((a + b + 1) >> 1) % 2 == 0 else 1 - pb
        return p * f(a + 1, b) + (1 - p) * f(a, b + 1)

    return f(0, 0)


def _set_dist(pa, pb, a_first):
    ha, hb = hold_prob(pa), hold_prob(pb)
    tb = tiebreak_prob(pa, pb) if a_first else 1 - tiebreak_prob(pb, pa)
    win_a, win_b, level = [0.0] * 14, [0.0] * 14, {(0, 0): 1.0}
    for n in range(13):
        nxt = {}
        for (a, b), pr in level.items():
            p = tb if a == b == 6 else ha if (n % 2 == 0) == a_first else 1 - hb
            for na, nb, q in ((a + 1, b, p), (a, b + 1, 1 - p)):
                if (na >= 6 and na - nb >= 2) or na == 7:
                    win_a[na + nb] += pr * q
                elif (nb >= 6 and nb - na >= 2) or nb == 7:
                    win_b[na + nb] += pr * q
                else:
                    nxt[na, nb] = nxt.get((na, nb), 0) + pr * q
        level = nxt
    return win_a, win_b


def match_dist(pa, pb, best_of):
    (a1, b1), (a2, b2) = _set_dist(pa, pb, True), _set_dist(pa, pb, False)
    win_a = [(x + y) / 2 for x, y in zip(a1, a2)]
    win_b = [(x + y) / 2 for x, y in zip(b1, b2)]
    need, size = (best_of + 1) // 2, 13 * best_of + 1
    games, p_win = [0.0] * size, 0.0

    def walk(sa, sb, dist):
        nonlocal p_win
        if need in (sa, sb):
            for i, x in enumerate(dist):
                games[i] += x
            if sa == need:
                p_win += sum(dist)
            return
        for w, da, db in ((win_a, 1, 0), (win_b, 0, 1)):
            nd = [0.0] * size
            for i, x in enumerate(dist):
                if x:
                    for j, y in enumerate(w):
                        if y:
                            nd[i + j] += x * y
            walk(sa + da, sb + db, nd)

    walk(0, 0, [1.0] + [0.0] * (size - 1))
    return p_win, games


def project_tennis(m, k):
    T, rw = LG["tennis"], k["recentWeight"]
    base = T[m.get("tour") or "ATP"]
    surface = m.get("surface") or "hard"

    def stat(s):
        raw = weighted([g["fi"] * g["fsw"] + (1 - g["fi"]) * g["ssw"] if g.get("fi") is not None else None for g in s["form"]], rw)
        spw = base if math.isnan(raw) else raw
        bps = form(s, "bps", rw, spw - 0.02)
        return shrink(spw, base, known(s, "fi")), shrink(form(s, "rpw", rw, 1 - base), 1 - base, known(s, "rpw")), 0.05 * (bps - (spw - 0.02))

    st, p = {s: stat(m[s]) for s in SIDES}, {}
    for s in SIDES:
        me, ctx = m[s], m[s]["ctx"]
        p[s] = base + T["surface"][surface] + (st[s][0] - base) - (st[OTHER[s]][1] - (1 - base)) + st[s][2] + 0.1 * (me.get("surfaceAff") or 0)
        if k["fatigue"]:
            long = ctx.get("longMatches") or 0
            p[s] -= 0.006 * long + (0.004 if ctx["restDays"] <= 1 and long > 0 else 0) + (0.005 if ctx["travelKm"] > 5000 else 0)
        p[s] -= absence(me["players"], k["absences"])[0]
    pa, pb = clamp(p["home"], 0.4, 0.85), clamp(p["away"], 0.4, 0.85)
    win, games = match_dist(pa, pb, m.get("bestOf") or 3)
    ace = {"hard": 1, "clay": 0.75, "grass": 1.2}[surface]
    return {
        "probs": {"home": win, "draw": 0.0, "away": 1 - win}, "expected": {"home": pa * 100, "away": pb * 100},
        "over": lambda line: over_from_dist(games, line), "propScale": {"home": ace, "away": ace},
    }


# ------------------------------------------------------------------------ NBA
def project_nba(m, k):
    L, rw = LG["nba"], k["recentWeight"]
    o, d, pc, lost, adj_o, adj_d = {}, {}, {}, {}, {}, {}
    for s in SIDES:
        me, ctx, n = m[s], m[s]["ctx"], known(m[s], "ortg", "drtg")
        raw = 0.85 * form(me, "ortg", rw, L["ortg"]) + 0.15 * (L["ortg"] + (form(me, "efg", rw, L["efg"]) - L["efg"]) * 170)
        o[s], d[s] = shrink(raw, L["ortg"], n, L["prior"]), shrink(form(me, "drtg", rw, L["ortg"]), L["ortg"], n, L["prior"])
        pc[s] = form(me, "pace", rw, L["pace"])
        att, dfn = absence(me["players"], k["absences"])
        lost[s], adj_o[s], adj_d[s] = att, -att, dfn
        if not k["fatigue"]:
            continue
        if ctx["b2b"]:
            adj_o[s] -= 1.3
            adj_d[s] += 0.9
        elif ctx["games7d"] >= 4:
            adj_o[s] -= 0.6
            adj_d[s] += 0.4
        if ctx["travelKm"] > 2000:
            adj_o[s] -= 0.5
    pace = pc["home"] * pc["away"] / L["pace"]
    # Points attendus d'après la forme récente, sur terrain neutre.
    ph, pa = ((o[s] + d[OTHER[s]] - L["ortg"]) * pace / 100 for s in SIDES)
    hca = L["hca"] * pace / 100
    base = m.get("ratings")
    if base:
        # Écart : niveau sur toute la saison, adversaires pris en compte. Total : moyenne de la saison et de la forme.
        # Réglé sur 6 808 matchs (2015-2021), vérifié sur 5 140 autres (2021-2026).
        h, a = m["home"]["rating"], m["away"]["rating"]
        gap = L["spread"] * (h["att"] + a["def"] - a["att"] - h["def"])
        mid = (ph + pa + 2 * base["mu"] + h["att"] + h["def"] + a["att"] + a["def"]) / 4
        ph, pa, hca = mid + gap / 2, mid - gap / 2, base["home"]
    ph += hca + (adj_o["home"] + adj_d["away"]) * pace / 100
    pa += -hca + (adj_o["away"] + adj_d["home"]) * pace / 100
    win = phi((ph - pa) / L["sdMargin"])

    def scale(s):
        return (pace / pc[s]) * (1 + 0.5 * (d[OTHER[s]] + adj_d[OTHER[s]] - L["ortg"]) / L["ortg"]) * (1 + min(0.06, 0.012 * lost[s])) * (0.98 if k["fatigue"] and m[s]["ctx"]["b2b"] else 1)

    return {
        "probs": {"home": win, "draw": 0.0, "away": 1 - win}, "expected": {"home": ph, "away": pa},
        "over": lambda line: 1 - phi((line - ph - pa) / L["sdTotal"]), "propScale": {s: scale(s) for s in SIDES},
    }


# ------------------------------------------------------------------------ NHL
def project_nhl(m, k):
    L, rw = LG["nhl"], k["recentWeight"]

    def strength(s):
        n = known(s, "sf", "sa")
        poss = 0.6 * form(s, "cf", rw, 0.5) + 0.4 * form(s, "ff", rw, 0.5) - 0.5
        att = 0.55 * (form(s, "sf", rw, L["shots"]) / L["shots"]) + 0.45 * (form(s, "gf", rw, L["goals"]) / L["goals"])
        dfn = 0.55 * (form(s, "sa", rw, L["shots"]) / L["shots"]) + 0.45 * (form(s, "ga", rw, L["goals"]) / L["goals"])
        # Avantage domicile et retour à la moyenne calés sur 610 matchs de la saison 2026-2027 :
        # au hockey, 15 matchs de forme contiennent surtout du hasard.
        return shrink(att, 1, n, L["prior"]) * (1 + 0.6 * poss), shrink(dfn, 1, n, L["prior"]) * (1 - 0.6 * poss)

    def val(side, key, default):
        v = side.get(key)
        return default if v is None else v

    st, lam = {s: strength(m[s]) for s in SIDES}, {}
    for s in SIDES:
        opp = OTHER[s]
        sv = (m[opp].get("goalie") or {}).get("svPct", L["sv"])
        goalie = 1 + 0.5 * ((1 - sv) / (1 - L["sv"]) - 1)
        special = 0.9 * (val(m[s], "pp", L["pp"]) - L["pp"] + (L["pk"] - val(m[opp], "pk", L["pk"])))
        lam[s] = L["goals"] * st[s][0] * st[opp][1] * L[s] * goalie + special
    for s in SIDES:
        opp, ctx = OTHER[s], m[s]["ctx"]
        att, dfn = absence(m[s]["players"], k["absences"])
        lam[s] *= 1 - att
        lam[opp] *= 1 + dfn
        if k["fatigue"] and ctx["b2b"]:
            lam[s] *= 0.96
            lam[opp] *= 1.04
        if k["fatigue"] and ctx["travelKm"] > 2000:
            lam[s] *= 0.985
    lam = {s: max(0.8, lam[s]) for s in SIDES}
    N = 14
    ph, pa = poisson_pmf(lam["home"], N), poisson_pmf(lam["away"], N)
    totals, home, away, tie = [0.0] * (2 * N + 2), 0.0, 0.0, 0.0
    for h in range(N + 1):
        for a in range(N + 1):
            # Les égalités à 60 minutes sont plus fréquentes que ne le prévoit Poisson (environ 22 % des matchs).
            p = ph[h] * pa[a] * (L["tie"] if h == a else 1)
            totals[h + a + (h == a)] += p  # une égalité ajoute toujours un but en prolongation
            if h == a:
                tie += p
            elif h > a:
                home += p
            else:
                away += p
    z = home + away + tie
    win = (home + tie * clamp(0.5 + 0.05 * (lam["home"] - lam["away"]), 0.4, 0.6)) / z
    dist = [x / z for x in totals]
    # Pari à 60 minutes (avec nul) ou prolongation incluse, selon ce que cotent les bookmakers.
    if m["h2h"].get("draw"):
        probs = {"home": home / z, "draw": tie / z, "away": away / z}
    else:
        probs = {"home": win, "draw": 0.0, "away": 1 - win}
    return {
        "probs": probs, "expected": lam,
        "over": lambda line: over_from_dist(dist, line),
        "propScale": {s: 1 + 0.5 * (lam[s] / L["goals"] - 1) for s in SIDES},
    }


PROJECT = {"foot": project_foot, "tennis": project_tennis, "nba": project_nba, "nhl": project_nhl}


def project_prop(logs, line, scale, recent):
    mu = max(0.05, weighted(logs, recent) * scale)
    if mu < 10:
        return over_from_dist(poisson_pmf(mu, 40), line)
    return 1 - phi((line - mu) / max(0.22 * mu, sd(logs)))


# --------------------------------------------------------- value et confiance
def devig(inv, power=None):
    """Retire la marge du bookmaker. `inv` : 1 / cote de chaque issue.

    Trois issues : méthode « puissance », p = (1 / cote) ** k, car la marge pèse surtout sur les grosses cotes
    (football : 6,1 % de réussite réelle pour 7,6 % annoncés sous 10 %, contre 6,8 % pour 7,2 % ainsi).
    Deux issues : règle de trois, plus juste sur 11 948 matchs NBA (2015-2026), sauf au tennis (`power=True`) :
    sur 47 296 matchs ATP et WTA (2010-2019), la méthode « puissance » y est plus juste.
    """
    if not (len(inv) > 2 if power is None else power):
        return [x / sum(inv) for x in inv]
    lo, hi = 0.3, 3.0
    for _ in range(60):
        k = (lo + hi) / 2
        if sum(x**k for x in inv) > 1:
            lo = k
        else:
            hi = k
    out = [x**hi for x in inv]
    return [x / sum(out) for x in out]


def no_vig(quotes, power=None):
    """Retire la marge du bookmaker (ou reprend le consensus déjà calculé)."""
    if all(q and q.get("fair") is not None for q in quotes):
        return [q["fair"] for q in quotes]
    inv = [1 / q["odds"] if q else 0.0 for q in quotes]
    known = [x for x in inv if x > 0]
    if len(known) == 1:
        return [x / 1.06 for x in inv]
    fair = iter(devig(known, power)) if known else iter(())
    return [next(fair) if x > 0 else 0.0 for x in inv]


def _form_reliability(m):
    key = {"foot": "xgf", "tennis": "fsw", "nba": "ortg", "nhl": "sf"}[m["sport"]]
    scale = {"foot": 0.6, "tennis": 0.12, "nba": 0.08, "nhl": 0.25}[m["sport"]]

    def one(s):
        xs = [g.get(key) for g in s["form"][:15]]
        new, old = ([x for x in part if x is not None] for part in (xs[:5], xs[5:]))
        if len(new) + len(old) < 6 or not new or not old:
            return 0.3
        drift = min(1, abs(mean(new) / mean(old) - 1) / scale)
        return 0.5 * min(1, (len(new) + len(old)) / 15) + 0.5 * (1 - drift)

    return (one(m["home"]) + one(m["away"])) / 2


def goalie_cases(m, k):
    """NHL : projections du même match si la doublure garde le but d'un côté, de l'autre, ou des deux."""
    swap = [s for s in SIDES if m["sport"] == "nhl" and (g := m[s].get("goalie")) and not g.get("confirmed") and g.get("alt")]
    out = []
    for who in [swap[:1], swap[1:], swap] if len(swap) == 2 else [swap] if swap else []:
        out.append(project_nhl({**m, **{s: {**m[s], "goalie": m[s]["goalie"]["alt"]} for s in who}}, k))
    return out


def evaluate(m, k=None):
    """Retourne probabilités, projection et sélections triées par value décroissante."""
    k = {**DEFAULT_PARAMS, **(k or {})}
    pj, picks, rel_form = PROJECT[m["sport"]](m, k), [], _form_reliability(m)
    penalty = 0
    for s in SIDES:
        penalty += 3 * sum(p["status"] == "doubt" for p in m[s]["players"])
        if m["sport"] == "nhl" and not (m[s].get("goalie") or {}).get("confirmed"):
            penalty += 3
    penalty = min(12, penalty)

    cases = goalie_cases(m, k)

    def add(kind, pid, label, q, p_model, p_market, rel, pen, others=()):
        if not q:
            return
        p = k["modelWeight"] * p_model + (1 - k["modelWeight"]) * p_market
        p_low = k["modelWeight"] * min([p_model, *others]) + (1 - k["modelWeight"]) * p_market
        ev = p * q["odds"] - 1
        agree = 1 - min(1, abs(p_model - p_market) / 0.2)
        picks.append({
            "id": f"{m['id']}:{pid}", "kind": kind, "label": label, "odds": q["odds"], "book": q["book"],
            "pImplied": 1 / q["odds"], "pMarket": p_market, "pModel": p_model, "p": p, "pLow": p_low, "ev": ev,
            "confidence": clamp(100 * (0.55 * p + 0.25 * rel + 0.2 * agree) - pen, 0, 99),
            # Écart trop grand avec le marché, ou value qui disparaît (ou perd plus de la moitié) si l'autre gardien joue.
            "suspect": ev > 0.12 or abs(p_model - p_market) > 0.15 or (ev >= 0.02 and p_low * q["odds"] - 1 < max(0.02, ev / 2)),
        })

    keys = ("home", "draw", "away") if m["sport"] == "foot" or m["h2h"].get("draw") else SIDES
    for x, pm in zip(keys, no_vig([m["h2h"].get(x) for x in keys], True if m["sport"] == "tennis" else None)):
        add("1N2", x, "Match nul" if x == "draw" else m[x]["name"], m["h2h"].get(x), pj["probs"][x], pm, rel_form, penalty, [c["probs"][x] for c in cases])

    t = m.get("totals")
    if t:
        po, (mo, mu) = pj["over"](t["line"]), no_vig([t["over"], t["under"]])
        alt = [c["over"](t["line"]) for c in cases]
        add("OU", "over", f"Plus de {t['line']}", t["over"], po, mo, rel_form, penalty, alt)
        add("OU", "under", f"Moins de {t['line']}", t["under"], 1 - po, mu, rel_form, penalty, [1 - x for x in alt])

    for pr in m["props"]:
        pl = next((p for p in m[pr["side"]]["players"] if p["name"] == pr["player"]), None)
        logs = (pl or {}).get("logs", {}).get(pr["stat"])
        if not logs or pl["status"] == "out":
            continue
        po = project_prop(logs, pr["line"], pj["propScale"][pr["side"]], k["recentWeight"])
        mo, mu = no_vig([pr.get("over"), pr.get("under")])
        rel = 0.5 * min(1, len(logs) / 15) + 0.5 * (1 - min(1, sd(logs) / max(0.5, mean(logs))))
        pen = min(20, penalty + (10 if pl["status"] == "doubt" else 0))
        pid = f"{pr['side']}:{pr['player']}:{pr['stat']}"
        add("PROP", f"{pid}:over", f"{pr['player']}, plus de {pr['line']}", pr.get("over"), po, mo, rel, pen)
        add("PROP", f"{pid}:under", f"{pr['player']}, moins de {pr['line']}", pr.get("under"), 1 - po, mu, rel, pen)

    picks.sort(key=lambda p: -p["ev"])
    return {"probs": pj["probs"], "expected": pj["expected"], "picks": picks}
