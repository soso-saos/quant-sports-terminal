import { useEffect, useState } from 'react'
import type { Dataset } from './engine/types.ts'
import { buildDemo } from './data/demo.ts'

export function parseDataset(raw: unknown): Dataset {
  const d = raw as Dataset
  const ok = d && Array.isArray(d.matches) && typeof d.generatedAt === 'string' &&
    d.matches.every((m) => m.id && ['foot', 'tennis', 'nba', 'nhl'].includes(m.sport) && Array.isArray(m.home?.form) && Array.isArray(m.away?.form) && m.h2h && Array.isArray(m.props))
  if (!ok) throw new Error('Ce fichier n’a pas la structure attendue (matches.json produit par run_daily.py).')
  return { ...d, source: 'live' }
}

/** Charge data/matches.json (écrit chaque matin par le backend) ; à défaut, le jeu de démonstration. */
export function useData() {
  const [data, setData] = useState<Dataset>(() => buildDemo())
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let alive = true
    // BASE_URL vaut « /quant-sports-terminal/ » sur GitHub Pages : l'adresse reste juste où que soit servi le site.
    fetch(`${import.meta.env.BASE_URL}data/matches.json`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => { if (alive) setData(parseDataset(j)) })
      .catch(() => { /* pas de fichier : on reste sur la démo, clairement signalée */ })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [])
  return [data, setData, loading] as const
}
