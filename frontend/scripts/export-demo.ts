// Exporte la démo + les résultats du moteur TypeScript. Sert de référence au test de parité Python.
import { writeFileSync, mkdirSync } from 'node:fs'
import { buildDemo } from '../src/data/demo.ts'
import { DEFAULT_PARAMS, evaluate } from '../src/engine/engine.ts'

const data = buildDemo(new Date('2026-12-31T11:00:00Z'))
// Statistiques manquantes : elles doivent être traitées de la même façon des deux côtés.
data.matches.forEach((m, i) => { if (i % 3 === 0) for (const s of [m.home, m.away]) s.form.forEach((g, j) => { if (j === 1 || j === 2 || j === 8) for (const key of ['xgf', 'ortg', 'sf', 'fi', 'rpw'] as const) delete g[key] }) })
const params = [DEFAULT_PARAMS, { modelWeight: 0.8, recentWeight: 0.4, fatigue: false, absences: false }]
mkdirSync('../backend/tests/fixtures', { recursive: true })
writeFileSync('../backend/tests/fixtures/demo.json', JSON.stringify({ data, cases: params.map((p) => ({ params: p, results: data.matches.map((m) => evaluate(m, p)) })) }))
const all = data.matches.flatMap((m) => evaluate(m, DEFAULT_PARAMS).picks)
const val = all.filter((p) => p.ev >= 0.02)
console.log(`${data.matches.length} matchs, ${all.length} sélections, ${val.length} avec EV >= 2 %, ${val.filter((p) => p.confidence >= 55).length} avec confiance >= 55`)
console.log('EV max', Math.max(...all.map((p) => p.ev)).toFixed(3), 'suspects', all.filter((p) => p.suspect).length)
for (const m of data.matches) { const a = evaluate(m, DEFAULT_PARAMS); console.log(m.sport, m.home.name, '-', m.away.name, a.probs.home.toFixed(2), a.probs.draw.toFixed(2), a.probs.away.toFixed(2), a.expected.home.toFixed(2), a.expected.away.toFixed(2), m.totals!.line, a.picks.length) }
