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
  /** Football : performance corrigée du niveau de l’adversaire (1 = attendu) */
  ra?: number; rd?: number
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
  /** Niveau sur la saison, adversaires pris en compte. Foot : 1 = moyenne du championnat. NBA : points d'écart à la moyenne. */
  rating?: { att: number; def: number }
  /** NHL */
  /** `alt` : la doublure, tant que le titulaire n'est pas confirmé */
  goalie?: { name: string; svPct: number; confirmed: boolean; alt?: { name: string; svPct: number } }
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
  /** Football et NBA : score moyen par équipe et avantage du terrain */
  ratings?: { mu: number; home: number }
}

/** Match au calendrier dont les cotes ne sont pas encore ouvertes. */
export interface Upcoming { sport: Sport; league: string; start: string; home: string; away: string }

export interface ResultLine { sport: Sport | 'all'; n: number; model: number | null; market: number | null; signals: number; won: number; expected: number; profit: number; clv: number | null }
export interface Settled { start: string; sport: Sport; league: string | null; title: string | null; label: string; odds: number; p: number; won: 0 | 1 }
export interface Results { since: string | null; pending: number; sports: ResultLine[]; curve: { d: string; v: number }[]; last: Settled[] }

export interface Dataset { source: 'demo' | 'live'; generatedAt: string; matches: Match[]; upcoming?: Upcoming[]; results?: Results }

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
  /** Probabilité la plus basse selon le gardien aligné (NHL) ; égale à `p` ailleurs */
  pLow: number
  suspect: boolean
  /** Pourquoi le pari est « à vérifier » */
  doubt?: 'market' | 'goalie'
  /** Cote saisie à la main */
  mine?: boolean
  player?: string
}

export interface Analysis {
  probs: { home: number; draw: number; away: number }
  expected: { home: number; away: number; unit: string }
  factors: Factor[]
  picks: Pick[]
}
