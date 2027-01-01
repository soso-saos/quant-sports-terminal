import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, ShieldAlert, X } from 'lucide-react'
import type { Analysis, Match, Params, Pick, Player, SideKey } from '../engine/types.ts'
import { chances } from '../chances.ts'
import { evaluate, statLabel } from '../engine/engine.ts'
import { mean } from '../engine/math.ts'
import { metricsFor } from '../metrics.ts'
import { dateTime, drift, isStrong, n, pc, signed } from '../format.ts'
import { Badge, FormDots, Meter, Section, SportIcon } from './ui.tsx'
import { OddsChart } from './OddsChart.tsx'
import { OddsInput } from './OddsInput.tsx'

/** Cotes saisies à la main, et la cote du site pour chaque sélection. */
interface Mine { mine: Record<string, number>; site: Record<string, number>; onOdds: (id: string, odds: number | null) => void }

const TABS = ['Synthèse', 'Face-à-face', 'Joueurs', 'Cotes'] as const
const COLOR = { home: '#2979ff', draw: '#7c869d', away: '#d07a1c' }

function PickTable({ picks, my }: { picks: Pick[]; my: Mine }) {
  // Tri sur la cote du site : les lignes ne bougent pas pendant la saisie.
  const value = (p: Pick) => p.p * my.site[p.id]
  if (!picks.length) return <p className="text-[13px] text-mute">Aucune cote disponible pour ce marché.</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead><tr className="text-right text-xs text-mute"><th className="pb-1.5 text-left font-normal">Sélection</th><th className="pl-3 font-normal">Cote</th><th className="pl-3 font-normal">Ma cote</th><th className="pl-3 font-normal max-sm:hidden">Implicite</th><th className="pl-3 font-normal max-sm:hidden">Modèle</th><th className="pl-3 font-normal">Algo</th><th className="pl-3 font-normal">Value</th><th className="pl-3 font-normal">Conf.</th></tr></thead>
        <tbody>
          {[...picks].sort((x, y) => value(y) - value(x)).map((p) => (
            <tr key={p.id} className="border-t border-line/70 text-right">
              <td className="py-2 pr-2 text-left"><span className="font-medium">{p.label}</span><div className="text-xs text-mute">{p.detail} · {p.book}</div></td>
              <td className="num pl-3">{n(my.site[p.id], 2)}</td><td className="py-1 pl-3"><OddsInput value={my.mine[p.id]} placeholder={my.site[p.id]} label={`Ma cote pour ${p.label}`} onChange={(x) => my.onOdds(p.id, x)} /></td><td className="num pl-3 text-mute max-sm:hidden">{pc(p.pImplied, 1)}</td><td className="num pl-3 text-mute max-sm:hidden">{pc(p.pModel, 1)}</td><td className="num pl-3">{pc(p.p, 1)}</td>
              <td className={`num pl-3 font-semibold ${p.suspect ? 'text-[#ff7d8e]' : p.ev >= 0 ? 'text-up' : 'text-mute'}`}>{signed(p.ev)}</td><td className="num pl-3">{n(p.confidence)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Summary({ m, a, pick, my }: { m: Match; a: Analysis; pick: Pick; my: Mine }) {
  const parts: [string, number, number][] = [['Probabilité', pick.parts.prob, 55], ['Stabilité des données', pick.parts.reliability, 25], ['Accord avec le marché', pick.parts.agreement, 20]]
  const outcomes = a.picks.filter((p) => p.kind === '1N2')
  const ch = chances(m, a)
  const order: ('home' | 'draw' | 'away')[] = m.sport === 'foot' || m.h2h.draw ? ['home', 'draw', 'away'] : ['home', 'away']
  return (
    <>
      <Section title={`${pick.label} à ${n(pick.odds, 2)}`} aside={`${pick.detail} · ${pick.book}`}>
        <div className="grid grid-cols-3 gap-3">
          <div><div className="text-xs text-mute">Value</div><div className={`num text-2xl font-semibold ${pick.suspect ? 'text-[#ff7d8e]' : pick.ev >= 0 ? 'text-up' : ''}`}>{signed(pick.ev)}</div></div>
          <div><div className="text-xs text-mute">Probabilité algo</div><div className="num text-2xl font-semibold">{pc(pick.p, 1)}</div></div>
          <div><div className="text-xs text-mute">Confiance</div><div className="num text-2xl font-semibold">{n(pick.confidence)} %</div></div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded border border-line bg-raise px-3 py-2.5 text-[13px]">
          <span className="font-medium">Cote de mon bookmaker</span>
          <OddsInput value={my.mine[pick.id]} placeholder={my.site[pick.id]} label="Cote de mon bookmaker" onChange={(x) => my.onOdds(pick.id, x)} />
          <span className="text-xs text-mute">{pick.ev >= 0 ? 'Value positive' : 'Pas de value'} à cette cote. Value nulle à <span className="num">{n(1 / pick.p, 2)}</span>.</span>
        </div>
        <p className="mt-2 text-xs text-mute">EV = {n(pick.p, 3)} × {n(pick.odds, 2)} − 1. La cote suppose {pc(pick.pImplied, 1)}, l’algo {pc(pick.p, 1)}.</p>
        {pick.suspect && <p className="mt-3 flex gap-2 rounded border border-down/40 bg-down/10 p-2.5 text-[13px]"><ShieldAlert size={16} className="mt-0.5 shrink-0 text-down" aria-hidden />{pick.doubt === 'goalie' ? `Cette value dépend du gardien. Si ${(['home', 'away'] as SideKey[]).filter((s) => !m[s].goalie?.confirmed && m[s].goalie?.alt).map((s) => `${m[s].goalie!.alt!.name} (${m[s].short})`).join(' ou ')} joue, elle fond ou disparaît. Attendez la confirmation du titulaire.` : 'Écart anormal avec le marché. Le plus souvent, il manque une information au modèle (composition, blessure, rotation).'}</p>}
        <div className="mt-4 grid gap-x-6 gap-y-2 sm:grid-cols-3">
          {parts.map(([l, v, max]) => <div key={l}><div className="flex justify-between text-xs"><span className="text-mute">{l}</span><span className="num">{n(v)}/{max}</span></div><div className="mt-1"><Meter value={(v / max) * 100} strong={isStrong(pick)} /></div></div>)}
        </div>
        {pick.parts.penalty > 0 && <p className="mt-2 text-xs text-mute">Pénalité d’incertitude (joueurs incertains, gardien non confirmé) : <span className="num">−{n(pick.parts.penalty)}</span></p>}
      </Section>

      <Section title="Répartition des probabilités" aside={`Projection : ${n(a.expected.home, m.sport === 'nba' ? 0 : 1)} – ${n(a.expected.away, m.sport === 'nba' ? 0 : 1)} ${a.expected.unit}`}>
        <div className="flex flex-col gap-3">
          {order.map((o) => {
            const p = outcomes.find((x) => x.id.endsWith(`:${o}`))
            const model = a.probs[o]
            const chance = ch?.probs[o]
            return (
              <div key={o} className="grid grid-cols-[minmax(0,120px)_minmax(0,1fr)] items-center gap-3">
                <span className="truncate text-[13px]">{o === 'draw' ? 'Match nul' : m[o].name}</span>
                <div className="flex flex-col gap-1">
                  {([...(chance ? [['Chances', chance, '#e6eaf2']] : []), ['Modèle', model, COLOR[o]], ...(p ? [['Marché', p.pMarket, '#4a5469'], ['Algo', p.p, '#4a5469']] : [])] as [string, number, string][]).map(([l, v, c]) => (
                    <div key={l} className={`flex items-center gap-2 text-xs ${l === 'Chances' ? 'font-semibold' : ''}`}><span className={`w-14 ${l === 'Chances' ? '' : 'text-mute'}`}>{l}</span><div className="flex-1"><div className="h-2 rounded-r-[4px]" style={{ width: `${Math.max(1, v * 100)}%`, background: c }} /></div><span className="num w-14 text-right">{pc(v, 1)}</span></div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
        {ch && <p className="mt-3 text-xs text-mute">« Chances » : 80 % bookmakers et 20 % modèle, plus juste que le modèle seul. « Algo » : moitié-moitié, utilisé pour chercher de la value.</p>}
      </Section>

      <Section title="Ce qui a pesé dans le calcul">
        {a.factors.length ? (
          <ul className="flex flex-col text-[13px]">
            {a.factors.map((f, i) => (
              <li key={i} className="flex items-center gap-2 border-t border-line/70 py-1.5 first:border-0">
                {f.good ? <ArrowUpRight size={15} className="shrink-0 text-up" aria-hidden /> : <ArrowDownRight size={15} className="shrink-0 text-down" aria-hidden />}
                <span className="num w-10 shrink-0 text-xs text-mute">{m[f.side].short}</span><span className="flex-1">{f.label}</span><span className="num text-right text-xs text-mute">{f.effect}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-[13px] text-mute">Aucun ajustement : la projection vient uniquement de la forme pondérée et de l’avantage du terrain.</p>}
      </Section>
      <Section title="Toutes les sélections du match" aside="Saisissez votre cote : la value se recalcule"><PickTable picks={a.picks} my={my} /></Section>
    </>
  )
}

function HeadToHead({ m, k }: { m: Match; k: Params }) {
  return (
    <Section title="Métriques avancées" aside={`5 derniers matchs : ${n(k.recentWeight * 100)} % · 10 précédents : ${n(100 - k.recentWeight * 100)} %`}>
      <div className="mb-3 flex items-center justify-between gap-3 text-[13px] font-medium">
        <span className="flex min-w-0 flex-wrap items-center gap-2"><span className="size-2.5 rounded-sm bg-info" />{m.home.name}<FormDots form={m.home.form} /></span>
        <span className="flex min-w-0 flex-wrap items-center justify-end gap-2"><FormDots form={m.away.form} />{m.away.name}<span className="size-2.5 rounded-sm bg-away" /></span>
      </div>
      {metricsFor(m, k.recentWeight).map((x) => {
        const max = Math.max(Math.abs(x.home), Math.abs(x.away)) || 1
        const lo = Math.min(x.home, x.away)
        // Barres amplifiées : on montre l'écart, pas la valeur absolue (55 % vs 57 % serait illisible).
        const w = (v: number) => (x.home === x.away ? 60 : 35 + 65 * Math.max(0, 1 - (max === lo ? 0 : (Math.max(x.home, x.away) - v) / (0.25 * max + 1e-9))))
        const tie = x.home === x.away || !!x.neutral
        const homeBetter = !tie && x.home > x.away !== !!x.low
        return (
          <div key={x.label} className="border-t border-line/70 py-2.5">
            <div className="grid grid-cols-[72px_minmax(0,1fr)_72px] items-baseline gap-2 text-center text-[13px]">
              <span className={`num text-left ${homeBetter ? 'font-semibold' : 'text-mute'}`}>{x.fmt(x.home)}</span>
              <span>{x.label} <span className="text-xs text-mute">{x.hint}</span></span>
              <span className={`num text-right ${!homeBetter && !tie ? 'font-semibold' : 'text-mute'}`}>{x.fmt(x.away)}</span>
            </div>
            <div className="mt-1.5 grid grid-cols-2 gap-1" aria-hidden>
              <div className="flex justify-end"><div className="h-1.5 rounded-l-[3px] bg-info" style={{ width: `${w(x.home)}%`, opacity: homeBetter || tie ? 1 : 0.45 }} /></div>
              <div><div className="h-1.5 rounded-r-[3px] bg-away" style={{ width: `${w(x.away)}%`, opacity: homeBetter ? 0.45 : 1 }} /></div>
            </div>
          </div>
        )
      })}
      <p className="mt-2 text-xs text-mute">La longueur des barres souligne l’écart entre les deux camps ; elle n’est pas proportionnelle à la valeur.</p>
    </Section>
  )
}

const STATUS = { ok: ['info', 'Disponible'], doubt: ['mute', 'Incertain'], out: ['down', 'Absent'] } as const

function PlayerRow({ p, m, side }: { p: Player; m: Match; side: SideKey }) {
  const stats = Object.entries(p.logs).filter(([, v]) => v.length)
  const main = stats[0]
  const line = main && m.props.find((x) => x.player === p.name && x.side === side && x.stat === main[0])?.line
  const last10 = main ? main[1].slice(0, 10).reverse() : []
  const top = Math.max(1, line ?? 0, ...last10)
  const unit = { foot: '% de l’équipe', nhl: '% des buts', nba: 'pts/100', tennis: 'pts au service' }[m.sport]
  const imp = m.sport === 'nba' ? p.impact.att + p.impact.def : (p.impact.att + p.impact.def) * 100
  return (
    <li className="border-t border-line/70 py-3 first:border-0">
      <div className="flex flex-wrap items-center gap-2 text-[13px]"><span className="text-sm font-medium">{p.name}</span><span className="text-mute">{p.role}</span><Badge tone={STATUS[p.status][0]}>{STATUS[p.status][1]}</Badge>
        {p.status !== 'ok' && imp > 0 && <span className="num ml-auto text-xs text-[#ff7d8e]">Impact −{n(imp * (p.status === 'doubt' ? 0.5 : 1), 1)} {unit}</span>}
      </div>
      {p.note && <p className="mt-0.5 text-xs text-mute">{p.note}</p>}
      {main && p.status !== 'out' && (
        <div className="mt-2 flex items-end gap-5">
          <div className="flex gap-5">
            {stats.slice(0, 3).map(([s, v]) => {
              const a5 = mean(v.slice(0, 5)), all = mean(v)
              return <div key={s}><div className="num text-base font-semibold">{n(a5, 1)}</div><div className="text-xs whitespace-nowrap text-mute">{statLabel(s)}</div><div className={`num text-xs whitespace-nowrap ${a5 > all * 1.08 ? 'text-up' : a5 < all * 0.92 ? 'text-[#ff7d8e]' : 'text-mute'}`}>{signed(all ? a5 / all - 1 : 0, 0)}</div></div>
            })}
          </div>
          <div className="ml-auto shrink-0">
            <div className="relative flex h-10 items-end gap-0.5" role="img" aria-label={`${statLabel(main[0])} sur les 10 derniers matchs : ${last10.join(', ')}`}>
              {last10.map((v, i) => <div key={i} title={`${v} ${statLabel(main[0])}`} className={`w-2.5 rounded-t-[3px] ${line !== undefined && v > line ? 'bg-info' : 'bg-draw/60'}`} style={{ height: `${Math.max(4, (v / top) * 100)}%` }} />)}
              {line !== undefined && <div className="absolute inset-x-0 border-t border-dashed border-ink/70" style={{ bottom: `${(line / top) * 100}%` }} />}
            </div>
            <div className="mt-1 text-right text-xs text-mute">10 derniers{line !== undefined && <> · ligne <span className="num">{n(line, 1)}</span></>}</div>
          </div>
        </div>
      )}
    </li>
  )
}

function Players({ m, a, my }: { m: Match; a: Analysis; my: Mine }) {
  const props = a.picks.filter((p) => p.kind === 'PROP')
  return (
    <>
      <Section title="Meilleurs paris joueurs"><PickTable picks={props.slice(0, 5)} my={my} /></Section>
      {(['home', 'away'] as SideKey[]).map((s) => (
        <Section key={s} title={m[s].name} aside="Moyenne des 5 derniers matchs, écart avec les 15 derniers">
          {m[s].goalie && <p className="mb-1 flex flex-wrap items-center gap-2 text-[13px]"><span className="font-medium">{m[s].goalie!.name}</span><span className="text-mute">Gardien · {n(m[s].goalie!.svPct * 100, 1)} % d’arrêts</span><Badge tone={m[s].goalie!.confirmed ? 'up' : 'mute'}>{m[s].goalie!.confirmed ? 'Titulaire confirmé' : 'Titulaire probable'}</Badge>{!m[s].goalie!.confirmed && m[s].goalie!.alt && <span className="text-mute">Sinon {m[s].goalie!.alt!.name}, {n(m[s].goalie!.alt!.svPct * 100, 1)} %</span>}</p>}
          {m[s].players.length ? <ul>{m[s].players.map((p) => <PlayerRow key={p.name} p={p} m={m} side={s} />)}</ul> : <p className="text-[13px] text-mute">Pas de statistiques individuelles pour ce camp.</p>}
        </Section>
      ))}
    </>
  )
}

function Odds({ m, a }: { m: Match; a: Analysis }) {
  const keys = (['home', 'draw', 'away'] as const).filter((x) => m.h2h[x])
  const moves = [...a.picks].filter((p) => p.history.length > 1).sort((x, y) => drift(x.history) - drift(y.history)).slice(0, 5)
  return (
    <>
      <Section title="Mouvement des cotes" aside="Variation depuis le premier relevé">
        <OddsChart series={keys.map((x) => ({ name: x === 'draw' ? 'Nul' : m[x].name, color: COLOR[x], points: m.h2h[x]!.history }))} />
      </Section>
      <Section title="Plus fortes baisses du match">
        {moves.length ? (
          <table className="w-full text-[13px]">
            <thead><tr className="text-right text-xs text-mute"><th className="pb-1.5 text-left font-normal">Sélection</th><th className="pl-3 font-normal">Ouverture</th><th className="pl-3 font-normal">Actuelle</th><th className="pl-3 font-normal">Écart</th></tr></thead>
            <tbody>{moves.map((p) => <tr key={p.id} className="border-t border-line/70 text-right"><td className="py-2 text-left">{p.label}<div className="text-xs text-mute">{p.detail}</div></td><td className="num text-mute">{n(p.history[0].o, 2)}</td><td className="num">{n(p.odds, 2)}</td><td className="num">{signed(drift(p.history))}</td></tr>)}</tbody>
          </table>
        ) : <p className="text-[13px] text-mute">Un seul relevé pour l’instant.</p>}
        <p className="mt-3 text-xs text-mute">Une cote qui baisse signale que l’argent entre sur cette issue. Si vous avez pris une cote plus haute que celle du coup d’envoi, vous avez battu le marché : c’est l’un des meilleurs indicateurs de compétence à long terme.</p>
      </Section>
    </>
  )
}

export function Drawer({ m, a, pick, k, mine, onOdds, onClose }: { m: Match; a: Analysis; pick: Pick; k: Params; mine: Record<string, number>; onOdds: Mine['onOdds']; onClose: () => void }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Synthèse')
  const site = useMemo(() => Object.fromEntries(evaluate(m, k).picks.map((p) => [p.id, p.odds])), [m, k])
  const my = { mine, site, onOdds }
  const root = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    root.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key !== 'Tab' || !root.current) return
      const els = root.current.querySelectorAll<HTMLElement>('button, input')
      const first = els[0], last = els[els.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === root.current)) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', key)
    document.documentElement.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', key); document.documentElement.style.overflow = ''; prev?.focus() }
  }, [onClose])
  useEffect(() => { scroller.current?.scrollTo(0, 0) }, [tab])
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div ref={root} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`${m.home.name} – ${m.away.name}`} className="drawer relative flex w-full max-w-[720px] flex-col border-l border-line bg-card outline-none">
        <div className="border-b border-line px-5 pt-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-mute"><SportIcon sport={m.sport} size={13} />{m.league}<span className="num">{dateTime(m.start)}</span></div>
              <h2 className="mt-1 text-xl font-semibold">{m.home.name} – {m.away.name}</h2>
            </div>
            <button onClick={onClose} aria-label="Fermer la fiche" className="-mt-1 -mr-2 grid size-11 shrink-0 place-items-center rounded text-mute hover:bg-raise hover:text-ink"><X size={20} /></button>
          </div>
          <div role="tablist" className="-mx-1 mt-2 flex overflow-x-auto">
            {TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`h-11 shrink-0 border-b-2 px-3 text-[13px] ${tab === t ? 'border-info text-ink' : 'border-transparent text-mute hover:text-ink'}`}>{t}</button>)}
          </div>
        </div>
        <div ref={scroller} role="tabpanel" aria-label={tab} className="flex-1 overflow-y-auto p-5">
          {m.warnings?.map((w) => <p key={w} className="mb-3 rounded border border-line bg-raise p-2.5 text-[13px]">{w}</p>)}
          {tab === 'Synthèse' && <Summary m={m} a={a} pick={pick} my={my} />}
          {tab === 'Face-à-face' && <HeadToHead m={m} k={k} />}
          {tab === 'Joueurs' && <Players m={m} a={a} my={my} />}
          {tab === 'Cotes' && <Odds m={m} a={a} />}
        </div>
      </div>
    </div>
  )
}
