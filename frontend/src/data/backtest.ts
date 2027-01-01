/**
 * Rejeu du modèle football sur les cinq grands championnats, d'août 2021 à septembre 2026.
 * Chaque match est prédit avec les seules données connues la veille. Cotes : meilleure cote du marché.
 * Source : github.com/xgabora/Club-Football-Match-Data-2000-2025 (licence MIT).
 */
export const BACKTEST = {
  matches: 8661, signals: 11081, roi: -0.0302, margin: 0.027, hit: 0.374, expected: 0.407, blind: -0.0194, suspects: { n: 3007, roi: -0.0977 },
  brier: { old: 0.6014, model: 0.5888, market: 0.5782 },
  seasons: [['2021-2022', 2542, -0.0161], ['2022-2023', 2404, -0.0225], ['2023-2024', 2401, -0.049], ['2024-2025', 2156, -0.0066], ['2025-2026', 1510, -0.0667]] as [string, number, number][],
  /** [probabilité annoncée, fréquence observée, nombre de prédictions] */
  calibration: [[0.071, 0.075, 777], [0.158, 0.157, 3553], [0.254, 0.254, 9742], [0.341, 0.336, 4713], [0.447, 0.46, 2919], [0.546, 0.541, 2147], [0.646, 0.649, 1281], [0.772, 0.767, 851]] as [number, number, number][],
}
