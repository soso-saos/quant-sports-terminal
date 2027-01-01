import { useRef, useState } from 'react'
import { RotateCcw, Upload, X } from 'lucide-react'
import type { Dataset, Kind, Params, Sport } from '../engine/types.ts'
import { SPORT, week } from '../format.ts'
import { parseDataset } from '../useData.ts'
import { SportIcon } from './ui.tsx'

export interface Filters { sport: Sport | 'all'; day: string; minConf: number; minEv: number; kinds: Kind[] }

const KINDS: [Kind, string][] = [['1N2', 'Vainqueur / 1N2'], ['OU', 'Over / Under'], ['PROP', 'Stats joueurs']]

function Slider({ id, label, value, min, max, step = 1, format, onChange, help }: {
  id: string; label: string; value: number; min: number; max: number; step?: number; format: (x: number) => string; onChange: (x: number) => void; help?: string
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <label htmlFor={id} className="text-[13px]">{label}</label>
        <output htmlFor={id} className="num text-[13px] font-semibold text-info-ink">{format(value)}</output>
      </div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))}
        style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} />
      {help && <p className="-mt-0.5 text-xs text-mute">{help}</p>}
    </div>
  )
}

function Toggle({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button role="switch" aria-checked={on} onClick={onClick} className="flex min-h-9 w-full items-center justify-between text-left text-[13px]">
      {label}
      <span className={`relative h-[18px] w-8 rounded-full border transition-colors ${on ? 'border-info bg-info' : 'border-line bg-raise'}`}>
        <span className={`absolute top-0.5 size-3 rounded-full bg-ink transition-[left] ${on ? 'left-4' : 'left-0.5'}`} />
      </span>
    </button>
  )
}

const chip = (on: boolean) => `flex min-h-9 items-center gap-2 rounded border px-2.5 text-[13px] transition-colors ${on ? 'border-info bg-info/15 text-ink' : 'border-line bg-card text-mute hover:text-ink'}`

export function Sidebar({ f, setF, k, setK, counts, open, onClose, onReset, onData }: {
  f: Filters; setF: (f: Filters) => void; k: Params; setK: (k: Params) => void; counts: Record<string, number>
  open: boolean; onClose: () => void; onReset: () => void; onData: (d: Dataset) => void
}) {
  const file = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState('')
  const load = async (x?: File) => {
    if (!x) return
    try { onData(parseDataset(JSON.parse(await x.text()))); setMsg('Fichier chargé.') } catch (e) { setMsg(e instanceof SyntaxError ? 'Ce fichier n’est pas un JSON valide.' : (e as Error).message) }
  }
  const days = week()
  return (
    <>
      {open && <div className="fixed inset-0 z-30 bg-black/60 lg:hidden" onClick={onClose} />}
      <aside aria-label="Filtres" className={`z-40 w-[272px] shrink-0 overflow-y-auto border-r border-line bg-bg px-4 pb-6 max-lg:fixed max-lg:inset-y-0 max-lg:left-0 lg:sticky lg:top-16 lg:h-[calc(100dvh-4rem)] ${open ? '' : 'max-lg:hidden'}`}>
        <div className="flex h-12 items-center justify-between">
          <h2 className="text-[15px] font-semibold">Filtres</h2>
          <div className="flex">
            <button onClick={onReset} className="flex h-9 items-center gap-1.5 px-2 text-xs text-mute hover:text-ink"><RotateCcw size={13} aria-hidden />Réinitialiser</button>
            <button onClick={onClose} aria-label="Fermer les filtres" className="grid size-9 place-items-center text-mute lg:hidden"><X size={18} /></button>
          </div>
        </div>

        <fieldset className="mb-5">
          <legend className="mb-2 text-xs text-mute">Sport</legend>
          <div className="grid grid-cols-2 gap-1.5">
            <button aria-pressed={f.sport === 'all'} onClick={() => setF({ ...f, sport: 'all' })} className={`${chip(f.sport === 'all')} col-span-2 justify-between`}>Tous les sports<span className="num text-xs">{counts.all ?? 0}</span></button>
            {(Object.keys(SPORT) as Sport[]).map((s) => (
              <button key={s} aria-pressed={f.sport === s} onClick={() => setF({ ...f, sport: s })} className={chip(f.sport === s)}>
                <SportIcon sport={s} />{SPORT[s]}<span className="num ml-auto text-xs">{counts[s] ?? 0}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="mb-5">
          <legend className="mb-2 text-xs text-mute">Jour (de 08:00 à 08:00)</legend>
          <div className="grid grid-cols-4 gap-1.5">
            <button aria-pressed={f.day === 'all'} onClick={() => setF({ ...f, day: 'all' })} className={`${chip(f.day === 'all')} justify-center px-0`}>7 j</button>
            {days.map((d) => (
              <button key={d.key} aria-pressed={f.day === d.key} onClick={() => setF({ ...f, day: d.key })} className={`${chip(f.day === d.key)} justify-center gap-1 px-0`}>{d.label}<span className="num text-xs">{d.num}</span></button>
            ))}
          </div>
        </fieldset>

        <fieldset className="mb-5">
          <legend className="mb-2 text-xs text-mute">Type de pari</legend>
          <div className="flex flex-col gap-1.5">
            {KINDS.map(([key, label]) => {
              const on = f.kinds.includes(key)
              return <button key={key} aria-pressed={on} onClick={() => setF({ ...f, kinds: on ? f.kinds.filter((x) => x !== key) : [...f.kinds, key] })} className={chip(on)}><span className={`size-2 rounded-full ${on ? 'bg-info' : 'bg-line'}`} />{label}</button>
            })}
          </div>
        </fieldset>

        <div className="mb-5 flex flex-col gap-3">
          <Slider id="conf" label="Confiance minimum" min={0} max={80} value={f.minConf} format={(x) => `${x} %`} onChange={(minConf) => setF({ ...f, minConf })} />
          <Slider id="ev" label="Value minimum (EV)" min={-10} max={15} step={0.5} value={f.minEv} format={(x) => `${x > 0 ? '+' : ''}${String(x).replace('.', ',').replace('-', '−')} %`} onChange={(minEv) => setF({ ...f, minEv })} />
        </div>

        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <h2 className="text-[15px] font-semibold">Réglages du moteur</h2>
          <Slider id="mw" label="Crédit donné au modèle" min={0} max={100} step={5} value={Math.round(k.modelWeight * 100)} format={(x) => `${x} %`} onChange={(x) => setK({ ...k, modelWeight: x / 100 })} help="Le reste va au marché. À 0 %, presque plus de value." />
          <Slider id="rw" label="Poids des 5 derniers matchs" min={0} max={100} step={5} value={Math.round(k.recentWeight * 100)} format={(x) => `${x} %`} onChange={(x) => setK({ ...k, recentWeight: x / 100 })} />
          <div>
            <Toggle on={k.fatigue} label="Fatigue et déplacements" onClick={() => setK({ ...k, fatigue: !k.fatigue })} />
            <Toggle on={k.absences} label="Blessures et absences" onClick={() => setK({ ...k, absences: !k.absences })} />
          </div>
        </div>

        <div className="mt-4 border-t border-line pt-4">
          <input ref={file} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { void load(e.target.files?.[0]); e.target.value = '' }} />
          <button onClick={() => file.current?.click()} className={`${chip(false)} w-full justify-center`}><Upload size={14} aria-hidden />Charger matches.json</button>
          <p role="status" className="mt-1.5 text-xs text-mute">{msg}</p>
        </div>
      </aside>
    </>
  )
}
