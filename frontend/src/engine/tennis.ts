// Chaîne de Markov point -> jeu -> set -> match.

/** Probabilité de tenir son service, connaissant la probabilité p de gagner un point au service. */
export function holdProb(p: number): number {
  const q = 1 - p
  return p ** 4 * (1 + 4 * q + 10 * q * q) + (20 * p ** 3 * q ** 3 * p * p) / (p * p + q * q)
}

/** Probabilité que A gagne le jeu décisif, A servant le premier point. */
export function tiebreakProb(pa: number, pb: number): number {
  const w = pa * (1 - pb)
  const l = (1 - pa) * pb
  const deuce = w / (w + l)
  const grid: number[][] = Array.from({ length: 8 }, () => Array(8).fill(0))
  for (let a = 7; a >= 0; a--)
    for (let b = 7; b >= 0; b--) {
      if (a === 7 && b === 7) continue
      if (a === 6 && b === 6) grid[a][b] = deuce
      else if (a === 7) grid[a][b] = 1
      else if (b === 7) grid[a][b] = 0
      else {
        const aServes = ((a + b + 1) >> 1) % 2 === 0
        const p = aServes ? pa : 1 - pb
        grid[a][b] = p * grid[a + 1][b] + (1 - p) * grid[a][b + 1]
      }
    }
  return grid[0][0]
}

/** Distribution du nombre de jeux d'un set, séparée selon le vainqueur. */
function setDist(pa: number, pb: number, aFirst: boolean) {
  const ha = holdProb(pa)
  const hb = holdProb(pb)
  const tb = aFirst ? tiebreakProb(pa, pb) : 1 - tiebreakProb(pb, pa)
  const winA: number[] = Array(14).fill(0)
  const winB: number[] = Array(14).fill(0)
  let level = new Map<string, number>([['0,0', 1]])
  for (let n = 0; n < 13; n++) {
    const next = new Map<string, number>()
    for (const [key, pr] of level) {
      const [a, b] = key.split(',').map(Number)
      const aServes = (n % 2 === 0) === aFirst
      const p = a === 6 && b === 6 ? tb : aServes ? ha : 1 - hb
      for (const [na, nb, q] of [[a + 1, b, p], [a, b + 1, 1 - p]]) {
        const w = pr * q
        if ((na >= 6 && na - nb >= 2) || na === 7) winA[na + nb] += w
        else if ((nb >= 6 && nb - na >= 2) || nb === 7) winB[na + nb] += w
        else next.set(`${na},${nb}`, (next.get(`${na},${nb}`) ?? 0) + w)
      }
    }
    level = next
  }
  return { winA, winB }
}

export function matchDist(pa: number, pb: number, bestOf: number) {
  const s1 = setDist(pa, pb, true)
  const s2 = setDist(pa, pb, false)
  const winA = s1.winA.map((x, i) => (x + s2.winA[i]) / 2)
  const winB = s1.winB.map((x, i) => (x + s2.winB[i]) / 2)
  const need = (bestOf + 1) / 2
  const games: number[] = Array(13 * bestOf + 1).fill(0)
  let pWin = 0
  const walk = (sa: number, sb: number, dist: number[]) => {
    if (sa === need || sb === need) {
      dist.forEach((x, i) => (games[i] += x))
      if (sa === need) pWin += dist.reduce((s, x) => s + x, 0)
      return
    }
    for (const [w, da, db] of [[winA, 1, 0], [winB, 0, 1]] as [number[], number, number][]) {
      const nd: number[] = Array(games.length).fill(0)
      dist.forEach((x, i) => { if (x) w.forEach((y, j) => { if (y) nd[i + j] += x * y }) })
      walk(sa + da, sb + db, nd)
    }
  }
  const start: number[] = Array(games.length).fill(0)
  start[0] = 1
  walk(0, 0, start)
  return { pWin, games }
}
