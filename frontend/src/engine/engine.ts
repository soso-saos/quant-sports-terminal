import type { Analysis, Factor, Game, Kind, Match, Params, Pick, Player, Quote, Side, SideKey } from './types.ts'
import { clamp, mean, phi, poissonPmf, sd, weighted } from './math.ts'
import { matchDist } from './tennis.ts'

export const DEFAULT_PARAMS: Params = { modelWeight: 0.5, recentWeight: 0.6, fatigue: true, absences: true }

/** Moyennes de référence des ligues. À recalibrer chaque saison avec `run_daily.py --evaluate`. */
export const LG = {
  foot: { xg: 1.38, home: 1.11, away: 0.9, rho: -0.08, formWeight: 0.15, spread: 1.2 },
  tennis: { ATP: 0.64, WTA: 0.565, surface: { hard: 0.005, clay: -0.02, grass: 0.025 } },
  nba: { ortg: 111.7, pace: 100, efg: 0.536, hca: 1.1, sdMargin: 13.5, sdTotal: 18, prior: 12, spread: 1.2 },
  nhl: { goals: 3.05, shots: 29, sv: 0.897, pp: 0.21, pk: 0.79, home: 1.028, away: 0.972, prior: 25, tie: 1.4 },
}

const STATUS_WEIGHT = { ok: 0, doubt: 0.5, out: 1 }
const OTHER: Record<SideKey, SideKey> = { home: 'away', away: 'home' }

/** Forme pondérée d'une métrique. Les matchs où elle manque gardent leur place dans le temps. */
export function form(side: Side, key: keyof Game, recent: number, fallback: number): number {
  const v = weighted(side.form.map((g) => g[key]), recent)
  return Number.isNaN(v) ? fallback : v
}

/** Nombre de matchs où ces statistiques existent : c'est lui qui règle le retour à la moyenne. */
const known = (side: Side, ...keys: (keyof Game)[]) => Math.min(...keys.map((k) => side.form.filter((g) => typeof g[k] === 'number').length))

/** Régression vers la moyenne : moins il y a de matchs, plus on ramène l'équipe vers la ligue. */
const shrink = (value: number, avg: number, n: number, prior = 5) => avg + (value - avg) * (n / (n + prior))

function absence(players: Player[], on: boolean) {
  let att = 0
  let def = 0
  if (on) for (const p of players) {
    att += STATUS_WEIGHT[p.status] * p.impact.att
    def += STATUS_WEIGHT[p.status] * p.impact.def
  }
  return { att, def }
}

export interface Projection {
  probs: { home: number; draw: number; away: number }
  expected: { home: number; away: number; unit: string }
  /** P(total > ligne), les remboursements sur ligne entière étant exclus */
  over: (line: number) => number
  /** Multiplicateur appliqué à la moyenne des joueurs de chaque camp */
  propScale: Record<SideKey, number>
  factors: Factor[]
}

const pct = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1).replace('.', ',')} %`
const pts = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1).replace('.', ',')} pts/100`

function overFromDist(dist: number[], line: number): number {
  let over = 0
  let push = 0
  dist.forEach((p, t) => { if (t > line) over += p; else if (t === line) push += p })
  return over / (1 - push)
}

