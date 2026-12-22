// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Finding words: a small bar over the document.
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../app/store.ts'
import { closeFind, findText, stepFind } from '../app/view.ts'

export function FindBar() {
  const f = useStore(s => s.find)
  const [q, setQ] = useState(f.text)
  const timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])
  const go = (v: string) => { setQ(v); clearTimeout(timer.current); timer.current = window.setTimeout(() => { void findText(v) }, 250) }
  return (
    <div className='findbar' role='search'>
      <input value={q} placeholder='Find in this document' aria-label='Find in this document' autoFocus spellCheck={false} onChange={e => go(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); if (q !== f.text) { clearTimeout(timer.current); void findText(q) } else stepFind(e.shiftKey ? -1 : 1) }
          else if (e.key === 'Escape') { e.stopPropagation(); closeFind() }
        }} />
      <span aria-live='polite'>{!f.text.trim() ? '' : f.hits.length ? `${f.at + 1} of ${f.hits.length}${f.busy ? '…' : ''}` : f.busy ? 'Looking…' : 'Not found'}</span>
      <button type='button' title='The one before (Shift+Enter)' aria-label='Previous' onClick={() => stepFind(-1)}>▴</button>
      <button type='button' title='The next one (Enter)' aria-label='Next' onClick={() => stepFind(1)}>▾</button>
      <button type='button' title='Close (Esc)' aria-label='Close' onClick={closeFind}>×</button>
    </div>
  )
}
