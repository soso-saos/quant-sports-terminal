import { useEffect, useRef, useState } from 'react'
import type { Dataset, ResultLine, Results as Data } from '../engine/types.ts'
import { BACKTEST as B, BACKTEST_NBA as N, CHANCES_CHECK as C } from '../data/backtest.ts'
import { dateTime, n, pc, signed, SPORT } from '../format.ts'
import { SportIcon } from './ui.tsx'

const units = (x: number) => `${x < 0 ? '−' : '+'}${n(Math.abs(x), 2)}`
const tone = (x: number) => (x > 0 ? 'text-up' : x < 0 ? 'text-[#ff7d8e]' : '')

function Card({ title, aside, children }: { title: string; aside?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-card p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><h2 className="text-[15px] font-semibold">{title}</h2>{aside && <p className="text-xs text-mute">{aside}</p>}</div>
      {children}
    </section>
  )
}

function Stat({ label, value, note, color = '' }: { label: string; value: string; note: string; color?: string }) {
  return <div><div className="text-xs text-mute">{label}</div><div className={`num text-2xl font-semibold ${color}`}>{value}</div><div className="text-xs text-mute">{note}</div></div>
}

/** Bénéfice cumulé, une mise de 1 par signal. */
function Curve({ points }: { points: Data['curve'] }) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(600)
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width))
    if (box.current) ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  const H = 220, L = 46, R = 14, T = 12, BT = 26
  const vs = points.map((p) => p.v)
  const hi = Math.max(1, ...vs), lo = Math.min(-1, ...vs)
  const x = (i: number) => L + (i / (points.length - 1)) * (w - L - R)
  const y = (v: number) => T + ((hi - v) / (hi - lo)) * (H - T - BT)
  const date = (i: number) => new Date(points[i].d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })
  const at = hover ?? points.length - 1
  const pick = (cx: number) => { const r = box.current!.getBoundingClientRect(); setHover(Math.max(0, Math.min(points.length - 1, Math.round(((cx - r.left - L) / (w - L - R)) * (points.length - 1))))) }
  return (
    <div ref={box} className="relative touch-pan-y" onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={() => setHover(null)}>
      <svg width={w} height={H} role="img" aria-label={`Bénéfice cumulé : ${units(vs[vs.length - 1])} mises`} className="block">
        {[hi, 0, lo].map((t) => <g key={t}><line x1={L} x2={w - R} y1={y(t)} y2={y(t)} className={t === 0 ? 'stroke-draw' : 'stroke-line'} /><text x={L - 8} y={y(t) + 4} textAnchor="end" className="num fill-mute text-xs">{t === 0 ? '0' : `${t < 0 ? '−' : '+'}${n(Math.abs(t), 1)}`}</text></g>)}
        <text x={L} y={H - 6} className="num fill-mute text-xs">{date(0)}</text><text x={w - R} y={H - 6} textAnchor="end" className="num fill-mute text-xs">{date(points.length - 1)}</text>
        {hover !== null && <line x1={x(at)} x2={x(at)} y1={T} y2={H - BT} className="stroke-mute" />}
        <polyline points={points.map((p, i) => `${x(i)},${y(p.v)}`).join(' ')} fill="none" strokeWidth="2" strokeLinejoin="round" className="stroke-info" />
        <circle cx={x(at)} cy={y(points[at].v)} r="4" strokeWidth="2" className="fill-info stroke-card" />
      </svg>
      {hover !== null && <div className="num pointer-events-none absolute top-1 rounded border border-line bg-bg px-2.5 py-1.5 text-xs" style={x(at) > w / 2 ? { right: w - x(at) + 10 } : { left: x(at) + 10 }}><span className="text-mute">{date(at)}</span> {units(points[at].v)} mises</div>}
    </div>
  )
}

const TH = ({ children, left }: { children: string; left?: boolean }) => <th scope="col" className={`pb-1.5 font-normal whitespace-nowrap ${left ? 'text-left' : 'pl-4 text-right'}`}>{children}</th>

