// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Typing on the page: a paragraph of the PDF being changed, or a text box.
// It shows the closest font at the size it will have. Ctrl+Enter or a
// click outside keeps the text, Esc leaves it as it was.
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { hex, unhex } from '../app/actions.ts'
import type { Rect, Rgb } from '../platform/tauri.ts'

export interface EditStart {
  page: number
  rect: Rect
  text: string
  size: number
  color: Rgb
  pitch: number
  // A paragraph of the page has a font; a text box is Helvetica.
  family?: string
  bold?: boolean
  italic?: boolean
  font?: string
  wrap: boolean
}
export interface EditEnd { text: string, size: number, color: Rgb, family?: string, bold?: boolean, italic?: boolean, height: number }

const FAMILIES: Record<string, [string, string]> = {
  Sans: ['Sans (Arial, Helvetica)', 'Arial, Helvetica, sans-serif'], Serif: ['Serif (Times)', '"Times New Roman", Times, serif'],
  Mono: ['Mono (Courier)', '"Courier New", Courier, monospace'], Carlito: ['Carlito (Calibri)', 'Calibri, Carlito, sans-serif'],
  Caladea: ['Caladea (Cambria)', 'Cambria, Caladea, serif'], 'Computer Modern': ['Computer Modern (LaTeX)', '"CMU Serif", "Latin Modern Roman", serif'],
  Pagella: ['Pagella (Palatino)', 'Palatino, "Palatino Linotype", serif'], Bonum: ['Bonum (Bookman)', '"Bookman Old Style", Bookman, serif'],
  Schola: ['Schola (Century)', '"Century Schoolbook", serif'],
}

export interface EditorHandle { keep: () => void }
export function TextEditor({ start, k, onKeep, onCancel, onDelete, handle }: {
  start: EditStart, k: number, onKeep: (e: EditEnd) => void, onCancel: () => void, onDelete?: () => void, handle: Ref<EditorHandle>,
}) {
  const [text, setText] = useState(start.text)
  const [size, setSize] = useState(start.size)
  const [color, setColor] = useState(start.color)
  const [family, setFamily] = useState(start.family)
  const [bold, setBold] = useState(start.bold)
  const [italic, setItalic] = useState(start.italic)
  const [height, setHeight] = useState(0)
  const ref = useRef<HTMLTextAreaElement>(null)
  const lead = (start.pitch * size / start.size) * k
  useEffect(() => { const el = ref.current!; el.focus({ preventScroll: true }); el.setSelectionRange(el.value.length, el.value.length) }, [])
  useLayoutEffect(() => {
    const el = ref.current!
    el.style.height = '0'
    const h = Math.max(el.scrollHeight, lead)
    el.style.height = `${h}px`
    setHeight(h)
  }, [text, size, k, lead, bold, family])
  const keep = () => onKeep({ text, size, color, family, bold, italic, height: height / k })
  useImperativeHandle(handle, () => ({ keep }))
  const [x0, y0, x1] = start.rect
  return (
    <div className='text-edit' style={{ left: x0 * k, top: y0 * k }} onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
      <div className='text-edit-bar' style={y0 * k < 44 ? { top: height + 8 } : undefined}>
        {family !== undefined && <>
          <select value={family} title={start.font ? `The PDF's font: ${start.font}` : 'Font'} aria-label='Font' onChange={e => setFamily(e.target.value)}>
            {Object.entries(FAMILIES).map(([id, [name]]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <button type='button' className={bold ? 'on' : ''} title='Bold' aria-pressed={!!bold} onClick={() => setBold(!bold)}><b>B</b></button>
          <button type='button' className={italic ? 'on' : ''} title='Italic' aria-pressed={!!italic} onClick={() => setItalic(!italic)}><i>I</i></button>
        </>}
        <input type='number' min={2} max={400} step='any' value={+size.toFixed(2)} title='Size' aria-label='Size' onChange={e => { if (+e.target.value >= 2) setSize(+e.target.value) }} />
        <input type='color' value={hex(color)} title='Colour' aria-label='Colour' onChange={e => setColor(unhex(e.target.value))} />
        {onDelete && <button type='button' title='Delete this text' onClick={onDelete}>Delete</button>}
        <button type='button' title='Leave it as it was (Esc)' onClick={onCancel}>Cancel</button>
        <button type='button' className='primary' title='Keep the text (Ctrl+Enter)' onClick={keep}>Done</button>
      </div>
      <textarea ref={ref} value={text} wrap={start.wrap ? 'soft' : 'off'} spellCheck aria-label='Text'
        style={{
          width: (x1 - x0) * k + (start.wrap ? 0 : 24), fontSize: size * k, lineHeight: `${lead}px`, color: hex(color),
          fontFamily: FAMILIES[family ?? 'Sans']?.[1], fontWeight: bold ? 700 : 400, fontStyle: italic ? 'italic' : 'normal',
        }}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel() }
          else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); keep() }
        }} />
    </div>
  )
}
