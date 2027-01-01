// Jeu de données de DÉMONSTRATION. Joueurs fictifs, statistiques et cotes simulées.
// Les cotes sont tirées autour du modèle lui-même : la value affichée ici ne prouve donc rien.
import type { Dataset, Game, Match, Player, PropLine, Quote, Side, SideKey, Sport, Status } from '../engine/types.ts'
import { DEFAULT_PARAMS, project, projectProp } from '../engine/engine.ts'
import { clamp, weighted } from '../engine/math.ts'

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Row = [league: string, day: number, hour: string, home: string, hs: string, hq: number, away: string, as: string, aq: number]
// q = niveau de l'équipe sur une échelle centrée sur 0
const FOOT: Row[] = [
  ['France · Div. 1', 0, '19:00', 'Nice', 'NIC', 0.25, 'Nantes', 'NAN', -0.3],
  ['France · Div. 1', 1, '21:00', 'Paris', 'PAR', 0.95, 'Lens', 'LEN', 0.2],
  ['France · Div. 1', 2, '17:00', 'Marseille', 'MAR', 0.45, 'Rennes', 'REN', 0.05],
  ['Angleterre · Div. 1', 0, '21:00', 'Liverpool', 'LIV', 0.8, 'Brighton', 'BRI', 0.15],
  ['Angleterre · Div. 1', 1, '18:30', 'Newcastle', 'NEW', 0.35, 'Leeds', 'LEE', -0.4],
  ['Angleterre · Div. 1', 3, '21:00', 'Birmingham', 'BIR', 0.3, 'Bournemouth', 'BOU', 0.05],
  ['Espagne · Div. 1', 2, '21:00', 'Séville', 'SEV', 0, 'Bilbao', 'BIL', 0.3],
  ['Espagne · Div. 1', 4, '21:00', 'Valence', 'VAL', -0.2, 'Barcelone', 'BAR', 0.9],
  ['Italie · Div. 1', 3, '18:00', 'Turin', 'TUR', 0.4, 'Bologne', 'BOL', 0.2],
  ['Italie · Div. 1', 5, '20:45', 'Naples', 'NAP', 0.6, 'Gênes', 'GEN', -0.35],
  ['Allemagne · Div. 1', 6, '20:30', 'Dortmund', 'DOR', 0.5, 'Fribourg', 'FRI', 0.1],
]
const TENNIS: [string, number, string, "ATP" | "WTA", "hard" | "clay" | "grass", string, number, string, number][] = [
  ['ATP 250 · dur', 0, '10:00', 'ATP', 'hard', 'A. Verlanc', 0.8, 'T. Okonski', -0.1],
  ['WTA 500 · dur', 0, '11:30', 'WTA', 'hard', 'M. Sorvelli', 0.4, 'J. Hadrava', 0.3],
  ['ATP 250 · dur', 1, '09:00', 'ATP', 'hard', 'L. Brandhof', 0.1, 'R. Caldeiro', 0.35],
  ['WTA 500 · dur', 2, '12:00', 'WTA', 'hard', 'E. Lindqvall', 0.75, 'S. Morozenko', -0.15],
  ['ATP 250 · dur', 3, '10:30', 'ATP', 'hard', 'N. Ferrandis', 0.5, 'D. Kessling', 0.45],
  ['Challenger · terre', 4, '15:00', 'ATP', 'clay', 'P. Aldunaz', 0.2, 'G. Whitlock', 0.1],
  ['WTA 500 · dur', 5, '11:00', 'WTA', 'hard', 'C. Dravigny', 0.3, 'H. Tanemori', 0.55],
]
const NBA: Row[] = [
  ['NBA', 0, '01:30', 'Boston', 'BOS', 0.8, 'Chicago', 'CHI', -0.3],
  ['NBA', 0, '04:00', 'Denver', 'DEN', 0.7, 'Dallas', 'DAL', 0.15],
  ['NBA', 1, '02:00', 'Milwaukee', 'MIL', 0.2, 'New York', 'NYK', 0.55],
  ['NBA', 2, '01:00', 'Miami', 'MIA', 0.05, 'Orlando', 'ORL', 0.3],
  ['NBA', 3, '04:30', 'Sacramento', 'SAC', -0.25, 'Oklahoma City', 'OKC', 1],
  ['NBA', 4, '03:00', 'San Antonio', 'SAS', 0.6, 'Houston', 'HOU', 0.45],
  ['NBA', 5, '01:30', 'Atlanta', 'ATL', 0.1, 'Cleveland', 'CLE', 0.6],
  ['NBA', 6, '02:00', 'Memphis', 'MEM', 0, 'Phoenix', 'PHX', 0.1],
]
const NHL: Row[] = [
  ['NHL', 0, '01:00', 'Toronto', 'TOR', 0.4, 'Ottawa', 'OTT', 0.15],
  ['NHL', 0, '04:00', 'Edmonton', 'EDM', 0.65, 'Calgary', 'CGY', -0.35],
  ['NHL', 1, '01:30', 'Montréal', 'MTL', 0.25, 'Buffalo', 'BUF', 0],
  ['NHL', 2, '03:00', 'Colorado', 'COL', 0.9, 'Nashville', 'NSH', -0.2],
  ['NHL', 3, '02:00', 'Winnipeg', 'WPG', 0.3, 'Minnesota', 'MIN', 0.35],
  ['NHL', 4, '01:00', 'Tampa', 'TBL', 0.55, 'Detroit', 'DET', 0],
  ['NHL', 5, '04:30', 'Vegas', 'VGK', 0.5, 'Seattle', 'SEA', -0.3],
  ['NHL', 6, '01:00', 'Boston', 'BOS', 0.1, 'Philadelphie', 'PHI', -0.05],
]

