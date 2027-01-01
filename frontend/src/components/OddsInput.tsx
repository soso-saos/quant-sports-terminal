import { useState } from 'react'
import { X } from 'lucide-react'
import { n } from '../format.ts'

/** Saisie de la cote de son propre bookmaker. Virgule ou point acceptés, champ vide = cote du site. */
export function OddsInput({ value, placeholder, label, onChange }: { value?: number; placeholder: number; label: string; onChange: (x: number | null) => void }) {
  const [text, setText] = useState(value ? n(value, 2) : '')
  const x = Number(text.replace(',', '.'))
  const bad = text.trim() !== '' && !(x > 1 && x <= 1000)
  const edit = (t: string) => {
    setText(t)
    const v = Number(t.replace(',', '.'))
    if (t.trim() === '') onChange(null)
    else if (v > 1 && v <= 1000) onChange(v)
  }
  return (
    <span className={`inline-flex h-9 w-[84px] items-center rounded border bg-bg focus-within:border-info ${bad ? 'border-down' : value ? 'border-info' : 'border-line'}`}>
      <input value={text} onChange={(e) => edit(e.target.value)} inputMode="decimal" aria-label={label} aria-invalid={bad} placeholder={n(placeholder, 2)} className="num w-full min-w-0 bg-transparent pl-2 text-base outline-none placeholder:text-mute/60 md:text-[13px]" />
      {text && <button onClick={() => edit('')} aria-label="Effacer ma cote" className="grid h-full w-7 shrink-0 place-items-center text-mute hover:text-ink"><X size={13} /></button>}
    </span>
  )
}
