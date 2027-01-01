import { ArrowDown, ArrowUp, TriangleAlert } from 'lucide-react'
import type { Analysis, Match, Pick } from '../engine/types.ts'
import { alerts, dateTime, drift, isStrong, n, pc, signed } from '../format.ts'
import { Badge, Meter, ProbBar, Spark, SportIcon } from './ui.tsx'

export interface Row { match: Match; analysis: Analysis; pick: Pick; hits: number }
export type SortKey = 'start' | 'match' | 'odds' | 'pImplied' | 'p' | 'ev' | 'confidence'
export interface Sort { key: SortKey; desc: boolean }

const VAL: Record<SortKey, (r: Row) => number | string> = {
  start: (r) => r.match.start, match: (r) => r.match.home.name, odds: (r) => r.pick.odds,
  pImplied: (r) => r.pick.pImplied, p: (r) => r.pick.p, ev: (r) => r.pick.ev, confidence: (r) => r.pick.confidence,
}
export const sortRows = (rows: Row[], s: Sort) => [...rows].sort((a, b) => {
  const x = VAL[s.key](a), y = VAL[s.key](b)
  const c = typeof x === 'string' ? x.localeCompare(y as string, 'fr') : x - (y as number)
  return s.desc ? -c : c
})

function Alerts({ m, pick }: { m: Match; pick: Pick }) {
  const a = alerts(m)
  return (
    <>
      {a.out > 0 && <Badge tone="down" title="Joueurs absents">{a.out} abs.</Badge>}
      {a.doubt > 0 && <Badge tone="mute" title="Joueurs incertains">{a.doubt} incert.</Badge>}
      {a.b2b.map((x) => <Badge key={x} tone="down" title={`${x} joue pour le 2e soir de suite`}>B2B {x}</Badge>)}
      {pick.suspect && <Badge tone="down" title={pick.doubt === 'goalie' ? 'La value dépend du gardien titulaire' : 'Écart anormal avec le marché : vérifier compositions et blessures'}><TriangleAlert size={11} aria-hidden />{pick.doubt === 'goalie' ? 'Gardien à confirmer' : 'À vérifier'}</Badge>}
      {pick.mine && <Badge tone="info" title="Value calculée avec la cote que vous avez saisie">Ma cote</Badge>}
      {drift(pick.history) <= -0.06 && <Badge tone="info" title="La cote baisse depuis le début du suivi">Cote en baisse</Badge>}
    </>
  )
}

function Ev({ pick, big }: { pick: Pick; big?: boolean }) {
  return <span className={`num font-semibold ${big ? 'text-lg' : 'text-[15px]'} ${pick.suspect ? 'text-[#ff7d8e]' : pick.ev >= 0 ? 'text-up' : 'text-mute'}`}>{signed(pick.ev)}</span>
}

