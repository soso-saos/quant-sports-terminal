export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
export const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length
export const sd = (xs: number[]) => {
  if (xs.length < 2) return 0
  const m = mean(xs)
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1))
}

/** Pondération temporelle : 5 derniers matchs = `recent` (60 %), les 10 suivants = le reste (40 %). */
export function weighted(xs: number[], recent: number): number {
  const a = xs.slice(0, 5)
  const b = xs.slice(5, 15)
  if (!a.length) return NaN
  if (!b.length) return mean(a)
  return recent * mean(a) + (1 - recent) * mean(b)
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
