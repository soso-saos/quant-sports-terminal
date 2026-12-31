// Contrat de données partagé entre le backend Python (qui écrit matches.json) et l'interface.
export type Sport = 'foot' | 'tennis' | 'nba' | 'nhl'
export type Kind = '1N2' | 'OU' | 'PROP'
export type Status = 'ok' | 'doubt' | 'out'
export type SideKey = 'home' | 'away'
export type OutcomeKey = 'home' | 'draw' | 'away'

/** Un match passé, le plus récent en premier. Seuls les champs du sport concerné sont remplis. */
export interface Game {
  res: 'W' | 'D' | 'L'
  // Football
  xgf?: number; xga?: number; gf?: number; ga?: number
  // Tennis : 1res balles, pts gagnés sur 1re / 2e, pts gagnés au retour, balles de break sauvées
  fi?: number; fsw?: number; ssw?: number; rpw?: number; bps?: number
  // NBA
  ortg?: number; drtg?: number; pace?: number; efg?: number
  // NHL : part de Corsi / Fenwick à 5v5, tirs pour / contre
  cf?: number; ff?: number; sf?: number; sa?: number
}

export interface Player {
  name: string
  role: string
  status: Status
  note?: string
  /** Perte pour l'équipe si absent. Foot/NHL : fraction des buts ; NBA : pts/100 poss. ; Tennis : pts de service. */
  impact: { att: number; def: number }
  /** Historique par statistique, le plus récent en premier. */
  logs: Record<string, number[]>
}

export interface Context {
  restDays: number
  b2b: boolean
  games7d: number
  travelKm: number
  /** Tennis : matchs allés au set décisif sur 7 jours */
  longMatches?: number
}

export interface Side {
  name: string
  short: string
  form: Game[]
  ctx: Context
  players: Player[]
  /** NHL */
  goalie?: { name: string; svPct: number; confirmed: boolean }
  pp?: number
  pk?: number
  /** Tennis : % victoires sur la surface moins % victoires global */
  surfaceAff?: number
  rank?: number
}

/** `odds` = meilleure cote ; `fair` = probabilité consensuelle des bookmakers, marge retirée (backend uniquement). */
export interface Quote { fair?: number; odds: number; book: string; history: { t: string; o: number }[] }
export interface PropLine { side: SideKey; player: string; stat: string; line: number; over?: Quote; under?: Quote }

export interface Match {
  id: string
  sport: Sport
  league: string
  start: string
  surface?: 'hard' | 'clay' | 'grass'
  tour?: 'ATP' | 'WTA'
  bestOf?: 3 | 5
  home: Side
  away: Side
  h2h: Partial<Record<OutcomeKey, Quote>>
  totals?: { line: number; over: Quote; under: Quote }
  props: PropLine[]
  warnings?: string[]
}

export interface Dataset { source: 'demo' | 'live'; generatedAt: string; matches: Match[] }

export interface Params {
  /** Poids du modèle face au marché (0 = on croit le marché, 1 = on croit le modèle) */
  modelWeight: number
  /** Poids des 5 derniers matchs dans la forme */
  recentWeight: number
  fatigue: boolean
  absences: boolean
}

export interface Factor { side: SideKey; label: string; effect: string; good: boolean }

export interface Pick {
  id: string
  matchId: string
  kind: Kind
  label: string
  detail: string
  odds: number
  book: string
  history: { t: string; o: number }[]
  pImplied: number
  pMarket: number
  pModel: number
  p: number
  ev: number
  confidence: number
  parts: { prob: number; reliability: number; agreement: number; penalty: number }
  suspect: boolean
  player?: string
}

export interface Analysis {
  probs: { home: number; draw: number; away: number }
  expected: { home: number; away: number; unit: string }
  factors: Factor[]
  picks: Pick[]
}