/* ------------------------------------------------------------------ FOOTBALL */
function projectFoot(m: Match, k: Params): Projection {
  const L = LG.foot
  const factors: Factor[] = []
  const strength = (s: Side) => {
    const n = known(s, 'xgf', 'xga')
    const att = 0.8 * form(s, 'xgf', k.recentWeight, L.xg) + 0.2 * form(s, 'gf', k.recentWeight, L.xg)
    const def = 0.8 * form(s, 'xga', k.recentWeight, L.xg) + 0.2 * form(s, 'ga', k.recentWeight, L.xg)
    return { att: shrink(att, L.xg, n) / L.xg, def: shrink(def, L.xg, n) / L.xg }
  }
  /** Niveau de la saison, adversaires pris en compte, ajusté par la forme récente. */
  const rated = (s: Side) => {
    const n = known(s, 'ra')
    const mix = (level: number, key: 'ra' | 'rd') => (level ** (1 - L.formWeight) * shrink(form(s, key, k.recentWeight, 1), 1, n) ** L.formWeight) ** L.spread
    return { att: mix(s.rating!.att, 'ra'), def: mix(s.rating!.def, 'rd') }
  }
  // Calibré sur 8 661 matchs (2021-2026) : voir « Test sur le passé » dans l'onglet Résultats.
  const base = m.ratings
  const s = base ? { home: rated(m.home), away: rated(m.away) } : { home: strength(m.home), away: strength(m.away) }
  const mu = base ? base.mu : L.xg
  const mul = base ? { home: base.home, away: 1 / base.home } : { home: L.home, away: L.away }
  const lam = { home: 0, away: 0 }
  for (const side of ['home', 'away'] as SideKey[]) lam[side] = mu * s[side].att * s[OTHER[side]].def * mul[side]

  for (const side of ['home', 'away'] as SideKey[]) {
    const opp = OTHER[side]
    const abs = absence(m[side].players, k.absences)
    if (abs.att > 0) { lam[side] *= 1 - abs.att; factors.push({ side, label: 'Absences offensives', effect: `${pct(-abs.att)} xG`, good: false }) }
    if (abs.def > 0) { lam[opp] *= 1 + abs.def; factors.push({ side, label: 'Absences défensives', effect: `${pct(abs.def)} xG concédés`, good: false }) }
    if (k.fatigue && m[side].ctx.restDays <= 3) {
      lam[side] *= 0.96; lam[opp] *= 1.03
      factors.push({ side, label: `Repos court (${m[side].ctx.restDays} j)`, effect: '−4,0 % xG', good: false })
    }
    if (k.fatigue && m[side].ctx.travelKm > 1500) {
      lam[side] *= 0.98
      factors.push({ side, label: `Déplacement ${Math.round(m[side].ctx.travelKm)} km`, effect: '−2,0 % xG', good: false })
    }
  }

  const N = 10
  const ph = poissonPmf(lam.home, N)
  const pa = poissonPmf(lam.away, N)
  // Correction de Dixon-Coles : la loi de Poisson sous-estime les 0-0 et 1-1.
  const tau = (h: number, a: number) =>
    h === 0 && a === 0 ? 1 - lam.home * lam.away * L.rho
      : h === 0 && a === 1 ? 1 + lam.home * L.rho
        : h === 1 && a === 0 ? 1 + lam.away * L.rho
          : h === 1 && a === 1 ? 1 - L.rho : 1
  const totals = Array(2 * N + 1).fill(0)
  let home = 0, draw = 0, away = 0
  for (let h = 0; h <= N; h++) for (let a = 0; a <= N; a++) {
    const p = ph[h] * pa[a] * tau(h, a)
    totals[h + a] += p
    if (h > a) home += p; else if (h < a) away += p; else draw += p
  }
  const z = home + draw + away
  const dist = totals.map((x: number) => x / z)
  return {
    probs: { home: home / z, draw: draw / z, away: away / z },
    expected: { ...lam, unit: 'xG' },
    over: (line) => overFromDist(dist, line),
    propScale: { home: 1 + 0.5 * (lam.home / L.xg - 1), away: 1 + 0.5 * (lam.away / L.xg - 1) },
    factors,
  }
}

