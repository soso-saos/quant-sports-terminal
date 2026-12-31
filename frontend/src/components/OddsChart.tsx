import { useEffect, useRef, useState } from 'react'
import { n, signed } from '../format.ts'

export interface Series { name: string; color: string; points: { t: string; o: number }[] }

/** Mouvement des cotes en % depuis l'ouverture du suivi : comparable quelle que soit la cote. */
export function OddsChart({ series }: { series: Series[] }) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(600)
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width))
    if (box.current) ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  const len = Math.min(...series.map((s) => s.points.length))
  if (len < 2) return <p className="text-[13px] text-mute">Il faut au moins deux relevés quotidiens pour tracer le mouvement. Le suivi démarre au premier lancement du script.</p>
  const H = 210, L = 46, R = 12, T = 10, B = 26
  const rel = series.map((s) => s.points.slice(-len).map((p) => p.o / s.points[s.points.length - len].o - 1))
  const max = Math.max(0.05, ...rel.flat().map(Math.abs)) * 1.1
  const x = (i: number) => L + (i / (len - 1)) * (w - L - R)
  const y = (v: number) => T + ((max - v) / (2 * max)) * (H - T - B)
  const step = max > 0.12 ? 0.1 : 0.05
  const ticks = [-step, 0, step].filter((t) => Math.abs(t) <= max)
  const date = (i: number) => new Date(series[0].points[series[0].points.length - len + i].t).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })
  const pick = (cx: number) => { const r = box.current!.getBoundingClientRect(); setHover(Math.max(0, Math.min(len - 1, Math.round(((cx - r.left - L) / (w - L - R)) * (len - 1))))) }
  const every = Math.ceil(len / Math.max(2, Math.floor(w / 80)))
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
        {series.map((s) => <span key={s.name} className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded" style={{ background: s.color }} />{s.name}</span>)}
      </div>
      <div ref={box} className="relative touch-pan-y" onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={() => setHover(null)}>
        <svg width={w} height={H} role="img" aria-label={`Variation des cotes sur ${len} relevés`} className="block">
          {ticks.map((t) => <g key={t}><line x1={L} x2={w - R} y1={y(t)} y2={y(t)} className={t === 0 ? 'stroke-draw' : 'stroke-line'} /><text x={L - 8} y={y(t) + 4} textAnchor="end" className="num fill-mute text-xs">{t === 0 ? '0 %' : signed(t, 0)}</text></g>)}
          {Array.from({ length: len }, (_, i) => (len - 1 - i) % every === 0 && <text key={i} x={x(i)} y={H - 6} textAnchor={i === len - 1 ? 'end' : 'middle'} className="num fill-mute text-xs">{date(i)}</text>)}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className="stroke-mute" />}
          {rel.map((v, i) => (
            <g key={series[i].name}>
              <polyline points={v.map((p, j) => `${x(j)},${y(p)}`).join(' ')} fill="none" stroke={series[i].color} strokeWidth="2" strokeLinejoin="round" />
              <circle cx={x(hover ?? len - 1)} cy={y(v[hover ?? len - 1])} r="4" fill={series[i].color} className="stroke-card" strokeWidth="2" />
            </g>
          ))}
        </svg>
        {hover !== null && (
          <div className="pointer-events-none absolute top-1 z-10 rounded border border-line bg-bg px-2.5 py-1.5 text-xs shadow-lg" style={x(hover) > w / 2 ? { right: w - x(hover) + 10 } : { left: x(hover) + 10 }}>
            <div className="num text-mute">{date(hover)}</div>
            {series.map((s, i) => <div key={s.name} className="flex items-center gap-2 whitespace-nowrap"><span className="size-2 rounded-full" style={{ background: s.color }} />{s.name}<span className="num ml-auto pl-3">{n(s.points[s.points.length - len + hover].o, 2)}</span><span className="num text-mute">{signed(rel[i][hover])}</span></div>)}
          </div>
        )}
      </div>
    </div>
  )
}
