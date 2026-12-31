import { useCallback, useEffect, useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import type { Params, Pick } from './engine/types.ts'
import { DEFAULT_PARAMS, evaluate } from './engine/engine.ts'
import { mean } from './engine/math.ts'
import { n, pc, session, signed, week } from './format.ts'
import { useData } from './useData.ts'
import { Drawer } from './components/Drawer.tsx'
import { Grid, sortRows, type Row, type Sort } from './components/Grid.tsx'
import { Sidebar, type Filters } from './components/Sidebar.tsx'
import { Ticker, type Kpi } from './components/Ticker.tsx'

const DEFAULT_FILTERS: Filters = { sport: 'all', day: 'all', minConf: 45, minEv: 1, kinds: ['1N2', 'OU', 'PROP'] }
type Rank = 'ev' | 'p' | 'confidence'
const RANKS: [Rank, string][] = [['ev', 'Value'], ['p', 'Probabilité'], ['confidence', 'Confiance']]

const KEY = 'qst-settings-v1'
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

export default function App() {
  const [data, setData] = useData()
  const [init] = useState(restore)
  const [f, setF] = useState(init.f)
  const [k, setK] = useState(init.k)
  const [rank, setRank] = useState(init.rank)
  const [all, setAll] = useState(init.all)
  const [sort, setSort] = useState<Sort>({ key: init.rank, desc: true })
  const [q, setQ] = useState('')
  const [menu, setMenu] = useState(false)
  const [open, setOpen] = useState<{ match: string; pick: string } | null>(null)

  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ f, k, rank, all })) } catch { /* stockage indisponible */ } }, [f, k, rank, all])

  // Le moteur ne tourne que si les données ou ses réglages changent ; les filtres, eux, sont instantanés.
  const analysed = useMemo(() => data.matches.map((match) => ({ match, analysis: evaluate(match, k) })), [data, k])

  const { rows, counts, scope } = useMemo(() => {
    const days = new Set(week().map((d) => d.key))
    const text = q.trim().toLocaleLowerCase('fr')
    const pass = (p: Pick) => f.kinds.includes(p.kind) && p.confidence >= f.minConf && p.ev * 100 >= f.minEv
    const inDay = analysed.filter(({ match: m }) => {
      const s = session(m.start)
      if (f.day === 'all' ? !days.has(s) : s !== f.day) return false
      return !text || [m.home.name, m.away.name, m.league, ...m.home.players.map((p) => p.name), ...m.away.players.map((p) => p.name)].some((x) => x.toLocaleLowerCase('fr').includes(text))
    })
    const hits = inDay.map((x) => ({ ...x, picks: x.analysis.picks.filter(pass).sort((a, b) => Number(a.suspect) - Number(b.suspect) || b[rank] - a[rank]) }))
    const counts: Record<string, number> = { all: 0 }
    for (const h of hits) { counts[h.match.sport] = (counts[h.match.sport] ?? 0) + h.picks.length; counts.all += h.picks.length }
    const chosen = hits.filter((h) => f.sport === 'all' || h.match.sport === f.sport)
    const rows: Row[] = chosen.flatMap(({ match, analysis, picks }) => (all ? picks : picks.slice(0, 1)).map((pick) => ({ match, analysis, pick, hits: all ? 1 : picks.length })))
    return { rows, counts, scope: { matches: chosen.length, withPick: chosen.filter((h) => h.picks.length).length, picks: chosen.flatMap((h) => h.picks) } }
  }, [analysed, f, q, rank, all])

  const sorted = useMemo(() => sortRows(rows, sort), [rows, sort])
  const best = scope.picks.filter((p) => !p.suspect).reduce<Pick | null>((b, p) => (!b || p.ev > b.ev ? p : b), null)
  const kpis: Kpi[] = [
    { label: f.day === 'all' ? 'Signaux sur 7 jours' : 'Signaux du jour', value: n(scope.picks.length), note: `sur ${scope.matches} match${scope.matches > 1 ? 's' : ''}` },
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

  return (
    <>
      <Ticker kpis={kpis} data={data} onMenu={() => setMenu(true)} />
      <div className="flex">
        <Sidebar f={f} setF={setF} k={k} setK={setK} counts={counts} open={menu} onClose={() => setMenu(false)} onReset={reset} onData={setData} />
        <main className="min-w-0 flex-1 p-3 sm:p-4" onKeyDown={onKeys}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="flex rounded border border-line bg-card p-0.5" role="group" aria-label="Affichage">
              {([[false, 'Un pari par match'], [true, 'Tous les signaux']] as const).map(([v, l]) => <button key={l} aria-pressed={all === v} onClick={() => setAll(v)} className={`h-8 rounded-[3px] px-2.5 text-[13px] ${all === v ? 'bg-raise text-ink' : 'text-mute hover:text-ink'}`}>{l}</button>)}
            </div>
            <div className="flex items-center rounded border border-line bg-card p-0.5" role="group" aria-label="Critère prioritaire">
              <span className="px-2 text-xs text-mute">Priorité</span>
              {RANKS.map(([v, l]) => <button key={v} aria-pressed={rank === v} onClick={() => { setRank(v); setSort({ key: v, desc: true }) }} className={`h-8 rounded-[3px] px-2.5 text-[13px] ${rank === v ? 'bg-raise text-ink' : 'text-mute hover:text-ink'}`}>{l}</button>)}
            </div>
            <label className="flex h-[38px] min-w-[180px] flex-1 items-center gap-2 rounded border border-line bg-card px-2.5 focus-within:border-info sm:max-w-[280px] sm:ml-auto">
              <Search size={15} className="text-mute" aria-hidden />
              <input id="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Équipe, joueur, ligue" aria-label="Rechercher" className="w-full bg-transparent text-base outline-none placeholder:text-mute md:text-[13px]" />
            </label>
          </div>
          {sorted.length ? <Grid rows={sorted} sort={sort} setSort={setSort} active={open?.match} onOpen={(r) => setOpen({ match: r.match.id, pick: r.pick.id })} /> : (
            <div className="rounded-lg border border-line bg-card px-5 py-14 text-center">
              <p className="font-medium">Aucun signal avec ces réglages</p>
              <p className="mx-auto mt-1 max-w-md text-[13px] text-mute">{k.modelWeight === 0 ? 'Le moteur suit entièrement le marché : la marge du bookmaker rend toute value négative.' : 'Baissez le seuil de confiance ou de value, ou élargissez les jours et les types de pari.'}</p>
              <button onClick={reset} className="mt-4 h-9 rounded border border-line bg-raise px-3 text-[13px] hover:border-info">Réinitialiser les filtres</button>
            </div>
          )}
          <p className="mt-3 text-xs text-mute">
            {scope.matches - scope.withPick > 0 && <>{scope.matches - scope.withPick} match{scope.matches - scope.withPick > 1 ? 's' : ''} sans signal au-dessus des seuils. </>}
            {data.source === 'demo' && <>Joueurs fictifs, statistiques et cotes simulées. </>}
            Une value positive est une estimation du modèle, pas un gain assuré. Interdit aux moins de 18 ans. Joueurs Info Service : <span className="num whitespace-nowrap">09 74 75 13 13</span>.
          </p>
        </main>
      </div>
      {current && currentPick && <Drawer key={current.match.id} m={current.match} a={current.analysis} pick={currentPick} k={k} onClose={close} />}
    </>
  )
}
