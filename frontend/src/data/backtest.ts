/**
 * Rejeu du modèle football sur les cinq grands championnats, d'août 2021 à septembre 2026.
 * Chaque match est prédit avec les seules données connues la veille. Cotes : meilleure cote du marché.
 * Source : github.com/xgabora/Club-Football-Match-Data-2000-2025 (licence MIT).
 */
export const BACKTEST = {
  matches: 8661, signals: 10861, roi: -0.0293, margin: 0.026, hit: 0.398, expected: 0.431, blind: -0.0194, suspects: { n: 2445, roi: -0.0892 },
  brier: { old: 0.6014, model: 0.5888, market: 0.578 },
  seasons: [['2021-2022', 2534, -0.0027], ['2022-2023', 2373, -0.008], ['2023-2024', 2337, -0.0565], ['2024-2025', 2108, -0.0159], ['2025-2026', 1441, -0.0878]] as [string, number, number][],
  /** [poids du modèle, erreur de Brier sur le 1N2, rendement des signaux 2021-2024, puis 2024-2026, nombre de signaux] */
  weights: [[0, 0.578, 0.0348, -0.109, 1110], [0.2, 0.5789, -0.0647, -0.1311, 5232], [0.35, 0.5799, -0.0407, -0.0849, 8992], [0.5, 0.5814, -0.0218, -0.0443, 10861], [0.65, 0.5832, -0.0018, -0.0397, 11116], [1, 0.5888, 0.0042, -0.0512, 9744]] as [number, number, number, number, number][],
  /** [probabilité annoncée, fréquence observée, nombre de prédictions] */
  calibration: [[0.071, 0.075, 777], [0.158, 0.157, 3553], [0.254, 0.254, 9742], [0.341, 0.336, 4713], [0.447, 0.46, 2919], [0.546, 0.541, 2147], [0.646, 0.649, 1281], [0.772, 0.767, 851]] as [number, number, number][],
}