export function Grid({ rows, sort, setSort, onOpen, active }: { rows: Row[]; sort: Sort; setSort: (s: Sort) => void; onOpen: (r: Row) => void; active?: string }) {
  const head = (key: SortKey, label: string, title: string, right = true) => (
    <th scope="col" aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'} className={`p-0 font-normal ${right ? 'text-right' : 'text-left'}`}>
      <button title={title} onClick={() => setSort({ key, desc: sort.key === key ? !sort.desc : key !== 'start' && key !== 'match' })}
        className={`inline-flex h-9 items-center gap-1 px-3 text-xs ${sort.key === key ? 'text-ink' : 'text-mute hover:text-ink'}`}>
        {label}{sort.key === key && (sort.desc ? <ArrowDown size={12} aria-hidden /> : <ArrowUp size={12} aria-hidden />)}
      </button>
    </th>
  )
  return (
    <>
      <div className="hidden overflow-x-auto rounded-lg border border-line bg-card md:block">
        <table className="w-full min-w-[860px] border-collapse text-[13px]">
          <thead className="border-b border-line">
            <tr>
              {head('start', 'Coup d’envoi', 'Trier par horaire', false)}
              {head('match', 'Match', 'Trier par équipe', false)}
              <th scope="col" className="px-3 text-left text-xs font-normal text-mute">Sélection</th>
              {head('odds', 'Cote', 'Meilleure cote disponible')}
              {head('pImplied', 'Implicite', 'Probabilité implicite : 1 / cote')}
              {head('p', 'Algo', 'Probabilité retenue : modèle et marché combinés')}
              {head('ev', 'Value', 'EV = probabilité × cote − 1')}
              {head('confidence', 'Confiance', 'Probabilité, stabilité des données et accord avec le marché')}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const { match: m, pick: p, analysis: a } = r
              return (
                <tr key={p.id} onClick={() => onOpen(r)} className={`cursor-pointer border-b border-line/70 align-top last:border-0 hover:bg-raise ${active === m.id ? 'bg-raise' : ''}`}>
                  <td className="num px-3 py-2 text-xs whitespace-nowrap text-mute">{dateTime(m.start).replace(/ (\d\d:\d\d)$/, '').replace(',', '')}<br /><span className="text-[13px] text-ink">{dateTime(m.start).slice(-5)}</span></td>
                  <td className="px-3 py-2">
                    <button data-row onClick={(e) => { e.stopPropagation(); onOpen(r) }} className="flex items-center gap-2 text-left text-sm font-medium"><span className="text-mute"><SportIcon sport={m.sport} /></span>{m.home.name} – {m.away.name}</button>
                    <div className="num mt-1 flex w-[210px] items-center gap-2 text-xs text-mute" title="Modèle : domicile, nul, extérieur (%)"><span className="flex-1"><ProbBar probs={a.probs} /></span>{[a.probs.home, a.probs.draw, a.probs.away].filter((x) => x > 0).map((x) => n(x * 100)).join(' / ')}</div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-medium">{p.label}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-mute"><span className="mr-1">{p.detail}{r.hits > 1 && ` · ${r.hits - 1} autre${r.hits > 2 ? 's' : ''}`}</span><Alerts m={m} pick={p} /></div>
                  </td>
                  <td className="px-3 py-2 text-right"><span className="num text-[15px] font-semibold">{n(p.odds, 2)}</span><div className="flex justify-end"><Spark values={p.history.map((h) => h.o)} /></div></td>
                  <td className="num px-3 py-2 text-right text-mute">{pc(p.pImplied, 1)}</td>
                  <td className="num px-3 py-2 text-right">{pc(p.p, 1)}</td>
                  <td className="px-3 py-2 text-right"><Ev pick={p} /></td>
                  <td className="px-3 py-2 text-right"><span className="num">{n(p.confidence)} %</span><div className="mt-1.5 ml-auto w-16"><Meter value={p.confidence} strong={isStrong(p)} /></div></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <ul className="flex flex-col gap-2 md:hidden">
        {rows.map((r) => {
          const { match: m, pick: p } = r
          return (
            <li key={p.id}>
              <button onClick={() => onOpen(r)} className="w-full rounded-lg border border-line bg-card p-3 text-left">
                <div className="num flex items-center gap-2 text-xs text-mute"><SportIcon sport={m.sport} size={13} />{dateTime(m.start)}</div>
                <div className="mt-1 flex items-start justify-between gap-3">
                  <div className="min-w-0"><div className="font-medium">{m.home.name} – {m.away.name}</div><div className="mt-1 text-[13px]">{p.label} <span className="text-mute">· {p.detail}</span></div></div>
                  <div className="shrink-0 text-right"><Ev pick={p} big /><div className="num text-xs text-mute">cote {n(p.odds, 2)}</div></div>
                </div>
                <div className="num mt-2 flex items-center gap-3 text-xs text-mute"><span>Algo {pc(p.p)}</span><span>Confiance {n(p.confidence)} %</span><span className="flex-1"><Meter value={p.confidence} strong={isStrong(p)} /></span></div>
                <div className="mt-2 flex flex-wrap gap-1"><Alerts m={m} pick={p} /></div>
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}