/* -------------------------------------------------------------------- TENNIS */
function projectTennis(m: Match, k: Params): Projection {
  const base = LG.tennis[m.tour ?? 'ATP']
  const surf = LG.tennis.surface[m.surface ?? 'hard']
  const factors: Factor[] = []
  const stat = (s: Side) => {
    const serve = s.form.map((g) => (typeof g.fi === 'number' ? g.fi * g.fsw! + (1 - g.fi) * g.ssw! : undefined))
    const raw = weighted(serve, k.recentWeight)
    const spw = Number.isNaN(raw) ? base : raw
    const rpw = form(s, 'rpw', k.recentWeight, 1 - base)
    const bps = form(s, 'bps', k.recentWeight, spw - 0.02)
    return { spw: shrink(spw, base, known(s, 'fi')), rpw: shrink(rpw, 1 - base, known(s, 'rpw')), clutch: 0.05 * (bps - (spw - 0.02)) }
  }
  const st = { home: stat(m.home), away: stat(m.away) }
  const p = { home: 0, away: 0 }
  for (const side of ['home', 'away'] as SideKey[]) {
    const me = m[side]
    const aff = 0.1 * (me.surfaceAff ?? 0)
    p[side] = base + surf + (st[side].spw - base) - (st[OTHER[side]].rpw - (1 - base)) + st[side].clutch + aff
    if (Math.abs(aff) >= 0.003) factors.push({ side, label: 'Affinité surface', effect: `${pct(aff)} pts au service`, good: aff > 0 })
    if (k.fatigue) {
      const long = me.ctx.longMatches ?? 0
      let f = 0.006 * long
      if (me.ctx.restDays <= 1 && long > 0) f += 0.004
      if (me.ctx.travelKm > 5000) f += 0.005
      if (f > 0) { p[side] -= f; factors.push({ side, label: `Fatigue (${long} match${long > 1 ? 's' : ''} au set décisif sur 7 j)`, effect: `${pct(-f)} pts au service`, good: false }) }
    }
    const abs = absence(me.players, k.absences)
    if (abs.att > 0) { p[side] -= abs.att; factors.push({ side, label: 'Gêne physique', effect: `${pct(-abs.att)} pts au service`, good: false }) }
  }
  const pa = clamp(p.home, 0.4, 0.85)
  const pb = clamp(p.away, 0.4, 0.85)
  const { pWin, games } = matchDist(pa, pb, m.bestOf ?? 3)
  const ace = { hard: 1, clay: 0.75, grass: 1.2 }[m.surface ?? 'hard']
  return {
    probs: { home: pWin, draw: 0, away: 1 - pWin },
    expected: { home: pa * 100, away: pb * 100, unit: '% pts gagnés au service' },
    over: (line) => overFromDist(games, line),
    propScale: { home: ace, away: ace },
    factors,
  }
}

/* ----------------------------------------------------------------------- NBA */
function projectNba(m: Match, k: Params): Projection {
  const L = LG.nba
  const factors: Factor[] = []
  const rate = (s: Side) => {
    const n = known(s, 'ortg', 'drtg')
    const o = 0.85 * form(s, 'ortg', k.recentWeight, L.ortg) + 0.15 * (L.ortg + (form(s, 'efg', k.recentWeight, L.efg) - L.efg) * 170)
    return {
      o: shrink(o, L.ortg, n, L.prior), d: shrink(form(s, 'drtg', k.recentWeight, L.ortg), L.ortg, n, L.prior),
      pace: form(s, 'pace', k.recentWeight, L.pace),
    }
  }
  const r = { home: rate(m.home), away: rate(m.away) }
  const lost = { home: 0, away: 0 }
  const adjO = { home: 0, away: 0 }
  const adjD = { home: 0, away: 0 }
  for (const side of ['home', 'away'] as SideKey[]) {
    const c = m[side].ctx
    const abs = absence(m[side].players, k.absences)
    lost[side] = abs.att
    adjO[side] = -abs.att; adjD[side] = abs.def
    if (abs.att + abs.def > 0) factors.push({ side, label: 'Joueurs absents / incertains', effect: pts(-(abs.att + abs.def)), good: false })
    if (!k.fatigue) continue
    if (c.b2b) { adjO[side] -= 1.3; adjD[side] += 0.9; factors.push({ side, label: 'Back-to-back', effect: pts(-2.2), good: false }) }
    else if (c.games7d >= 4) { adjO[side] -= 0.6; adjD[side] += 0.4; factors.push({ side, label: `${c.games7d} matchs en 7 jours`, effect: pts(-1), good: false }) }
    if (c.travelKm > 2000) { adjO[side] -= 0.5; factors.push({ side, label: `Déplacement ${Math.round(c.travelKm)} km`, effect: pts(-0.5), good: false }) }
  }
  const pace = (r.home.pace * r.away.pace) / L.pace
  // Points attendus d'après la forme récente, sur terrain neutre.
  let ph = ((r.home.o + r.away.d - L.ortg) * pace) / 100
  let pa = ((r.away.o + r.home.d - L.ortg) * pace) / 100
  let hca = (L.hca * pace) / 100
  const base = m.ratings
  if (base) {
    // Écart : niveau sur toute la saison, adversaires pris en compte. Total : moyenne de la saison et de la forme.
    // Réglé sur 6 808 matchs (2015-2021), vérifié sur 5 140 autres (2021-2026).
    const h = m.home.rating!, a = m.away.rating!
    const gap = L.spread * (h.att + a.def - a.att - h.def)
    const mid = (ph + pa + 2 * base.mu + h.att + h.def + a.att + a.def) / 4
    ph = mid + gap / 2; pa = mid - gap / 2; hca = base.home
    for (const side of ['home', 'away'] as SideKey[]) {
      const net = m[side].rating!.att - m[side].rating!.def
      if (Math.abs(net) >= 1) factors.unshift({ side, label: 'Niveau sur la saison', effect: `${net >= 0 ? '+' : '−'}${Math.abs(net).toFixed(1).replace('.', ',')} pts/match`, good: net > 0 })
    }
  }
  ph += hca + ((adjO.home + adjD.away) * pace) / 100
  pa += -hca + ((adjO.away + adjD.home) * pace) / 100
  const win = phi((ph - pa) / L.sdMargin)
  const scale = (side: SideKey) =>
    (pace / r[side].pace) * (1 + (0.5 * (r[OTHER[side]].d + adjD[OTHER[side]] - L.ortg)) / L.ortg) * (1 + Math.min(0.06, 0.012 * lost[side])) * (k.fatigue && m[side].ctx.b2b ? 0.98 : 1)
  return {
    probs: { home: win, draw: 0, away: 1 - win },
    expected: { home: ph, away: pa, unit: 'pts' },
    over: (line) => 1 - phi((line - ph - pa) / L.sdTotal),
    propScale: { home: scale('home'), away: scale('away') },
    factors,
  }
}

