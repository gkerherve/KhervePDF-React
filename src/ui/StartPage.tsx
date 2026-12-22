// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// What is shown with no document open: open one, or go on with a recent one.
import { useEffect, useState } from 'react'
import { newDoc, openDialog, openFile } from '../app/file.ts'
import { openedText, recentEntries, type RecentEntry } from '../app/recent.ts'
import { useStore } from '../app/store.ts'
import { SHORT_NAME, VERSION } from '../version.ts'
import { Icon } from './icons.tsx'

export function StartPage() {
  const recent = useStore(s => s.settings.recent)
  const [entries, setEntries] = useState<RecentEntry[]>([])
  useEffect(() => { let on = true; void recentEntries(recent).then(e => { if (on) setEntries(e) }); return () => { on = false } }, [recent])
  return (
    <main className='start'>
      <div className='start-in'>
        <header><img src='icon.png' width={64} height={64} alt='' /><div><h1>{SHORT_NAME}</h1><p>View, annotate and edit PDFs · {VERSION}</p></div></header>
        <div className='start-do'>
          <button type='button' className='primary' onClick={() => { void openDialog() }}><Icon name='open' size={28} /><span><b>Open a PDF</b><small>or drop one on this window</small></span></button>
          <button type='button' onClick={() => { void newDoc() }}><Icon name='new' size={28} /><span><b>New blank PDF</b><small>one A4 page to write on</small></span></button>
        </div>
        <h2>Recent</h2>
        {!entries.length && <p className='side-empty'>The PDFs you open are listed here.</p>}
        <div className='start-list'>
          {entries.map(e => (
            <button type='button' key={e.path} disabled={!e.exists} title={e.path} onClick={() => { void openFile(e.path) }}>
              <Icon name='pdf_file' size={24} /><span><b>{e.name}</b><small>{e.folder}</small></span><time>{e.exists ? openedText(e.modified) : 'not found'}</time></button>
          ))}
        </div>
      </div>
    </main>
  )
}
