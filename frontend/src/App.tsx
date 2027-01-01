import { useCallback, useEffect, useMemo, useState } from 'react'
import { Info, Search } from 'lucide-react'
import type { Params, Pick } from './engine/types.ts'
import { DEFAULT_PARAMS, evaluate, withMyOdds } from './engine/engine.ts'
import { mean } from './engine/math.ts'
import { n, pc, session, signed, week } from './format.ts'
import { useData } from './useData.ts'
import { BACKTEST, BACKTEST_NBA, DISAGREE } from './data/backtest.ts'
import { chances } from './chances.ts'
import { Chances, type Listed } from './components/Chances.tsx'
import { Compare } from './components/Compare.tsx'
import { Drawer } from './components/Drawer.tsx'
import { Grid, sortRows, type Row, type Sort } from './components/Grid.tsx'
import { Results } from './components/Results.tsx'
import { Sidebar, type Filters } from './components/Sidebar.tsx'
import { Ticker, type Kpi } from './components/Ticker.tsx'

const DEFAULT_FILTERS: Filters = { sport: 'all', day: 'all', minConf: 45, minEv: 2, kinds: ['1N2', 'OU', 'PROP'] }
type Rank = 'ev' | 'p' | 'confidence'
const RANKS: [Rank, string][] = [['ev', 'Value'], ['p', 'Probabilité'], ['confidence', 'Confiance']]

type View = 'chances' | 'compare' | 'signals' | 'check' | 'results'
const VIEWS: [View, string][] = [['chances', 'Chances'], ['compare', 'Comparer'], ['signals', 'Signaux'], ['check', 'À vérifier'], ['results', 'Résultats']]

const KEY = 'qst-settings-v2'
const KEY_ODDS = 'qst-mes-cotes-v1'
function restoreOdds(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(KEY_ODDS) ?? '{}') } catch { return {} }
}
interface Saved { f: Filters; k: Params; rank: Rank; all: boolean }
function restore(): Saved {
  const base = { f: DEFAULT_FILTERS, k: DEFAULT_PARAMS, rank: 'ev' as Rank, all: false }
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    const f = { ...base.f, ...s.f }
    // Un jour mémorisé n'a plus de sens la semaine suivante.
    if (!week().some((d) => d.key === f.day)) f.day = 'all'
    return { f, k: { ...base.k, ...s.k }, rank: s.rank ?? base.rank, all: !!s.all }
  } catch { return base }
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="mb-3 flex gap-2.5 rounded-lg border border-line bg-card px-3.5 py-2.5 text-[13px] text-mute"><Info size={16} className="mt-0.5 shrink-0 text-info-ink" aria-hidden /><span>{children}</span></p>
}