/* ----------------------------------------------------------------------- NHL */
function projectNhl(m: Match, k: Params): Projection {
  const L = LG.nhl
  const factors: Factor[] = []
  const strength = (s: Side) => {
    const n = known(s, 'sf', 'sa')
    const poss = 0.6 * form(s, 'cf', k.recentWeight, 0.5) + 0.4 * form(s, 'ff', k.recentWeight, 0.5) - 0.5
    const att = 0.55 * (form(s, 'sf', k.recentWeight, L.shots) / L.shots) + 0.45 * (form(s, 'gf', k.recentWeight, L.goals) / L.goals)
    const def = 0.55 * (form(s, 'sa', k.recentWeight, L.shots) / L.shots) + 0.45 * (form(s, 'ga', k.recentWeight, L.goals) / L.goals)
    // Avantage domicile et retour à la moyenne calés sur 610 matchs de la saison 2026-2027 :
    // au hockey, 15 matchs de forme contiennent surtout du hasard.
    return { att: shrink(att, 1, n, L.prior) * (1 + 0.6 * poss), def: shrink(def, 1, n, L.prior) * (1 - 0.6 * poss) }
  }
  const s = { home: strength(m.home), away: strength(m.away) }
  const mul = { home: L.home, away: L.away }
  const lam = { home: 0, away: 0 }
  for (const side of ['home', 'away'] as SideKey[]) {
    const opp = OTHER[side]
    const sv = m[opp].goalie?.svPct ?? L.sv
    const goalie = 1 + 0.5 * ((1 - sv) / (1 - L.sv) - 1)
    const special = 0.9 * ((m[side].pp ?? L.pp) - L.pp + (L.pk - (m[opp].pk ?? L.pk)))
    lam[side] = L.goals * s[side].att * s[opp].def * mul[side] * goalie + special
    if (Math.abs(goalie - 1) >= 0.02) factors.push({ side: opp, label: `Gardien ${m[opp].goalie!.name}${m[opp].goalie!.confirmed ? '' : ' (non confirmé)'}`, effect: `${pct(goalie - 1)} buts concédés`, good: goalie < 1 })
  }
  for (const side of ['home', 'away'] as SideKey[]) {
    const opp = OTHER[side]
    const abs = absence(m[side].players, k.absences)
    if (abs.att + abs.def > 0) {
      lam[side] *= 1 - abs.att; lam[opp] *= 1 + abs.def
      factors.push({ side, label: 'Absences', effect: `${pct(-abs.att)} buts`, good: false })
    }
    if (k.fatigue && m[side].ctx.b2b) { lam[side] *= 0.96; lam[opp] *= 1.04; factors.push({ side, label: 'Back-to-back', effect: '−4,0 % buts', good: false }) }
    if (k.fatigue && m[side].ctx.travelKm > 2000) { lam[side] *= 0.985; factors.push({ side, label: `Déplacement ${Math.round(m[side].ctx.travelKm)} km`, effect: '−1,5 % buts', good: false }) }
  }
  lam.home = Math.max(0.8, lam.home); lam.away = Math.max(0.8, lam.away)
  const N = 14
  const ph = poissonPmf(lam.home, N)
  const pa = poissonPmf(lam.away, N)
  const totals = Array(2 * N + 2).fill(0)
  let home = 0, away = 0, tie = 0
  for (let h = 0; h <= N; h++) for (let a = 0; a <= N; a++) {
    // Les égalités à 60 minutes sont plus fréquentes que ne le prévoit Poisson (environ 22 % des matchs).
    const p = ph[h] * pa[a] * (h === a ? L.tie : 1)
    if (h === a) { tie += p; totals[h + a + 1] += p } else { totals[h + a] += p; if (h > a) home += p; else away += p }
  }
  const z = home + away + tie
  // Prolongation et tirs au but : quasi pile ou face.
  const ot = clamp(0.5 + 0.05 * (lam.home - lam.away), 0.4, 0.6)
  const win = (home + tie * ot) / z
  const dist = totals.map((x: number) => x / z)
  return {
    // Pari à 60 minutes (avec nul) ou prolongation incluse, selon ce que cotent les bookmakers.
    probs: m.h2h.draw ? { home: home / z, draw: tie / z, away: away / z } : { home: win, draw: 0, away: 1 - win },
    expected: { ...lam, unit: 'buts' },
    over: (line) => overFromDist(dist, line),
    propScale: { home: 1 + 0.5 * (lam.home / L.goals - 1), away: 1 + 0.5 * (lam.away / L.goals - 1) },
    factors,
  }
}