const SURNAMES = ('Valcourt Ombredane Kestrel Dravenne Tolvanes Marchetto Ibarzola Lindroth Quennevil Bastorre Okwuemba Halvarsen Pellucci Rostanek Dembikar Fairhollow Castelmur Vandrenne Sorokhin Aubrecht Norquay Delmarre Tshilenge Brackley Osterman Villaluz Karvonnen Montrelais Ezequio Stravinka Lockridge Benamira Thorvaldsen Carragio Mbokolani Westerlund Adjovi Petrenkov Garrizo Hollenbeck Salvatierre Nakadoma Ruisdaal Ferreiros Chalvignac Dragomiresc Whitcombe Zubizar Lamontre Eriksvold Jankauskis Perralta Goudreault Sandoval-Rey Kovarsky Anselmo').split(' ')
const INITIALS = 'ABCDEFGHJKLMNOPRSTVY'
const INJURIES = ['ischio-jambiers', 'cheville', 'genou', 'adducteurs', 'dos', 'épaule', 'mollet']
const BOOKS = ['Book A', 'Book B', 'Book C']

export function buildDemo(now = new Date()): Dataset {
  const r = rng(20261231)
  const g = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())
  const round = (x: number, d: number) => Number(x.toFixed(d))
  const choose = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)]
  let nameIdx = 0
  const name = () => `${INITIALS[(nameIdx * 7) % INITIALS.length]}. ${SURNAMES[(nameIdx++ * 13) % SURNAMES.length]}`
  const used = new Set<string>()
  const newName = () => { let n = name(); while (used.has(n)) n = `${choose([...INITIALS])}. ${choose(SURNAMES)}`; used.add(n); return n }

  const counts = (mu: number, n = 15) => Array.from({ length: n }, () => {
    // tirage de Poisson
    const l = Math.exp(-mu); let k = 0, p = 1
    do { k++; p *= r() } while (p > l)
    return k - 1
  })
  const normals = (mu: number, s: number, n = 15) => Array.from({ length: n }, (_, i) => Math.max(0, Math.round(mu + s * g() + (i < 5 ? 0.25 * s * trend : 0))))
  let trend = 0

  const status = (): Status => { const x = r(); return x < 0.13 ? 'out' : x < 0.24 ? 'doubt' : 'ok' }
  const note = (s: Status) => s === 'out' ? `Blessure : ${choose(INJURIES)}` : s === 'doubt' ? `Incertain : ${choose(INJURIES)}` : undefined

  const side = (sport: Sport, nm: string, short: string, q: number, tour: 'ATP' | 'WTA' = 'ATP'): Side => {
    trend = g() * 0.8
    const form: Game[] = Array.from({ length: 15 }, (_, i) => {
      const t = q + (i < 5 ? 0.18 * trend : 0)
      if (sport === 'foot') {
        const xgf = clamp(1.38 + 0.55 * t + 0.42 * g(), 0.2, 4.2), xga = clamp(1.38 - 0.45 * t + 0.42 * g(), 0.2, 4)
        const gf = counts(xgf, 1)[0], ga = counts(xga, 1)[0]
        return { res: gf > ga ? 'W' : gf < ga ? 'L' : 'D', xgf: round(xgf, 2), xga: round(xga, 2), gf, ga }
      }
      if (sport === 'tennis') {
        const w = tour === 'WTA' ? -0.075 : 0
        const v = 0.035 * t
        return {
          res: r() < 0.5 + 0.28 * t ? 'W' : 'L', fi: round(clamp(0.62 + 0.04 * g(), 0.5, 0.75), 3),
          fsw: round(0.725 + w + v + 0.035 * g(), 3), ssw: round(0.51 + w + v + 0.04 * g(), 3),
          rpw: round(0.36 - w + v + 0.03 * g(), 3), bps: round(clamp(0.62 + w + v + 0.09 * g(), 0.3, 0.9), 3),
        }
      }
      if (sport === 'nba') {
        const ortg = 114.5 + 4.2 * t + 7 * g(), drtg = 114.5 - 3.6 * t + 7 * g()
        return { res: ortg > drtg ? 'W' : 'L', ortg: round(ortg, 1), drtg: round(drtg, 1), pace: round(99.5 + 2.2 * g(), 1), efg: round(0.545 + 0.016 * t + 0.035 * g(), 3) }
      }
      const cf = clamp(0.5 + 0.03 * t + 0.045 * g(), 0.36, 0.64)
      const sf = Math.round(29 + 2.4 * t + 4.5 * g()), sa = Math.round(29 - 2.2 * t + 4.5 * g())
      const gf = counts(3.05 + 0.45 * t, 1)[0], ga = counts(3.05 - 0.4 * t, 1)[0]
      return { res: gf > ga || (gf === ga && r() > 0.5) ? 'W' : 'L', cf: round(cf, 3), ff: round(cf + 0.008 * g(), 3), sf, sa, gf, ga }
    })
    const b2b = (sport === 'nba' || sport === 'nhl') && r() < 0.24
    const ctx = {
      restDays: sport === 'foot' ? choose([3, 4, 6, 7, 7]) : b2b ? 1 : sport === 'tennis' ? choose([1, 2, 3]) : choose([2, 2, 3]),
      b2b, games7d: sport === 'foot' ? choose([1, 1, 2]) : sport === 'tennis' ? choose([1, 2, 3]) : choose([2, 3, 3, 4]),
      travelKm: 0, longMatches: sport === 'tennis' ? choose([0, 0, 1, 2]) : undefined,
    }
    const players: Player[] = []
    const add = (role: string, impact: Player['impact'], logs: Player['logs'], n = newName(), st = status()) =>
      players.push({ name: n, role, status: st, note: note(st), impact, logs })
    trend = g()
    if (sport === 'foot') {
      add('Avant-centre', { att: 0.12, def: 0 }, { shots: counts(3.1 + 0.6 * q), sot: counts(1.35 + 0.3 * q), goals: counts(0.5) })
      add('Ailier', { att: 0.08, def: 0 }, { shots: counts(2.4 + 0.4 * q), sot: counts(0.9), goals: counts(0.3) })
      add('Milieu relayeur', { att: 0.05, def: 0.04 }, { shots: counts(1.5), sot: counts(0.5), goals: counts(0.14) })
      add('Défenseur central', { att: 0, def: 0.09 }, { shots: counts(0.6), sot: counts(0.2), goals: counts(0.05) })
    } else if (sport === 'nba') {
      add('Meneur', { att: 3.4, def: 0.4 }, { points: normals(26 + 2 * q, 6), rebounds: counts(4.6), assists: counts(8.2) })
      add('Ailier fort', { att: 2, def: 1 }, { points: normals(20.5, 5.5), rebounds: counts(8.4), assists: counts(3.6) })
      add('Pivot', { att: 1.2, def: 1.9 }, { points: normals(14.5, 5), rebounds: normals(10.8, 3), assists: counts(2.4) })
      add('Arrière', { att: 1.1, def: 0.5 }, { points: normals(16, 5.5), rebounds: counts(3.8), assists: counts(3.9) })
    } else if (sport === 'nhl') {
      add('Centre', { att: 0.08, def: 0.02 }, { sog: counts(3.3 + 0.3 * q), points: counts(1.15) })
      add('Ailier droit', { att: 0.06, def: 0 }, { sog: counts(3), points: counts(0.9) })
      add('Défenseur n°1', { att: 0.04, def: 0.05 }, { sog: counts(2.2), points: counts(0.7) })
    } else {
      const st: Status = r() < 0.2 ? 'doubt' : 'ok'
      add('Tête d’affiche', { att: 0.02, def: 0 }, { aces: counts(tour === 'WTA' ? 3.2 + q : 7 + 2 * q) }, nm, st)
    }
    const out: Side = { name: nm, short, form, ctx, players }
    if (sport === 'nhl') {
      out.goalie = { name: newName(), svPct: round(0.899 + 0.006 * q + 0.009 * g(), 3), confirmed: r() < 0.6, alt: { name: newName(), svPct: round(0.899 + 0.009 * g(), 3) } }
      out.pp = round(0.21 + 0.025 * q + 0.025 * g(), 3); out.pk = round(0.79 + 0.015 * q + 0.022 * g(), 3)
    }
    if (sport === 'tennis') { out.surfaceAff = round(0.08 * g(), 3); out.rank = Math.max(3, Math.round(70 - 62 * q + 12 * g())) }
    return out
  }

  const date = (day: number, hour: string) => {
    const [h, mn] = hour.split(':').map(Number)
    const d = new Date(now); d.setHours(0, 0, 0, 0)
    // Les matchs nord-américains de la nuit appartiennent au lendemain, heure de Paris.
    d.setDate(d.getDate() + day + (h < 8 ? 1 : 0)); d.setHours(h, mn)
    if (d.getTime() < now.getTime() + 36e5) d.setTime(Math.ceil((now.getTime() + 2 * 36e5) / 18e5) * 18e5)
    return d.toISOString()
  }
  const swing = () => clamp(0.055 * g(), -0.14, 0.14)
  const quote = (p: number, margin: number, drift: number): Quote => {
    const odds = round(clamp(1 / (p * (1 + margin)), 1.02, 26), 2)
    const history = Array.from({ length: 8 }, (_, i) => {
      const d = new Date(now); d.setDate(d.getDate() - (7 - i)); d.setHours(8, 0, 0, 0)
      const left = (7 - i) / 7
      return { t: d.toISOString(), o: i === 7 ? odds : round(Math.max(1.02, odds * (1 + drift * left + 0.008 * g())), 2) }
    })
    return { odds, book: choose(BOOKS), history }
  }
  /** Probabilité « vue par le marché » : celle du modèle, bruitée sur l'échelle logistique. */
  const market = (p: number, noise: number) => {
    const x = clamp(p, 0.02, 0.98)
    return 1 / (1 + Math.exp(-(0.96 * Math.log(x / (1 - x)) + noise * g())))
  }

  const finish = (m: Match): Match => {
    const pj = project(m, DEFAULT_PARAMS)
    const keys = m.sport === 'foot' ? (['home', 'draw', 'away'] as const) : (['home', 'away'] as const)
    const raw = keys.map((x) => market(pj.probs[x], 0.2))
    const sum = raw.reduce((a, b) => a + b, 0)
    // Quand une cote baisse, les autres montent.
    const d = swing(), dt = swing()
    keys.forEach((x, i) => (m.h2h[x] = quote(raw[i] / sum, 0.045, i === 0 ? d : x === 'draw' ? -0.3 * d : -0.9 * d)))
    const total = pj.expected.home + pj.expected.away
    const line = m.sport === 'foot' ? (total > 3.2 ? 3.5 : 2.5) : m.sport === 'tennis' ? (pj.probs.home > 0.72 || pj.probs.home < 0.28 ? 21.5 : 22.5) : Math.floor(total) + 0.5
    const po = market(pj.over(line), 0.17)
    m.totals = { line, over: quote(po, 0.05, dt), under: quote(1 - po, 0.05, -dt) }
    const stats: Record<Sport, string[]> = { foot: ['shots', 'sot'], tennis: ['aces'], nba: ['points', 'rebounds', 'assists'], nhl: ['sog'] }
    for (const s of ['home', 'away'] as SideKey[]) for (const p of m[s].players.slice(0, m.sport === 'nba' ? 3 : 2)) {
      if (p.status === 'out') continue
      for (const stat of stats[m.sport]) {
        const mu = weighted(p.logs[stat], 0.6) * pj.propScale[s]
        if (mu < 0.7 || (m.sport === 'nba' && stat === 'assists' && mu < 5)) continue
        const l = Math.max(0.5, Math.round(mu) - 0.5)
        const pm = market(projectProp(p.logs[stat], l, pj.propScale[s], 0.6).over, 0.22)
        const dp = swing()
        const prop: PropLine = { side: s, player: p.name, stat, line: l, over: quote(pm, 0.065, dp), under: quote(1 - pm, 0.065, -dp) }
        m.props.push(prop)
      }
    }
    return m
  }

  const matches: Match[] = []
  const team = (sport: Sport, rows: Row[]) => rows.forEach(([league, day, hour, h, hs, hq, a, as, aq], i) => {
    const home = side(sport, h, hs, hq), away = side(sport, a, as, aq)
    away.ctx.travelKm = Math.round(sport === 'foot' ? 250 + 900 * r() : 400 + 3200 * r())
    const match: Match = { id: `${sport}-${i}`, sport, league, start: date(day, hour), home, away, h2h: {}, props: [] }
    // Un match sur deux sans notes d'équipe : les deux calculs possibles du moteur restent testés.
    if (sport === 'nba' && i % 2 === 0) {
      match.ratings = { mu: 113.5, home: 1.1 }
      for (const [s, q] of [[home, hq], [away, aq]] as const) s.rating = { att: round(3 * q, 2), def: round(-2.5 * q, 2) }
    }
    if (sport === 'foot' && i % 2 === 0) {
      match.ratings = { mu: 1.4, home: 1.07 }
      for (const [s, q] of [[home, hq], [away, aq]] as const) {
        s.rating = { att: round(Math.exp(0.28 * q), 3), def: round(Math.exp(-0.24 * q), 3) }
        s.form = s.form.map((x) => ({ ...x, ra: round(x.xgf! / 1.38, 3), rd: round(x.xga! / 1.38, 3) }))
      }
    }
    matches.push(finish(match))
  })
  team('foot', FOOT)
  TENNIS.forEach(([league, day, hour, tour, surface, h, hq, a, aq], i) => {
    const code = (n: string) => n.split(' ')[1].slice(0, 3).toUpperCase()
    matches.push(finish({
      id: `tennis-${i}`, sport: 'tennis', league, start: date(day, hour), surface, tour, bestOf: 3,
      home: side('tennis', h, code(h), hq, tour), away: side('tennis', a, code(a), aq, tour), h2h: {}, props: [],
    }))
  })
  team('nba', NBA)
  team('nhl', NHL)
  matches.sort((x, y) => x.start.localeCompare(y.start))
  return { source: 'demo', generatedAt: now.toISOString(), matches }
}
