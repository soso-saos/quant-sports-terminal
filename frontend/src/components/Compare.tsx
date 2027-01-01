import { useState } from 'react'
import type { Analysis, Match, SideKey } from '../engine/types.ts'
import { dateTime, n, pc } from '../format.ts'
import { SportIcon } from './ui.tsx'
import { dayLabel, type Listed } from './Chances.tsx'

interface Duel { m: Match; a: Analysis; fav: SideKey; model: number; market: number; gap: number; split: boolean }

/** Le favori des bookmakers, vu par le modèle et par les bookmakers. */
function duel(m: Match, a: Analysis): Duel | null {
  const get = (o: SideKey) => a.picks.find((p) => p.kind === '1N2' && p.id.endsWith(`:${o}`))
  const h = get('home'), w = get('away')
  if (!h || !w) return null
  const fav: SideKey = h.pMarket >= w.pMarket ? 'home' : 'away'
  const [f, o] = fav === 'home' ? [h, w] : [w, h]
  return { m, a, fav, model: f.pModel, market: f.pMarket, gap: f.pModel - f.pMarket, split: o.pModel > f.pModel }
}

function verdict(d: Duel): [string, string] {
  const pts = Math.round(Math.abs(d.gap) * 100)
  if (d.split) return ['Pas le même favori', 'text-[#ff7d8e]']
  if (pts < 5) return ['D’accord', 'text-up']
  return [`${pts} points d’écart`, pts < 10 ? 'text-info-ink' : 'text-[#ff7d8e]']
}

function Bar({ label, p, color }: { label: string; p: number; color: string }) {
  return (
    <span className="flex items-center gap-2 text-xs">
      <span className="w-[76px] shrink-0 text-mute">{label}</span>
      <span className="h-2 flex-1"><span className={`block h-2 rounded-r-[4px] ${color}`} style={{ width: `${Math.max(1, p * 100)}%` }} /></span>
      <span className="num w-10 text-right text-[13px] font-semibold">{pc(p)}</span>
    </span>
  )
}

/** Modèle et bookmakers côte à côte. */
export function Compare({ items, onOpen, active }: { items: Listed[]; onOpen: (m: Match, pick: string) => void; active?: string }) {
  const [top, setTop] = useState(false)
  const all = items.flatMap((x) => { const d = 'match' in x ? duel(x.match, x.analysis) : null; return d ? [d] : [] })
  const groups = new Map<string, Duel[]>()
  if (top) groups.set('Des plus gros écarts aux plus petits', [...all].sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap)))
  else for (const d of all) { const k = dayLabel(d.m.start); groups.set(k, [...(groups.get(k) ?? []), d]) }
  return (
    <>
      <div className="mb-3 inline-flex rounded border border-line bg-card p-0.5" role="group" aria-label="Classement">
        {([[false, 'Par heure'], [true, 'Plus gros écarts d’abord']] as const).map(([v, l]) => <button key={l} aria-pressed={top === v} onClick={() => setTop(v)} className={`h-9 rounded-[3px] px-3 text-[13px] ${top === v ? 'bg-raise text-ink' : 'text-mute hover:text-ink'}`}>{l}</button>)}
      </div>
      <div className="flex flex-col gap-4">
        {[...groups].filter(([, ds]) => ds.length).map(([title, ds]) => (
          <section key={title} className="overflow-hidden rounded-lg border border-line bg-card">
            <h2 className="flex items-baseline justify-between border-b border-line px-4 py-2.5 text-[15px] font-semibold">{title}<span className="num text-xs font-normal text-mute">{n(ds.length)} match{ds.length > 1 ? 's' : ''}</span></h2>
            <ul>
              {ds.map((d) => {
                const [tag, tone] = verdict(d)
                return (
                  <li key={d.m.id} className="border-b border-line/70 last:border-0">
                    <button data-row onClick={() => onOpen(d.m, `${d.m.id}:${d.fav}`)} className={`flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-raise ${active === d.m.id ? 'bg-raise' : ''}`}>
                      <span className="mt-0.5 text-mute"><SportIcon sport={d.m.sport} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-3">
                          <span className="min-w-0"><span className="block text-sm font-medium">{d.m.home.name} – {d.m.away.name}</span><span className="block text-xs text-mute">{d.m.league} · {dateTime(d.m.start)}</span></span>
                          <span className={`shrink-0 text-right text-xs ${tone}`}>{tag}</span>
                        </span>
                        <span className="mt-2 mb-1 block text-xs">Victoire de <span className="font-medium">{d.m[d.fav].name}</span>{d.m.h2h.draw && d.m.sport === 'nhl' && <span className="text-mute"> en 60 minutes</span>}</span>
                        <span className="flex flex-col gap-1"><Bar label="Mon modèle" p={d.model} color="bg-info" /><Bar label="Bookmakers" p={d.market} color="bg-draw" /></span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
      </div>
    </>
  )
}