export function project(m: Match, k: Params): Projection {
  return { foot: projectFoot, tennis: projectTennis, nba: projectNba, nhl: projectNhl }[m.sport](m, k)
}

/** Moyenne projetée et P(over) d'une ligne joueur. Poisson sous 10, loi normale au-delà. */
export function projectProp(logs: number[], line: number, scale: number, recent: number) {
  const mu = Math.max(0.05, weighted(logs, recent) * scale)
  if (mu < 10) {
    const pmf = poissonPmf(mu, 40)
    return { mu, over: overFromDist(pmf, line) }
  }
  const sigma = Math.max(0.22 * mu, sd(logs))
  return { mu, over: 1 - phi((line - mu) / sigma) }
}

/* -------------------------------------------------------- VALUE ET CONFIANCE */

/**
 * Trois issues : méthode « puissance », p = (1 / cote) ** k, car la marge pèse surtout sur les grosses cotes.
 * Deux issues : règle de trois, plus juste sur 11 948 matchs NBA (2015-2026), sauf au tennis (47 296 matchs, 2010-2019).
 */
function devig(inv: number[], power = inv.length > 2): number[] {
  if (!power) { const sum = inv.reduce((a, b) => a + b, 0); return inv.map((x) => x / sum) }
  let lo = 0.3, hi = 3
  for (let i = 0; i < 60; i++) {
    const k = (lo + hi) / 2
    if (inv.reduce((s, x) => s + x ** k, 0) > 1) lo = k; else hi = k
  }
  const out = inv.map((x) => x ** hi)
  const sum = out.reduce((a, b) => a + b, 0)
  return out.map((x) => x / sum)
}