export default function App() {
  const [data, setData, loading] = useData()
  const [init] = useState(restore)
  const [f, setF] = useState(init.f)
  const [k, setK] = useState(init.k)
  const [rank, setRank] = useState(init.rank)
  const [all, setAll] = useState(init.all)
  const [sort, setSort] = useState<Sort>({ key: init.rank, desc: true })
  const [q, setQ] = useState('')
  const [menu, setMenu] = useState(false)
  const [open, setOpen] = useState<{ match: string; pick: string } | null>(null)
  const [view, setView] = useState<View>('chances')
  const [mine, setMine] = useState(restoreOdds)
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t) }, [])

  const setMyOdds = useCallback((id: string, odds: number | null) => setMine((prev) => {
    const live = new Set(data.matches.map((m) => m.id))
    // On oublie au passage les cotes de matchs qui ne sont plus au programme.
    const next = Object.fromEntries(Object.entries(prev).filter(([k]) => k !== id && live.has(k.split(':')[0])))
    if (odds) next[id] = odds
    try { localStorage.setItem(KEY_ODDS, JSON.stringify(next)) } catch { /* stockage indisponible */ }
    return next
  }), [data])

  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ f, k, rank, all })) } catch { /* stockage indisponible */ } }, [f, k, rank, all])

  // Le moteur ne tourne que si les données ou ses réglages changent ; les filtres, eux, sont instantanés.
  const computed = useMemo(() => data.matches.map((match) => ({ match, analysis: evaluate(match, k) })), [data, k])
  // Un match commencé disparaît : sa cote n'est plus valable.
  const analysed = useMemo(() => computed.filter((x) => Date.parse(x.match.start) > now).map((x) => ({ ...x, analysis: withMyOdds(x.analysis, mine) })), [computed, mine, now])

  const { rows, counts, scope, listed, checks } = useMemo(() => {
    const days = new Set(week().map((d) => d.key))
    const text = q.trim().toLocaleLowerCase('fr')
    const pass = (p: Pick) => f.kinds.includes(p.kind) && p.confidence >= f.minConf && p.ev * 100 >= f.minEv
    const onDay = (start: string) => { const s = session(start); return f.day === 'all' ? days.has(s) : s === f.day }
    const inDay = analysed.filter(({ match: m }) => {
      if (!onDay(m.start)) return false
      return !text || [m.home.name, m.away.name, m.league, ...m.home.players.map((p) => p.name), ...m.away.players.map((p) => p.name)].some((x) => x.toLocaleLowerCase('fr').includes(text))
    })
    const later = (data.upcoming ?? []).filter((g) => Date.parse(g.start) > now && onDay(g.start) && (!text || `${g.home} ${g.away} ${g.league}`.toLocaleLowerCase('fr').includes(text)))
    const list = view === 'chances' || view === 'compare'
    const keep = (sus: boolean) => inDay.map((x) => ({ ...x, picks: x.analysis.picks.filter((p) => p.suspect === sus && pass(p)).sort((a, b) => b[rank] - a[rank]) }))
    const ok = (s: string) => f.sport === 'all' || s === f.sport
    const hits = keep(view === 'check')
    const counts: Record<string, number> = { all: 0 }
    const add = (s: string, x: number) => { counts[s] = (counts[s] ?? 0) + x; counts.all += x }
    if (list) { for (const x of inDay) add(x.match.sport, 1); for (const g of later) add(g.sport, 1) } else for (const h of hits) add(h.match.sport, h.picks.length)
    const chosen = hits.filter((h) => ok(h.match.sport))
    const checks = keep(true).filter((h) => ok(h.match.sport)).reduce((a, h) => a + h.picks.length, 0)
    const listed: Listed[] = [...inDay.filter((x) => ok(x.match.sport)).map((x) => ({ start: x.match.start, ...x })), ...later.filter((g) => ok(g.sport)).map((g) => ({ start: g.start, later: g }))].sort((a, b) => a.start.localeCompare(b.start))
    const rows: Row[] = chosen.flatMap(({ match, analysis, picks }) => (all ? picks : picks.slice(0, 1)).map((pick) => ({ match, analysis, pick, hits: all ? 1 : picks.length })))
    return { rows, counts, listed, checks, scope: { matches: chosen.length, withPick: chosen.filter((h) => h.picks.length).length, picks: chosen.flatMap((h) => h.picks) } }
  }, [analysed, data, now, f, q, rank, all, view])

  const sorted = useMemo(() => sortRows(rows, sort), [rows, sort])
  const best = scope.picks.reduce<Pick | null>((b, p) => (!b || p.ev > b.ev ? p : b), null)
  const favs = listed.flatMap((x) => { if (!('match' in x)) return []; const c = chances(x.match, x.analysis); return c ? [{ name: x.match[c.fav].name, p: c.probs[c.fav] }] : [] }).sort((a, b) => b.p - a.p)
  const list = view === 'chances' || view === 'compare'
  const kpis: Kpi[] = list ? [
    { label: f.day === 'all' ? 'Matchs sur 7 jours' : 'Matchs du jour', value: n(listed.length), note: `${n(favs.length)} avec chances` },
    { label: 'Favoris nets', value: n(favs.filter((x) => x.p >= 0.695).length), note: '70 % ou plus' },
    { label: 'Plus gros favori', value: favs.length ? pc(favs[0].p) : '–', note: favs[0]?.name ?? 'aucun match' },
    { label: 'Matchs ouverts', value: n(favs.filter((x) => x.p < 0.545).length), note: 'moins de 55 %' },
  ] : [
    { label: view === 'check' ? 'Paris à vérifier' : f.day === 'all' ? 'Signaux sur 7 jours' : 'Signaux du jour', value: n(scope.picks.length), note: `sur ${scope.matches} match${scope.matches > 1 ? 's' : ''}` },
    { label: 'Réussite théorique moyenne', value: scope.picks.length ? pc(mean(scope.picks.map((p) => p.p)), 1) : '–', note: 'non vérifiée' },
    { label: 'Meilleure value', value: best ? signed(best.ev) : '–', note: best ? best.label : 'aucun signal', tone: 'up' },
    { label: 'Confiance moyenne', value: scope.picks.length ? `${n(mean(scope.picks.map((p) => p.confidence)))} %` : '–', note: `seuil ${f.minConf} %` },
  ]

  const reset = () => { setF(DEFAULT_FILTERS); setK(DEFAULT_PARAMS); setQ(''); setRank('ev'); setAll(false); setSort({ key: 'ev', desc: true }) }
  const close = useCallback(() => setOpen(null), [])
  const current = open && analysed.find((x) => x.match.id === open.match)
  const currentPick = current && (current.analysis.picks.find((p) => p.id === open.pick) ?? current.analysis.picks[0])

  // Navigation clavier : flèches haut / bas entre les lignes, Entrée pour ouvrir.
  const onKeys = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const els = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-row]')]
    const i = els.indexOf(document.activeElement as HTMLElement)
    if (i < 0) return
    e.preventDefault()
    els[Math.max(0, Math.min(els.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus()
  }

  // Les données de démonstration ne doivent jamais passer pour de vrais matchs, même une seconde.
  if (loading) return <p role="status" className="grid min-h-dvh place-items-center text-mute">Chargement des matchs…</p>

  return (
    <>
      <Ticker kpis={kpis} data={data} onMenu={() => setMenu(true)} />
      <div className="flex">
        <Sidebar f={f} setF={setF} k={k} setK={setK} counts={counts} open={menu} onClose={() => setMenu(false)} onReset={reset} onData={setData} />
        <main className="min-w-0 flex-1 p-3 sm:p-4" onKeyDown={onKeys}>
          <nav aria-label="Vues" className="-mt-1 mb-3 flex overflow-x-auto border-b border-line">
            {VIEWS.map(([v, l]) => <button key={v} aria-current={view === v ? 'page' : undefined} onClick={() => setView(v)} className={`h-11 shrink-0 border-b-2 px-3 text-sm ${view === v ? 'border-info font-medium text-ink' : 'border-transparent text-mute hover:text-ink'}`}>{l}{v === 'check' && checks > 0 && <span className="num ml-1.5 text-xs">{checks}</span>}</button>)}
          </nav>
          {view === 'results' ? <Results data={data} /> : <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {!list && <><div className="flex rounded border border-line bg-card p-0.5" role="group" aria-label="Affichage">
              {([[false, 'Un pari par match'], [true, 'Tous les paris']] as const).map(([v, l]) => <button key={l} aria-pressed={all === v} onClick={() => setAll(v)} className={`h-8 rounded-[3px] px-2.5 text-[13px] ${all === v ? 'bg-raise text-ink' : 'text-mute hover:text-ink'}`}>{l}</button>)}
            </div>
            <div className="flex items-center rounded border border-line bg-card p-0.5" role="group" aria-label="Critère prioritaire">
              <span className="px-2 text-xs text-mute">Priorité</span>
              {RANKS.map(([v, l]) => <button key={v} aria-pressed={rank === v} onClick={() => { setRank(v); setSort({ key: v, desc: true }) }} className={`h-8 rounded-[3px] px-2.5 text-[13px] ${rank === v ? 'bg-raise text-ink' : 'text-mute hover:text-ink'}`}>{l}</button>)}
            </div></>}
            <label className="flex h-[38px] min-w-[180px] flex-1 items-center gap-2 rounded border border-line bg-card px-2.5 focus-within:border-info sm:max-w-[280px] sm:ml-auto">
              <Search size={15} className="text-mute" aria-hidden />
              <input id="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Équipe, joueur, ligue" aria-label="Rechercher" className="w-full bg-transparent text-base outline-none placeholder:text-mute md:text-[13px]" />
            </label>
          </div>
          {view === 'chances' && data.source === 'live' && listed.length > 0 && <Note>70 % veut dire environ 7 fois sur 10 : même un gros favori perd parfois. Chances calculées à 80 % d’après les bookmakers (marge retirée) et à 20 % d’après le modèle, un dosage vérifié sur d’anciens matchs. <button onClick={() => setView('results')} className="underline underline-offset-2 hover:text-ink">Voir la vérification</button></Note>}
          {view === 'compare' && <Note>Un gros écart n’est pas un bon plan caché : sur les matchs passés, ce sont le plus souvent les bookmakers qui avaient raison. Quand les deux n’avaient pas le même favori, celui des bookmakers a gagné {pc(DISAGREE.foot.market)} du temps et celui du modèle {pc(DISAGREE.foot.model)} en football ; {pc(DISAGREE.nba.market, 1)} contre {pc(DISAGREE.nba.model, 1)} en NBA.{data.results && data.results.sports[0].model !== null && data.results.sports[0].market !== null && <> Depuis le lancement du site ({n(data.results.sports[0].n)} matchs), {Math.abs(data.results.sports[0].model - data.results.sports[0].market) < 0.01 ? 'les deux sont presque à égalité' : data.results.sports[0].model < data.results.sports[0].market ? 'le modèle se trompe moins' : 'les bookmakers se trompent moins'}.</>}</Note>}
          {view === 'check' && <Note>Ces paris affichent un écart anormal avec les bookmakers, ou dépendent d’un gardien NHL non confirmé. Le plus souvent, il manque une information au modèle : composition, blessure, rotation. En football, miser dessus aurait fait perdre {n(-BACKTEST.suspects.roi * 100)} % des mises entre 2021 et 2026.</Note>}
          {view === 'signals' && data.source === 'live' && rows.length > 0 && <Note>Ces signaux ne sont pas prouvés. Sur les matchs passés, miser dessus aurait fait perdre {n(-BACKTEST.roi * 100, 1)} % des mises en football et {n(-BACKTEST_NBA.roi * 100, 1)} % en NBA. Utilisez-les pour analyser un match, pas pour miser. <button onClick={() => setView('results')} className="underline underline-offset-2 hover:text-ink">Voir les tests</button></Note>}
          {list ? (listed.length ? (view === 'compare' ? <Compare items={listed} active={open?.match} onOpen={(m, pick) => setOpen({ match: m.id, pick })} /> : <Chances items={listed} active={open?.match} onOpen={(m, pick) => setOpen({ match: m.id, pick })} />) : <p className="rounded-lg border border-line bg-card px-5 py-14 text-center text-mute">Aucun match avec ces filtres.</p>) : sorted.length ? <Grid rows={sorted} sort={sort} setSort={setSort} active={open?.match} onOpen={(r) => setOpen({ match: r.match.id, pick: r.pick.id })} /> : (
            <div className="rounded-lg border border-line bg-card px-5 py-14 text-center">
              <p className="font-medium">{view === 'check' ? 'Aucun pari à vérifier' : 'Aucun signal avec ces réglages'}</p>
              <p className="mx-auto mt-1 max-w-md text-[13px] text-mute">{k.modelWeight === 0 ? 'Le moteur suit entièrement le marché : la marge du bookmaker rend toute value négative.' : 'Baissez le seuil de confiance ou de value, ou élargissez les jours et les types de pari.'}</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button onClick={() => setView('chances')} className="h-9 rounded border border-line bg-raise px-3 text-[13px] hover:border-info">Voir tous les matchs</button>
                <button onClick={reset} className="h-9 rounded border border-line bg-raise px-3 text-[13px] hover:border-info">Réinitialiser les filtres</button>
              </div>
            </div>
          )}
          <p className="mt-3 text-xs text-mute">
            {view === 'signals' && scope.matches - scope.withPick > 0 && <>{scope.matches - scope.withPick} match{scope.matches - scope.withPick > 1 ? 's' : ''} sans signal au-dessus des seuils. </>}
            {data.source === 'demo' && <>Joueurs fictifs, statistiques et cotes simulées. </>}
            {list ? 'Une forte chance n’est pas une certitude, et ne rend pas un pari rentable.' : 'Une value positive est une estimation du modèle, pas un gain assuré.'} Interdit aux moins de 18 ans. Joueurs Info Service : <span className="num whitespace-nowrap">09 74 75 13 13</span>.
          </p>
          </>}
        </main>
      </div>
      {current && currentPick && <Drawer key={current.match.id} m={current.match} a={current.analysis} pick={currentPick} k={k} mine={mine} onOdds={setMyOdds} onClose={close} />}
    </>
  )
}
