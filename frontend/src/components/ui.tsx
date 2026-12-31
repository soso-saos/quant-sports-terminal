import type { ReactNode } from 'react'
import { Basketball, Goal, HockeyStick, TennisBall } from 'lucide-react'
import type { Game, Sport } from '../engine/types.ts'

export function SportIcon({ sport, size = 15 }: { sport: Sport; size?: number }) {
  const I = { foot: Goal, tennis: TennisBall, nba: Basketball, nhl: HockeyStick }[sport]
  return <I size={size} strokeWidth={1.75} aria-hidden className="shrink-0" />
}

export function Badge({ tone, children, title }: { tone: 'up' | 'down' | 'info' | 'mute'; children: ReactNode; title?: string }) {
  const c = {
    up: 'border-up/40 bg-up/10 text-up', down: 'border-down/40 bg-down/10 text-[#ff7d8e]',
    info: 'border-info/50 bg-info/10 text-info-ink', mute: 'border-line bg-raise text-mute',
  }[tone]
  return <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 py-px text-xs ${c}`}>{children}</span>
}

export function Meter({ value, strong }: { value: number; strong?: boolean }) {
  return (
    <div className="h-1 w-full overflow-hidden rounded-full bg-line">
      <div className={`h-full rounded-full ${strong ? 'bg-up' : 'bg-info'}`} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  )
}

/** Répartition 1 / N / 2 : domicile en bleu, nul en gris, extérieur en orange. */
export function ProbBar({ probs }: { probs: { home: number; draw: number; away: number } }) {
  const parts = [['home', 'bg-info'], ['draw', 'bg-draw'], ['away', 'bg-away']] as const
  return (
    <div className="flex h-1.5 w-full gap-0.5" aria-hidden>
      {parts.map(([k, c]) => probs[k] > 0 && <div key={k} className={`rounded-[2px] ${c}`} style={{ width: `${probs[k] * 100}%` }} />)}
    </div>
  )
}

export function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 44 + 1},${15 - ((v - lo) / span) * 13}`).join(' ')
  const down = values[values.length - 1] < values[0]
  return <svg width="46" height="16" aria-hidden><polyline points={pts} fill="none" strokeWidth="1.5" strokeLinejoin="round" className={down ? 'stroke-info-ink' : 'stroke-draw'} /></svg>
}

const RES = { W: ['V', 'bg-up/15 text-up'], D: ['N', 'bg-raise text-mute'], L: ['D', 'bg-down/15 text-[#ff7d8e]'] } as const
export function FormDots({ form }: { form: Game[] }) {
  return (
    <span className="inline-flex gap-0.5" title="5 derniers matchs, du plus récent au plus ancien">
      {form.slice(0, 5).map((g, i) => <span key={i} className={`num grid size-5 place-items-center rounded-[3px] text-xs ${RES[g.res][1]}`}>{RES[g.res][0]}</span>)}
    </span>
  )
}

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-line py-5 first:border-t-0 first:pt-0">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-[15px] font-semibold">{title}</h3>
        {aside && <div className="text-xs text-mute">{aside}</div>}
      </div>
      {children}
    </section>
  )
}