/** Probabilités du marché, marge du bookmaker retirée. */
export function noVig(quotes: (Quote | undefined)[], power?: boolean): number[] {
  if (quotes.every((q) => q?.fair !== undefined)) return quotes.map((q) => q!.fair!)
  const inv = quotes.map((q) => (q ? 1 / q.odds : 0))
  const known = inv.filter((x) => x > 0)
  if (known.length === 1) return inv.map((x) => x / 1.06)
  const fair = devig(known, power)
  return inv.map((x) => (x > 0 ? fair.shift()! : 0))
}

/** Stabilité de la forme : écart entre les 5 derniers matchs et les 10 précédents. */
function formReliability(m: Match): number {
  const key: keyof Game = { foot: 'xgf', tennis: 'fsw', nba: 'ortg', nhl: 'sf' }[m.sport] as keyof Game
  const scale = { foot: 0.6, tennis: 0.12, nba: 0.08, nhl: 0.25 }[m.sport]
  const one = (s: Side) => {
    const get = (from: number, to: number) => s.form.slice(from, to).map((g) => g[key]).filter((x): x is number => typeof x === 'number')
    const now = get(0, 5), old = get(5, 15)
    if (now.length + old.length < 6 || !now.length || !old.length) return 0.3
    const drift = Math.min(1, Math.abs(mean(now) / mean(old) - 1) / scale)
    return 0.5 * Math.min(1, (now.length + old.length) / 15) + 0.5 * (1 - drift)
  }
  return (one(m.home) + one(m.away)) / 2
}

const VALUE_WARN = 0.12
const VALUE_MIN = 0.02
/** Écart trop grand avec le marché, ou value qui disparaît (ou perd plus de la moitié) si l'autre gardien joue. */
function doubt(p: { ev: number; odds: number; pModel: number; pMarket: number; pLow: number }): Pick['doubt'] {
  if (p.ev > VALUE_WARN || Math.abs(p.pModel - p.pMarket) > 0.15) return 'market'
  return p.ev >= VALUE_MIN && p.pLow * p.odds - 1 < Math.max(VALUE_MIN, p.ev / 2) ? 'goalie' : undefined
}

/** NHL : projections du même match si la doublure garde le but d'un côté, de l'autre, ou des deux. */
function goalieCases(m: Match, k: Params): Projection[] {
  const swap = m.sport === 'nhl' ? (['home', 'away'] as SideKey[]).filter((s) => m[s].goalie && !m[s].goalie!.confirmed && m[s].goalie!.alt) : []
  const sets = swap.length === 2 ? [[swap[0]], [swap[1]], swap] : swap.length ? [swap] : []
  return sets.map((who) => {
    const x = { ...m }
    for (const s of who) x[s] = { ...m[s], goalie: { ...m[s].goalie!.alt!, confirmed: false } }
    return projectNhl(x, k)
  })
}

/** Remplace les cotes par celles saisies à la main et recalcule la value. */
export function withMyOdds(a: Analysis, mine: Record<string, number>): Analysis {
  if (!a.picks.some((p) => mine[p.id])) return a
  const picks = a.picks.map((p) => {
    const odds = mine[p.id]
    if (!odds) return p
    const ev = p.p * odds - 1
    const why = doubt({ ...p, odds, ev })
    return { ...p, odds, ev, book: 'votre cote', mine: true, pImplied: 1 / odds, doubt: why, suspect: !!why }
  })
  return { ...a, picks: picks.sort((x, y) => y.ev - x.ev) }
}

const STAT_LABEL: Record<string, string> = {
  points: 'points', rebounds: 'rebonds', assists: 'passes', shots: 'tirs', sot: 'tirs cadrés', goals: 'buts', sog: 'tirs cadrés', aces: 'aces',
}
export const statLabel = (s: string) => STAT_LABEL[s] ?? s
const TOTAL_UNIT = { foot: 'buts', tennis: 'jeux', nba: 'points', nhl: 'buts' }

