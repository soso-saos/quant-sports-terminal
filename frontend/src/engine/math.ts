export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
export const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length
export const sd = (xs: number[]) => {
  if (xs.length < 2) return 0
  const m = mean(xs)
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1))
}

const isNum = (x: unknown): x is number => typeof x === 'number'

/**
 * Pondération temporelle : 5 derniers matchs = `recent` (60 %), les 10 suivants = le reste (40 %).
 * Un match sans la statistique garde sa place : aucun match plus ancien ne devient « récent »,
 * et un groupe incomplet pèse en proportion des matchs renseignés.
 */
export function weighted(xs: unknown[], recent: number): number {
  const g = xs.slice(0, 5)
  const h = xs.slice(5, 15)
  const a = g.filter(isNum)
  const b = h.filter(isNum)
  if (!a.length && !b.length) return NaN
  const wa = (recent * a.length) / g.length
  const wb = h.length ? ((1 - recent) * b.length) / h.length : 0
  return ((a.length ? wa * mean(a) : 0) + (b.length ? wb * mean(b) : 0)) / (wa + wb)
}

/** Fonction de répartition normale (Abramowitz & Stegun 7.1.26). */
export function phi(z: number): number {
  const x = Math.abs(z) / Math.SQRT2
  const t = 1 / (1 + 0.3275911 * x)
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf)
}

export function poissonPmf(lambda: number, max: number): number[] {
  const out = [Math.exp(-lambda)]
  for (let k = 1; k <= max; k++) out.push((out[k - 1] * lambda) / k)
  return out
}
