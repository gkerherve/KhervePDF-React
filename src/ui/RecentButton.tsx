// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The status bar's Recent button (bottom left): the recent PDFs — the
// same list as the start page and Home ▸ Open ▾ — in a menu that opens
// upwards. A click opens one; a PDF no longer there is greyed out.
import { useEffect, useRef, useState } from 'react'
import { clearRecent, openFile } from '../app/file.ts'
import { recentEntries, whenText, type RecentEntry } from '../app/recent.ts'
import { useStore } from '../app/store.ts'
import { Icon } from './icons'
import './recent.css'

export function RecentButton() {
  const recent = useStore(s => s.settings.recent)
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<RecentEntry[]>([])
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    let live = true
    void recentEntries(recent).then(e => { if (live) setEntries(e) })
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => { live = false; document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open, recent])
  return (
    <div className='sb-recent' ref={box}>
      <button type='button' className={'sb-recent-btn' + (open ? ' on' : '')} aria-haspopup='menu' aria-expanded={open}
        title='Recent PDFs' onClick={() => setOpen(!open)}>
        <Icon name='recent' size={14} /><span>Recent</span><span className='sb-caret'>▴</span>
      </button>
      {open && (
        <div className='sb-recent-menu' role='menu' aria-label='Recent PDFs'>
          <div className='sb-recent-title'>Recent PDFs</div>
          {!recent.length && <div className='sb-recent-none'>No recent PDFs yet</div>}
          {entries.map(e => (
            <button type='button' role='menuitem' key={e.path} disabled={!e.exists} className={e.exists ? '' : 'missing'}
              title={e.exists ? e.path : `${e.path} — not found`}
              onClick={() => { setOpen(false); void openFile(e.path) }}>
              <Icon name='pdf_file' size={18} />
              <span className='sb-recent-text'><b>{e.name}</b><small>{e.folder}</small></span>
              <span className='sb-recent-date'>{e.exists ? whenText(e.modified) : 'not found'}</span>
            </button>
          ))}
          {recent.length > 0 && <>
            <div className='sb-recent-sep' />
            <button type='button' role='menuitem' className='sb-recent-clear' onClick={() => { setOpen(false); clearRecent() }}>Clear recent PDFs</button>
          </>}
        </div>
      )}
    </div>
  )
}