function Live({ r }: { r: Data }) {
  const all = r.sports[0]
  const roi = (s: ResultLine) => s.profit / s.signals
  if (!all.signals) {
    return (
      <Card title="Résultats réels du site">
        <p className="font-medium">Aucun signal terminé pour l’instant</p>
        <p className="mt-1 max-w-2xl text-[13px] text-mute">{r.pending > 0 ? `${r.pending} signaux enregistrés attendent leur résultat. ` : ''}Chaque signal est noté avant le match, puis marqué gagné ou perdu au passage suivant du robot. Rien n’est modifié après coup.</p>
      </Card>
    )
  }
  const better = all.model !== null && all.market !== null && all.model < all.market
  return (
    <>
      <Card title="Résultats réels du site" aside={`${r.pending} signaux en attente de résultat`}>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Stat label="Bénéfice, 1 mise par signal" value={units(all.profit)} note={`${signed(roi(all))} par mise`} color={tone(all.profit)} />
          <Stat label="Signaux terminés" value={n(all.signals)} note={`${n(all.won)} gagnés`} />
          <Stat label="Réussite" value={pc(all.won / all.signals, 1)} note={`annoncée : ${pc(all.expected / all.signals, 1)}`} />
          <Stat label="Écart avec la dernière cote" value={all.clv === null ? '–' : signed(all.clv)} note="positif : mieux que le marché" />
        </div>
        <p className="mt-4 text-[13px]">{all.signals < 500 ? `Avec ${n(all.signals)} signaux, ce chiffre relève surtout du hasard. Il faut au moins 500 signaux pour commencer à conclure.` : all.profit > 0 ? 'Le bilan est positif. Comparez-le aussi au tableau ci-dessous : le modèle doit prédire mieux que le marché.' : 'Le bilan est négatif : ne misez pas sur ces signaux.'}</p>
        {r.curve.length > 1 && <div className="mt-4"><Curve points={r.curve} /></div>}
      </Card>
      <Card title="Par sport" aside="Erreur de prédiction : plus bas, c’est mieux">
        <div className="overflow-x-auto"><table className="w-full text-[13px]">
          <thead className="text-xs text-mute"><tr><TH left>Sport</TH><TH>Signaux</TH><TH>Réussite</TH><TH>Annoncée</TH><TH>Bénéfice</TH><TH>Dernière cote</TH><TH>Erreur modèle</TH><TH>Erreur marché</TH></tr></thead>
          <tbody>{r.sports.slice(1).filter((s) => s.n).map((s) => (
            <tr key={s.sport} className="num border-t border-line/70 text-right">
              <td className="py-2 text-left font-sans"><span className="inline-flex items-center gap-2"><SportIcon sport={s.sport as keyof typeof SPORT} />{SPORT[s.sport as keyof typeof SPORT]}</span></td>
              <td>{n(s.signals)}</td><td>{s.signals ? pc(s.won / s.signals, 1) : '–'}</td><td className="text-mute">{s.signals ? pc(s.expected / s.signals, 1) : '–'}</td>
              <td className={tone(s.profit)}>{s.signals ? units(s.profit) : '–'}</td><td>{s.clv === null ? '–' : signed(s.clv)}</td><td>{s.model === null ? '–' : n(s.model, 3)}</td><td>{s.market === null ? '–' : n(s.market, 3)}</td>
            </tr>
          ))}</tbody>
        </table></div>
        <p className="mt-3 text-xs text-mute">{better ? 'Pour l’instant, le modèle se trompe moins que les bookmakers.' : 'Pour l’instant, les bookmakers se trompent moins que le modèle.'} Calculé sur tous les pronostics, pas seulement les signaux. « Dernière cote » : écart entre la cote du signal et la dernière relevée avant le match. Un écart durablement positif est bon signe.</p>
      </Card>
    </>
  )
}

function Last({ r }: { r: Data }) {
  const [more, setMore] = useState(false)
  return (
      <Card title="Derniers signaux terminés">
        <div className="overflow-x-auto"><table className="w-full text-[13px]">
          <thead className="text-xs text-mute"><tr><TH left>Match</TH><TH left>Pari</TH><TH>Cote</TH><TH>Algo</TH><TH>Résultat</TH></tr></thead>
          <tbody>{(more ? r.last : r.last.slice(0, 15)).map((s, i) => (
            <tr key={i} className="border-t border-line/70 align-top">
              <td className="py-2 pr-3"><span className="font-medium">{s.title ?? 'Match'}</span><div className="num text-xs text-mute">{dateTime(s.start)}</div></td><td className="py-2 pr-3">{s.label}</td>
              <td className="num py-2 pl-4 text-right">{n(s.odds, 2)}</td><td className="num py-2 pl-4 text-right text-mute">{pc(s.p)}</td>
              <td className={`py-2 pl-4 text-right whitespace-nowrap ${s.won ? 'text-up' : 'text-[#ff7d8e]'}`}>{s.won ? 'Gagné' : 'Perdu'} <span className="num">{units(s.won ? s.odds - 1 : -1)}</span></td>
            </tr>
          ))}</tbody>
        </table></div>
        {!more && r.last.length > 15 && <button onClick={() => setMore(true)} className="mt-3 h-9 rounded border border-line bg-raise px-3 text-[13px] hover:border-info">Afficher les {r.last.length} derniers</button>}
      </Card>
  )
}

