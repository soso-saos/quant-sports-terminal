/**
 * Rejeu du modèle football sur les cinq grands championnats, d'août 2021 à septembre 2026.
 * Chaque match est prédit avec les seules données connues la veille. Cotes : meilleure cote du marché.
 * Source : github.com/xgabora/Club-Football-Match-Data-2000-2025 (licence MIT).
 */
export const BACKTEST = {
  matches: 8661, signals: 10790, roi: -0.0308, margin: 0.026, hit: 0.392, expected: 0.425, blind: -0.0194, suspects: { n: 2501, roi: -0.0865 },
  brier: { old: 0.6014, model: 0.5888, market: 0.578 },
  seasons: [['2021-2022', 2508, -0.0032], ['2022-2023', 2345, -0.0086], ['2023-2024', 2326, -0.0583], ['2024-2025', 2099, -0.0199], ['2025-2026', 1448, -0.0883]] as [string, number, number][],
  /** [poids du modèle, erreur de Brier sur le 1N2, rendement des signaux 2021-2024, puis 2024-2026, nombre de signaux] */
  weights: [[0, 0.578, 0.0304, -0.1172, 1242], [0.2, 0.5789, -0.0699, -0.1401, 5304], [0.35, 0.5799, -0.0398, -0.0906, 9027], [0.5, 0.5814, -0.0228, -0.0468, 10790], [0.65, 0.5832, -0.0044, -0.0394, 11096], [1, 0.5888, 0.0047, -0.0515, 9746]] as [number, number, number, number, number][],
  /** [probabilité annoncée, fréquence observée, nombre de prédictions] */
  calibration: [[0.071, 0.075, 777], [0.158, 0.157, 3553], [0.254, 0.254, 9742], [0.341, 0.336, 4713], [0.447, 0.46, 2919], [0.546, 0.541, 2147], [0.646, 0.649, 1281], [0.772, 0.767, 851]] as [number, number, number][],
}

/**
 * Modèle NBA : réglé sur 6 808 matchs (2015-2021), jugé sur 5 140 autres (octobre 2021 à janvier 2026).
 * Un seul bookmaker par match, sans blessures (données absentes) ni filtre de confiance.
 * Source : github.com/kyleskom/NBA-Machine-Learning-Sports-Betting.
 */
export const BACKTEST_NBA = {
  matches: 5140, signals: 1494, roi: -0.008, margin: 0.071, brier: { old: 0.4493, model: 0.4327, market: 0.4123 },
  /** Matchs où les bookmakers donnent plus de 75 % au favori */
  favourites: { n: 1494, old: 0.686, model: 0.758, market: 0.823, real: 0.817 },
  calibration: [[0.154, 0.193, 135], [0.286, 0.289, 610], [0.431, 0.41, 1099], [0.574, 0.581, 1643], [0.719, 0.717, 1192], [0.855, 0.824, 461]] as [number, number, number][],
}

/**
 * Chances affichées : favori annoncé et ce qui est arrivé. [tranche, annoncé, arrivé, matchs]
 * Foot (août 2021 - septembre 2026) et NBA (octobre 2021 - janvier 2026) : dosage du site, 80 % bookmakers et 20 % modèle.
 * NHL (2011-2022, prolongation incluse) : même dosage, avec une version du modèle limitée aux buts.
 * Tennis (ATP et WTA, 2010-2019) : cotes seules, le modèle n'a pas pu être rejoué.
 * Sources NHL et tennis : github.com/flancast90/sportsbookreview-scraper, github.com/0xsimulacra/MLT.
 */
export const CHANCES_CHECK: ChanceCheck[] = [
  { sport: 'Football', right: 0.537, rows: [['33 à 40 %', 0.378, 0.392, 1404], ['40 à 50 %', 0.447, 0.451, 2823], ['50 à 60 %', 0.548, 0.552, 2048], ['60 à 70 %', 0.647, 0.66, 1343], ['70 à 80 %', 0.743, 0.746, 749], ['80 % et plus', 0.844, 0.847, 294]] },
  { sport: 'NBA', right: 0.679, rows: [['50 à 60 %', 0.552, 0.57, 1816], ['60 à 70 %', 0.649, 0.65, 1770], ['70 à 80 %', 0.747, 0.748, 1305], ['80 à 90 %', 0.842, 0.848, 800], ['90 % et plus', 0.913, 0.961, 77]] },
  { sport: 'NHL', right: 0.591, rows: [['50 à 55 %', 0.525, 0.529, 4019], ['55 à 60 %', 0.574, 0.587, 3463], ['60 à 65 %', 0.622, 0.644, 2157], ['65 à 70 %', 0.67, 0.683, 997], ['70 % et plus', 0.729, 0.747, 356]] },
  { sport: 'Tennis', right: 0.695, rows: [['50 à 60 %', 0.553, 0.545, 12608], ['60 à 70 %', 0.650, 0.642, 12963], ['70 à 80 %', 0.747, 0.751, 10764], ['80 à 90 %', 0.845, 0.842, 7054], ['90 % et plus', 0.941, 0.941, 3907]] },
]
interface ChanceCheck { sport: string; right: number; rows: [string, number, number, number][] }

/** Matchs passés où le modèle et les bookmakers n'avaient pas le même favori : part de victoires de chacun (803 en foot, 863 en NBA). */
export const DISAGREE = { foot: { market: 0.44, model: 0.288 }, nba: { market: 0.575, model: 0.425 } }
