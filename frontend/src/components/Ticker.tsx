import { Activity, Menu, RefreshCw } from 'lucide-react'
import type { Dataset } from '../engine/types.ts'
import { dateTime } from '../format.ts'

export interface Kpi { label: string; value: string; note: string; tone?: 'up' }

export function Ticker({ kpis, data, onMenu }: { kpis: Kpi[]; data: Dataset; onMenu: () => void }) {
  const age = (Date.now() - new Date(data.generatedAt).getTime()) / 36e5
  const stale = data.source === 'live' && age > 26
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-bg">
      <div className="flex flex-wrap items-stretch">
        <div className="flex h-16 items-center gap-2.5 px-4 lg:w-[272px] lg:border-r lg:border-line">
          <button onClick={onMenu} className="-ml-2 grid size-11 place-items-center text-mute hover:text-ink lg:hidden" aria-label="Ouvrir les filtres"><Menu size={20} /></button>
          <Activity size={20} className="text-up" aria-hidden />
          <h1 className="num text-[13px] leading-tight font-semibold">QUANT-SPORTS<br /><span className="font-normal text-mute">TERMINAL</span></h1>
        </div>
        <dl className="order-3 grid w-full grid-cols-2 border-t border-line md:grid-cols-4 lg:order-none lg:w-auto lg:flex-1 lg:border-t-0">
          {kpis.map((k) => (
            <div key={k.label} className="border-r border-b border-line px-4 py-2 md:border-b-0">
              <dt className="truncate text-xs text-mute">{k.label}</dt>
              <dd className="flex items-baseline gap-2">
                <span className={`num text-lg leading-7 font-semibold ${k.tone === 'up' ? 'text-up' : ''}`}>{k.value}</span>
                <span className="truncate text-xs text-mute" title={k.note}>{k.note}</span>
              </dd>
            </div>
          ))}
        </dl>
        <div className="ml-auto flex flex-col justify-center px-4 text-right text-xs">
          <span className={data.source === 'demo' ? 'text-[#ff7d8e]' : stale ? 'text-[#ff7d8e]' : 'text-up'}>
            {data.source === 'demo' ? 'Démo · données simulées' : stale ? 'Données périmées' : 'Données réelles'}
          </span>
          <span className="num mt-0.5 inline-flex items-center justify-end gap-1.5 text-mute"><RefreshCw size={12} aria-hidden />{data.source === 'demo' ? 'aucune API' : dateTime(data.generatedAt)}</span>
        </div>
      </div>
    </header>
  )
}