export function evaluate(m: Match, k: Params): Analysis {
  const pj = project(m, k)
  const picks: Pick[] = []
  const formRel = formReliability(m)
  let penalty = 0
  for (const s of [m.home, m.away]) {
    penalty += 3 * s.players.filter((p) => p.status === 'doubt').length
    if (m.sport === 'nhl' && !s.goalie?.confirmed) penalty += 3
  }
  penalty = Math.min(12, penalty)

  const cases = goalieCases(m, k)
  const add = (kind: Kind, id: string, label: string, detail: string, q: Quote | undefined, pModel: number, pMarket: number, rel: number, pen: number, others: number[] = [], player?: string) => {
    if (!q) return
    const p = k.modelWeight * pModel + (1 - k.modelWeight) * pMarket
    const pLow = k.modelWeight * Math.min(pModel, ...others) + (1 - k.modelWeight) * pMarket
    const ev = p * q.odds - 1
    const agreement = 1 - Math.min(1, Math.abs(pModel - pMarket) / 0.2)
    const confidence = clamp(100 * (0.55 * p + 0.25 * rel + 0.2 * agreement) - pen, 0, 99)
    const why = doubt({ ev, odds: q.odds, pModel, pMarket, pLow })
    picks.push({
      id: `${m.id}:${id}`, matchId: m.id, kind, label, detail, odds: q.odds, book: q.book, history: q.history, player,
      pImplied: 1 / q.odds, pMarket, pModel, p, pLow, ev, confidence,
      parts: { prob: 55 * p, reliability: 25 * rel, agreement: 20 * agreement, penalty: pen },
      doubt: why, suspect: !!why,
    })
  }

  const three = m.sport === 'foot' || !!m.h2h.draw
  const keys = three ? (['home', 'draw', 'away'] as const) : (['home', 'away'] as const)
  const mk = noVig(keys.map((x) => m.h2h[x]), m.sport === 'tennis' || undefined)
  const winLabel = m.sport === 'foot' ? 'Résultat 1N2' : three ? 'Résultat à 60 min (sans prol.)' : m.sport === 'tennis' ? 'Vainqueur' : 'Vainqueur (prol. incluse)'
  keys.forEach((x, i) => add('1N2', x, x === 'draw' ? 'Match nul' : m[x].name, winLabel, m.h2h[x], pj.probs[x], mk[i], formRel, penalty, cases.map((c) => c.probs[x])))

  if (m.totals) {
    const { line, over, under } = m.totals
    const po = pj.over(line)
    const [mo, mu] = noVig([over, under])
    const l = String(line).replace('.', ',')
    add('OU', 'over', `Plus de ${l}`, `Total ${TOTAL_UNIT[m.sport]}`, over, po, mo, formRel, penalty, cases.map((c) => c.over(line)))
    add('OU', 'under', `Moins de ${l}`, `Total ${TOTAL_UNIT[m.sport]}`, under, 1 - po, mu, formRel, penalty, cases.map((c) => 1 - c.over(line)))
  }

  for (const pr of m.props) {
    const player = m[pr.side].players.find((p) => p.name === pr.player)
    const logs = player?.logs[pr.stat]
    if (!player || !logs?.length || player.status === 'out') continue
    const { over: po } = projectProp(logs, pr.line, pj.propScale[pr.side], k.recentWeight)
    const [mo, mu] = noVig([pr.over, pr.under])
    const cv = sd(logs) / Math.max(0.5, mean(logs))
    const rel = 0.5 * Math.min(1, logs.length / 15) + 0.5 * (1 - Math.min(1, cv))
    const pen = Math.min(20, penalty + (player.status === 'doubt' ? 10 : 0))
    const l = String(pr.line).replace('.', ',')
    const id = `${pr.side}:${pr.player}:${pr.stat}`
    add('PROP', `${id}:over`, `${pr.player}, plus de ${l}`, `Joueur · ${statLabel(pr.stat)}`, pr.over, po, mo, rel, pen, [], pr.player)
    add('PROP', `${id}:under`, `${pr.player}, moins de ${l}`, `Joueur · ${statLabel(pr.stat)}`, pr.under, 1 - po, mu, rel, pen, [], pr.player)
  }

  picks.sort((a, b) => b.ev - a.ev)
  return { probs: pj.probs, expected: pj.expected, factors: pj.factors, picks }
}
