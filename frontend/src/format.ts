import type { Match, Pick, Sport } from './engine/types.ts'

const fr = (d: number) => new Intl.NumberFormat('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d })
const cache = [fr(0), fr(1), fr(2), fr(3)]
export const n = (x: number, d = 0) => cache[d].format(x)
export const pc = (x: number, d = 0) => `${n(x * 100, d)} %`
export const signed = (x: number, d = 1) => `${x < 0 ? '−' : '+'}${n(Math.abs(x) * 100, d)} %`
export const time = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
export const dateTime = (iso: string) => new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** Journée de trading : de 08:00 à 08:00. Un match NBA à 02:00 appartient à la soirée de la veille. */
export const session = (iso: string) => { const d = new Date(iso); d.setHours(d.getHours() - 8); return dayKey(d) }
export function week(now = new Date()) {
  const base = new Date(now); base.setHours(base.getHours() - 8)
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(base); d.setDate(d.getDate() + i)
    const wd = d.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '')
    return { key: dayKey(d), label: i === 0 ? 'Auj.' : wd[0].toUpperCase() + wd.slice(1), num: d.getDate() }
  })
}

export const SPORT: Record<Sport, string> = { foot: 'Football', tennis: 'Tennis', nba: 'NBA', nhl: 'NHL' }

/** Variation de cote depuis l'ouverture du suivi (négatif = la cote baisse). */
export const drift = (h: { o: number }[]) => (h.length > 1 ? h[h.length - 1].o / h[0].o - 1 : 0)
/** Même règle que le robot : value d'au moins 2 %, confiance d'au moins 45, rien de suspect. */
export const isSignal = (p: Pick) => p.ev >= 0.02 && p.confidence >= 45 && !p.suspect
export const isStrong = (p: Pick) => p.ev >= 0.03 && p.confidence >= 55 && !p.suspect

export function alerts(m: Match) {
  const ps = [...m.home.players, ...m.away.players]
  return {
    out: ps.filter((p) => p.status === 'out').length,
    doubt: ps.filter((p) => p.status === 'doubt').length,
    b2b: [m.home, m.away].filter((s) => s.ctx.b2b).map((s) => s.short),
  }
}
