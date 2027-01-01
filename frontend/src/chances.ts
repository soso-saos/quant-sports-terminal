import type { Analysis, Match, SideKey } from './engine/types.ts'

/**
 * Part du modèle dans les chances affichées ; le reste vient des bookmakers, marge retirée.
 * Sur les matchs passés, les bookmakers seuls sont à peine plus précis (Brier foot 0,578 contre 0,579 ; NBA 0,415 contre 0,416).
 * 20 % de modèle permet de tenir compte d'une absence ou d'un gardien que la dernière cote relevée ignore.
 */
export const CHANCE_MODEL = 0.2

type Outcome = SideKey | 'draw'
export interface Chances {
  probs: Record<Outcome, number>
  fav: SideKey
  /** Foot : le favori gagne ou fait nul. NHL : il gagne, prolongation incluse. */
  safe?: { label: string; p: number }
  total?: { label: string; p: number }
}

export function chances(m: Match, a: Analysis): Chances | null {
  const mix = (p: { pModel: number; pMarket: number }) => CHANCE_MODEL * p.pModel + (1 - CHANCE_MODEL) * p.pMarket
  const get = (o: string) => a.picks.find((p) => p.kind === '1N2' && p.id.endsWith(`:${o}`))
  const home = get('home'), away = get('away'), draw = get('draw')
  if (!home || !away) return null
  const probs = { home: mix(home), draw: draw ? mix(draw) : 0, away: mix(away) }
  const fav: SideKey = probs.home >= probs.away ? 'home' : 'away'
  const safe = !draw ? undefined : m.sport === 'nhl'
    ? { label: 'prolongation incluse', p: probs[fav] + probs.draw * (probs[fav] / (probs.home + probs.away)) }
    : { label: 'gagne ou fait nul', p: probs[fav] + probs.draw }
  const ou = a.picks.filter((p) => p.kind === 'OU').sort((x, y) => mix(y) - mix(x))[0]
  return { probs, fav, safe, total: ou && { label: `${ou.label} ${{ foot: 'buts', nhl: 'buts', nba: 'points', tennis: 'jeux' }[m.sport]}`, p: mix(ou) } }
}
