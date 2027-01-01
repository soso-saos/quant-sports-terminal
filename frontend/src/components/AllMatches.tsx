import type { Analysis, Match, Upcoming } from '../engine/types.ts'
import { isSignal, n, pc, session, signed, time } from '../format.ts'
import { SportIcon } from './ui.tsx'

export type Listed = { start: string; match: Match; analysis: Analysis } | { start: string; later: Upcoming }

const dayLabel = (iso: string) => {
  const d = new Date(`${session(iso)}T12:00:00`)
  const s = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  return s[0].toUpperCase() + s.slice(1)
}

/** Tout le calendrier, avec ou sans pari à signaler. */
export function AllMatches({ items, onOpen, active }: { items: Listed[]; onOpen: (m: Match) => void; active?: string }) {
  const days = new Map<string, Listed[]>()
  for (const x of items) { const k = dayLabel(x.start); days.set(k, [...(days.get(k) ?? []), x]) }
  return (
    <div className="flex flex-col gap-4">
      {[...days].map(([day, xs]) => (
        <section key={day} className="overflow-hidden rounded-lg border border-line bg-card">
          <h2 className="flex items-baseline justify-between border-b border-line px-4 py-2.5 text-[15px] font-semibold">{day}<span className="num text-xs font-normal text-mute">{xs.length} match{xs.length > 1 ? 's' : ''}</span></h2>
          <ul>
            {xs.map((x) => {
              const open = 'match' in x
              const [sport, league, home, away] = open ? [x.match.sport, x.match.league, x.match.home.name, x.match.away.name] : [x.later.sport, x.later.league, x.later.home, x.later.away]
              const picks = open ? x.analysis.picks : []
              const best = picks.find(isSignal)
              const weak = picks.some((p) => p.ev >= 0.02)
              const fav = picks.filter((p) => p.kind === '1N2').sort((a, b) => b.p - a.p)[0]
              const body = (
                <>
                  <span className="num w-11 shrink-0 text-[13px]">{time(x.start)}{new Date(x.start).getHours() < 8 && <span className="block font-sans text-xs text-mute">nuit</span>}</span>
                  <span className="text-mute"><SportIcon sport={sport} /></span>
                  <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{home} – {away}</span>{fav && <span className="block text-[13px]"><span className="text-mute">Favori : </span>{fav.label} <span className="num font-semibold">{pc(fav.p)}</span></span>}<span className="block text-xs text-mute">{league}{best && <> · signal : {best.label} à <span className="num">{n(best.odds, 2)}</span></>}</span></span>
                  <span className="shrink-0 text-right text-xs">
                    {!open ? <span className="text-mute">Cotes pas encore ouvertes</span>
                      : best ? <span className="num text-[15px] font-semibold text-up">{signed(best.ev)}</span>
                        : picks.some((p) => p.suspect && p.ev >= 0.02) ? <span className="text-[#ff7d8e]">À vérifier</span>
                        : weak ? <span className="text-mute">Value peu fiable</span>
                          : <span className="text-mute">Pas de value</span>}
                  </span>
                </>
              )
              const cls = 'flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left'
              return (
                <li key={open ? x.match.id : `${sport}${x.start}${home}`} className="border-b border-line/70 last:border-0">
                  {open ? <button data-row onClick={() => onOpen(x.match)} className={`${cls} hover:bg-raise ${active === x.match.id ? 'bg-raise' : ''}`}>{body}</button> : <div className={cls}>{body}</div>}
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
