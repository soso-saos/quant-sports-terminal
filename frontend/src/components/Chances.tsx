import { useState } from 'react'
import type { Analysis, Match, Upcoming } from '../engine/types.ts'
import { chances } from '../chances.ts'
import { alerts, dateTime, n, pc, session, time } from '../format.ts'
import { ProbBar, SportIcon } from './ui.tsx'

export type Listed = { start: string; match: Match; analysis: Analysis } | { start: string; later: Upcoming }

export const dayLabel = (iso: string) => {
  const d = new Date(`${session(iso)}T12:00:00`)
  const s = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  return s[0].toUpperCase() + s.slice(1)
}
/** Seuils sur la valeur affichée, arrondie. */
const level = (p: number) => (p >= 0.695 ? ['Favori net', 'text-up'] : p >= 0.545 ? ['Favori', 'text-info-ink'] : ['Match ouvert', 'text-mute'])

function Row({ x, hour, active, onOpen }: { x: Listed; hour: boolean; active: boolean; onOpen: (m: Match, pick: string) => void }) {
  const when = hour
    ? <span className="num w-11 shrink-0 text-[13px]">{time(x.start)}{new Date(x.start).getHours() < 8 && <span className="block font-sans text-xs text-mute">nuit</span>}</span>
    : null
  if ('later' in x) {
    const g = x.later
    return (
      <div className="flex min-h-14 items-center gap-3 px-4 py-2.5">
        {when}<span className="text-mute"><SportIcon sport={g.sport} /></span>
        <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{g.home} – {g.away}</span><span className="block text-xs text-mute">{g.league} · chances calculées dès l’ouverture des cotes</span></span>
      </div>
    )
  }
  const { match: m, analysis: a } = x
  const c = chances(m, a)
  if (!c) return null
  const p = c.probs[c.fav]
  const [tag, tone] = level(p)
  const al = alerts(m)
  const goalie = m.sport === 'nhl' && [m.home, m.away].some((s) => !s.goalie?.confirmed)
  const notes = [al.doubt > 0 && `${al.doubt} joueur${al.doubt > 1 ? 's' : ''} incertain${al.doubt > 1 ? 's' : ''}`, goalie && 'gardien à confirmer'].filter(Boolean)
  return (
    <button data-row onClick={() => onOpen(m, `${m.id}:${c.fav}`)} className={`flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-raise ${active ? 'bg-raise' : ''}`}>
      {when}
      <span className="mt-0.5 text-mute"><SportIcon sport={m.sport} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0"><span className="block text-sm font-medium">{m.home.name} – {m.away.name}</span><span className="block text-xs text-mute">{m.league}{!hour && <> · {dateTime(m.start)}</>}</span></span>
          <span className="shrink-0 text-right"><span className="num block text-lg leading-6 font-semibold">{pc(p)}</span><span className={`block text-xs ${tone}`}>{tag}</span></span>
        </span>
        <span className="mt-2 block"><ProbBar probs={c.probs} /></span>
        <span className="mt-1.5 flex flex-wrap justify-between gap-x-4 text-xs">
          {(['home', 'draw', 'away'] as const).filter((o) => c.probs[o] > 0).map((o) => <span key={o} className={o === c.fav ? 'font-medium text-ink' : 'text-mute'}>{o === 'draw' ? 'Nul' : m[o].name} <span className="num">{pc(c.probs[o])}</span></span>)}
        </span>
        <span className="mt-1.5 block text-xs text-mute">
          {c.safe && <>{m[c.fav].name} {m.sport === 'nhl' ? 'gagne, ' : ''}{c.safe.label} : <span className="num text-ink">{pc(c.safe.p)}</span>{c.total && ' · '}</>}
          {c.total && <>{c.total.label} : <span className="num text-ink">{pc(c.total.p)}</span></>}
        </span>
        {notes.length > 0 && <span className="mt-0.5 block text-xs text-mute">À surveiller : {notes.join(', ')}</span>}
      </span>
    </button>
  )
}

/** Tout le calendrier, avec les chances de chaque équipe. Aucune notion de value ici. */
export function Chances({ items, onOpen, active }: { items: Listed[]; onOpen: (m: Match, pick: string) => void; active?: string }) {
  const [top, setTop] = useState(false)
  const fav = (x: Listed) => { const c = 'match' in x ? chances(x.match, x.analysis) : null; return c ? c.probs[c.fav] : 0 }
  const groups = new Map<string, Listed[]>()
  if (top) groups.set('Du plus probable au plus ouvert', items.filter((x) => fav(x) > 0).sort((a, b) => fav(b) - fav(a)))
  else for (const x of items) { const k = dayLabel(x.start); groups.set(k, [...(groups.get(k) ?? []), x]) }
  return (
    <>
      <div className="mb-3 inline-flex rounded border border-line bg-card p-0.5" role="group" aria-label="Classement">
        {([[false, 'Par heure'], [true, 'Plus probables d’abord']] as const).map(([v, l]) => <button key={l} aria-pressed={top === v} onClick={() => setTop(v)} className={`h-9 rounded-[3px] px-3 text-[13px] ${top === v ? 'bg-raise text-ink' : 'text-mute hover:text-ink'}`}>{l}</button>)}
      </div>
      <div className="flex flex-col gap-4">
        {[...groups].filter(([, xs]) => xs.length).map(([title, xs]) => (
          <section key={title} className="overflow-hidden rounded-lg border border-line bg-card">
            <h2 className="flex items-baseline justify-between border-b border-line px-4 py-2.5 text-[15px] font-semibold">{title}<span className="num text-xs font-normal text-mute">{n(xs.length)} match{xs.length > 1 ? 's' : ''}</span></h2>
            <ul>{xs.map((x) => { const id = 'match' in x ? x.match.id : `${x.later.sport}${x.start}${x.later.home}`; return <li key={id} className="border-b border-line/70 last:border-0"><Row x={x} hour={!top} active={active === id} onOpen={onOpen} /></li> })}</ul>
          </section>
        ))}
      </div>
    </>
  )
}