export function Results({ data }: { data: Dataset }) {
  return (
    <div className="flex flex-col gap-3">
      {data.results ? <Live r={data.results} /> : <Card title="Résultats réels du site"><p className="text-[13px] text-mute">Le bilan apparaît dès que le robot a collecté de vraies données.</p></Card>}
      <Card title="Les « Chances » sont-elles justes ?" aside="Matchs passés, favori de chaque match">
        <p className="max-w-3xl text-[13px]"><strong className="font-semibold">Oui, dans les quatre sports.</strong> Quand le site annonce 75 %, le favori gagne environ 75 fois sur 100. Mais le favori ne gagne pas toujours : {C.map((c, i) => <span key={c.sport}>{i > 0 && ', '}<span className="num">{pc(c.right)}</span> des matchs en {c.sport === 'Football' ? 'foot' : c.sport === 'Tennis' ? 'tennis' : c.sport}</span>)}. Le reste est une part de hasard que personne ne sait prévoir.</p>
        <div className="mt-5 grid gap-x-10 gap-y-6 md:grid-cols-2">
          {C.map((c) => <div key={c.sport}><h3 className="mb-2 text-[13px] font-semibold">{c.sport}</h3>
            <table className="w-full text-[13px]"><thead className="text-xs text-mute"><tr><TH left>Chances du favori</TH><TH>Annoncé</TH><TH>Arrivé</TH><TH>Matchs</TH></tr></thead>
              <tbody>{c.rows.map(([l, a, o, k]) => <tr key={l} className="num border-t border-line/70 text-right"><td className="py-1.5 text-left font-sans">{l}</td><td>{pc(a, 1)}</td><td>{pc(o, 1)}</td><td className="text-mute">{n(k)}</td></tr>)}</tbody></table></div>)}
        </div>
        <p className="mt-5 text-xs text-mute">NHL : 2011 à 2022, prolongation incluse, avec une version du modèle limitée aux buts. Tennis : 2010 à 2019, cotes des bookmakers seules. Ces deux vérifications sont donc moins complètes que celles du foot et de la NBA. Données : sportsbookreview-scraper (flancast90) et MLT (0xsimulacra).</p>
      </Card>
      <Card title="Test sur le passé : football" aside="5 championnats, août 2021 à septembre 2026">
        <p className="max-w-3xl text-[13px]">Le modèle a été rejoué sur <span className="num">{n(B.matches)}</span> matchs, avec les seules données connues avant chacun. <strong className="font-semibold">Ses probabilités sont justes, mais ses values ne rapportent pas :</strong> miser sur chaque signal aurait fait perdre <span className="num">{n(-B.roi * 100, 1)} %</span> des mises, même aux meilleures cotes du marché.</p>
        <div className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-4">
          <Stat label="Rendement des signaux" value={signed(B.roi)} note={`± ${n(B.margin * 100, 1)} points`} color="text-[#ff7d8e]" />
          <Stat label="Pari au hasard" value={signed(B.blind)} note="mêmes cotes" />
          <Stat label="Réussite des signaux" value={pc(B.hit, 1)} note={`annoncée : ${pc(B.expected, 1)}`} />
          <Stat label="Signaux « à vérifier »" value={signed(B.suspects.roi)} note={`${n(B.suspects.n)} paris`} color="text-[#ff7d8e]" />
        </div>
        <div className="mt-6 grid gap-x-10 gap-y-6 md:grid-cols-2">
          <div><h3 className="mb-2 text-[13px] font-semibold">Quand le modèle annonce…</h3>
            <table className="w-full text-[13px]"><thead className="text-xs text-mute"><tr><TH left>Annoncé</TH><TH>Arrivé en vrai</TH><TH>Prédictions</TH></tr></thead>
              <tbody>{B.calibration.map(([a, o, k]) => <tr key={a} className="num border-t border-line/70 text-right"><td className="py-1.5 text-left">{pc(a, 1)}</td><td>{pc(o, 1)}</td><td className="text-mute">{n(k)}</td></tr>)}</tbody></table></div>
          <div><h3 className="mb-2 text-[13px] font-semibold">Rendement des signaux par saison</h3>
            <table className="w-full text-[13px]"><thead className="text-xs text-mute"><tr><TH left>Saison</TH><TH>Rendement</TH><TH>Signaux</TH></tr></thead>
              <tbody>{B.seasons.map(([s, k, v]) => <tr key={s} className="num border-t border-line/70 text-right"><td className="py-1.5 text-left">{s}</td><td className="text-[#ff7d8e]">{signed(v)}</td><td className="text-mute">{n(k)}</td></tr>)}</tbody></table>
            <p className="mt-3 text-xs text-mute">Erreur de prédiction (plus bas, c’est mieux) : ancien modèle <span className="num">{n(B.brier.old, 3)}</span>, modèle actuel <span className="num">{n(B.brier.model, 3)}</span>, bookmakers <span className="num">{n(B.brier.market, 3)}</span>.</p></div>
        </div>
        <div className="mt-6 max-w-3xl">
          <h3 className="mb-2 text-[13px] font-semibold">Vaut-il mieux écouter le modèle ou les bookmakers ?</h3>
          <div className="overflow-x-auto"><table className="w-full text-[13px]"><thead className="text-xs text-mute"><tr><TH left>Poids du modèle</TH><TH>Erreur</TH><TH>2021-2024</TH><TH>2024-2026</TH><TH>Signaux</TH></tr></thead>
            <tbody>{B.weights.map(([w, e, a, b, k]) => <tr key={w} className="num border-t border-line/70 text-right"><td className="py-1.5 text-left">{pc(w)}{w === 0.5 && <span className="font-sans text-mute"> (réglage du site)</span>}</td><td>{n(e, 3)}</td><td className={tone(a)}>{signed(a)}</td><td className={tone(b)}>{signed(b)}</td><td className="text-mute">{n(k)}</td></tr>)}</tbody></table></div>
          <p className="mt-2 text-xs text-mute">Les bookmakers seuls se trompent le moins. Aucun réglage n’a rapporté sur les deux périodes : le site garde donc 50 %, et les signaux football ne sont pas prouvés.</p>
        </div>
        <p className="mt-5 text-xs text-mute">Données : Club Football Match Data (xgabora), licence MIT.</p>
      </Card>
      <Card title="Test sur le passé : NBA" aside="Vainqueur du match, octobre 2021 à janvier 2026">
        <p className="max-w-3xl text-[13px]">Le modèle a été rejoué sur <span className="num">{n(N.matches)}</span> matchs qui n’ont pas servi à le régler. <strong className="font-semibold">Il annonce des chances réalistes, mais les bookmakers restent meilleurs :</strong> ses signaux auraient fait perdre <span className="num">{n(-N.roi * 100, 1)} %</span> des mises, avec une marge d’erreur de <span className="num">± {n(N.margin * 100, 1)}</span> points. Aucun gain n’est donc prouvé.</p>
        <div className="mt-5 grid gap-x-10 gap-y-6 md:grid-cols-2">
          <div><h3 className="mb-2 text-[13px] font-semibold">Quand le modèle annonce…</h3>
            <table className="w-full text-[13px]"><thead className="text-xs text-mute"><tr><TH left>Annoncé</TH><TH>Arrivé en vrai</TH><TH>Matchs</TH></tr></thead>
              <tbody>{N.calibration.map(([a, o, k]) => <tr key={a} className="num border-t border-line/70 text-right"><td className="py-1.5 text-left">{pc(a, 1)}</td><td>{pc(o, 1)}</td><td className="text-mute">{n(k)}</td></tr>)}</tbody></table></div>
          <div><h3 className="mb-2 text-[13px] font-semibold">Gros favoris ({n(N.favourites.n)} matchs)</h3>
            <table className="w-full text-[13px]"><thead className="text-xs text-mute"><tr><TH left>Chances de gagner</TH><TH>Moyenne</TH></tr></thead>
              <tbody>{([['Ancien modèle', N.favourites.old], ['Modèle actuel', N.favourites.model], ['Bookmakers', N.favourites.market], ['Arrivé en vrai', N.favourites.real]] as [string, number][]).map(([l, v]) => <tr key={l} className="border-t border-line/70"><td className="py-1.5">{l}</td><td className="num text-right">{pc(v, 1)}</td></tr>)}</tbody></table>
            <p className="mt-3 text-xs text-mute">Erreur de prédiction (plus bas, c’est mieux) : ancien modèle <span className="num">{n(N.brier.old, 3)}</span>, modèle actuel <span className="num">{n(N.brier.model, 3)}</span>, bookmakers <span className="num">{n(N.brier.market, 3)}</span>.</p></div>
        </div>
        <p className="mt-5 text-xs text-mute">Test sans les blessures, absentes des données, et avec un seul bookmaker par match. Données : NBA-Machine-Learning-Sports-Betting (kyleskom). Les signaux NHL et tennis n’ont pas été testés ainsi : seuls les résultats réels permettront d’en juger.</p>
      </Card>
      {data.results && data.results.last.length > 0 && <Last r={data.results} />}
    </div>
  )
}
