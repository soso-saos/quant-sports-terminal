import type { Game, Match, Side } from './engine/types.ts'
import { form, LG } from './engine/engine.ts'
import { n } from './format.ts'

export interface Metric { label: string; home: number; away: number; fmt: (x: number) => string; low?: boolean; neutral?: boolean; hint: string }

/** Métriques avancées pondérées, telles qu'elles entrent dans le moteur. */
export function metricsFor(m: Match, recent: number): Metric[] {
  const f = (key: keyof Game, label: string, fmt: (x: number) => string, hint: string, low = false): Metric =>
    ({ label, fmt, hint, low, home: form(m.home, key, recent, NaN), away: form(m.away, key, recent, NaN) })
  const s = (get: (x: Side) => number | undefined, label: string, fmt: (x: number) => string, hint: string, low = false): Metric =>
    ({ label, fmt, hint, low, home: get(m.home) ?? NaN, away: get(m.away) ?? NaN })
  const p1 = (x: number) => `${n(x * 100, 1)} %`
  const d1 = (x: number) => n(x, 1)
  const d2 = (x: number) => n(x, 2)
  const all: Metric[] = {
    foot: () => [
      s((x) => x.rating?.att, 'Niveau d’attaque', d2, '1 = moyenne, adversaires pris en compte'), s((x) => x.rating?.def, 'Niveau de défense', d2, 'plus bas = meilleur', true),
      f('xgf', 'xG créés', d2, `moy. ${d2(LG.foot.xg)}`), f('xga', 'xG concédés', d2, `moy. ${d2(LG.foot.xg)}`, true),
      f('gf', 'Buts marqués', d2, 'par match'), f('ga', 'Buts encaissés', d2, 'par match', true),
      s((x) => x.ctx.restDays, 'Jours de repos', (x) => n(x), 'avant le match'),
    ],
    tennis: () => [
      f('fi', '1res balles', p1, 'passées'), f('fsw', 'Points gagnés, 1re balle', p1, 'au service'), f('ssw', 'Points gagnés, 2e balle', p1, 'au service'),
      f('rpw', 'Points gagnés au retour', p1, 'sur service adverse'), f('bps', 'Balles de break sauvées', p1, 'au service'),
      s((x) => x.surfaceAff, 'Affinité surface', (x) => `${x < 0 ? '−' : '+'}${n(Math.abs(x) * 100, 1)} pts`, 'vs % global'),
      s((x) => x.ctx.longMatches, 'Matchs au set décisif', (x) => n(x), 'sur 7 jours', true),
    ],
    nba: () => [
      s((x) => x.rating && x.rating.att - x.rating.def, 'Niveau sur la saison', (x) => `${x < 0 ? '−' : '+'}${n(Math.abs(x), 1)} pts`, 'par match, adversaires pris en compte'),
      f('ortg', 'Offensive Rating', d1, 'pts / 100 poss.'), f('drtg', 'Defensive Rating', d1, 'pts / 100 poss.', true),
      { ...f('pace', 'Pace', d1, 'poss. / match'), neutral: true }, f('efg', 'eFG %', p1, `moy. ${p1(LG.nba.efg)}`),
      s((x) => x.ctx.restDays, 'Jours de repos', (x) => n(x), 'avant le match'), s((x) => x.ctx.games7d, 'Matchs joués', (x) => n(x), 'sur 7 jours', true),
    ],
    nhl: () => [
      f('cf', 'Corsi For', p1, 'tentatives à 5v5'), f('ff', 'Fenwick For', p1, 'hors tirs bloqués'), f('sf', 'Tirs pour', d1, 'par match'), f('sa', 'Tirs contre', d1, 'par match', true),
      s((x) => x.goalie?.svPct, '% d’arrêts du gardien', p1, `moy. ${p1(LG.nhl.sv)}`), s((x) => x.pp, 'Power Play', p1, `moy. ${p1(LG.nhl.pp)}`), s((x) => x.pk, 'Penalty Kill', p1, `moy. ${p1(LG.nhl.pk)}`),
      s((x) => x.ctx.games7d, 'Matchs joués', (x) => n(x), 'sur 7 jours', true),
    ],
  }[m.sport]()
  return all.filter((x) => Number.isFinite(x.home) && Number.isFinite(x.away))
}
