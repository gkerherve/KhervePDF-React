// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The left panel: the pages (pick, drag to reorder), the bookmarks and the
// list of annotations.
import { useEffect, useRef, useState } from 'react'
import { change } from '../app/file.ts'
import { flatOutline, patchTab, setSettings, setState, useStore, type Tab } from '../app/store.ts'
import { annotsOf, goTo } from '../app/view.ts'
import type { Annot, OutlineItem } from '../platform/tauri.ts'
import { PageCanvas } from '../viewer/PageView.tsx'
import { Icon } from './icons.tsx'

const WIDE = 132
function Thumb({ tab, page, onDown, line }: { tab: Tab, page: number, onDown: (e: React.PointerEvent) => void, line: '' | 'before' | 'after' }) {
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const { w, h } = tab.info.pages[page]
  const s = Math.min(WIDE / w, 190 / h)
  useEffect(() => {
    const io = new IntersectionObserver(e => setNear(e[e.length - 1].isIntersecting), { rootMargin: '300px' })
    io.observe(ref.current!)
    return () => io.disconnect()
  }, [])
  const current = tab.page === page
  useEffect(() => { if (current) ref.current?.scrollIntoView({ block: 'nearest' }) }, [current])
  return (
    <div ref={ref} data-thumb={page} className={`thumb${current ? ' current' : ''}${tab.picked.includes(page) ? ' picked' : ''}${line && ` drop-${line}`}`}
      role='option' aria-selected={tab.picked.includes(page)} aria-label={`Page ${page + 1}`} onPointerDown={onDown}>
      <div className='thumb-page' style={{ width: w * s, height: h * s }}>{near && <PageCanvas doc={tab.info.id} rev={tab.info.rev} page={page} scale={s * (window.devicePixelRatio || 1)} wait={60} />}</div>
      <span>{page + 1}</span>
    </div>
  )
}

function Pages({ tab }: { tab: Tab }) {
  const [at, setAt] = useState<number | null>(null)
  const from = useRef<{ page: number, y: number, moved: boolean } | null>(null)
  const place = (e: React.PointerEvent) => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-thumb]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return Number(el.dataset.thumb) + (e.clientY > r.top + r.height / 2 ? 1 : 0)
  }
  const pick = (page: number, e: React.PointerEvent) => {
    let picked = [page]
    if (e.metaKey || e.ctrlKey) picked = tab.picked.includes(page) ? tab.picked.filter(p => p !== page) : [...tab.picked, page]
    else if (e.shiftKey) { const a = Math.min(tab.page, page), b = Math.max(tab.page, page); picked = Array.from({ length: b - a + 1 }, (_, i) => a + i) }
    patchTab(tab.info.id, { picked })
    if (!e.shiftKey) goTo(page)
  }
  const n = tab.info.pages.length
  return (
    <div className='thumbs' role='listbox' aria-label='Pages' aria-multiselectable='true'
      onPointerMove={e => {
        const f = from.current
        if (!f || !(e.buttons & 1)) return
        if (Math.abs(e.clientY - f.y) > 6) f.moved = true
        if (f.moved) setAt(place(e))
      }}
      onPointerUp={e => {
        const f = from.current
        from.current = null
        if (f && !f.moved) pick(f.page, e)
        else if (f && at !== null && at !== f.page && at !== f.page + 1) {
          const to = at > f.page ? at - 1 : at
          void change('move_page', { from: f.page, to }, tab).then(ok => { if (ok) { patchTab(tab.info.id, { picked: [] }); goTo(to) } })
        }
        setAt(null)
      }}
      onPointerLeave={() => { from.current = null; setAt(null) }}>
      {tab.info.pages.map((_, i) => <Thumb key={i} tab={tab} page={i} line={at === i ? 'before' : at === n && i === n - 1 ? 'after' : ''}
        onDown={e => { if (e.button === 0) { e.preventDefault(); from.current = { page: i, y: e.clientY, moved: false } } }} />)}
    </div>
  )
}

const without = (items: OutlineItem[], gone: OutlineItem): OutlineItem[] => items.filter(i => i !== gone).map(i => ({ ...i, children: without(i.children, gone) }))
function Outline({ tab }: { tab: Tab }) {
  const flat = flatOutline(tab.info.outline)
  if (!flat.length) return <p className='side-empty'>This document has no bookmarks. Pages ▸ Add Bookmark makes one for the page you are on.</p>
  const here = flat.filter(f => typeof f.item.page === 'number' && f.item.page <= tab.page).pop()
  return (
    <div className='outline' role='tree' aria-label='Bookmarks'>
      {flat.map((f, i) => (
        <div key={i} className={'outline-row' + (f === here ? ' on' : '')} role='treeitem'>
          <button type='button' style={{ paddingLeft: 10 + f.depth * 14 }} title={f.item.title} onClick={() => { if (typeof f.item.page === 'number') goTo(f.item.page) }}>
            <span>{f.item.title}</span>{typeof f.item.page === 'number' && <small>{f.item.page + 1}</small>}</button>
          <button type='button' className='row-x' title='Delete this bookmark' aria-label={`Delete the bookmark ${f.item.title}`} onClick={() => { void change('set_outline', { items: without(tab.info.outline, f.item) }, tab) }}>×</button>
        </div>
      ))}
    </div>
  )
}

const NAMES: Record<string, string> = {
  note: 'Note', text: 'Text box', line: 'Line', rect: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon', polyline: 'Lines', highlight: 'Highlight', underline: 'Underline',
  squiggly: 'Squiggly', strikeout: 'Strikethrough', redact: 'Redaction mark', stamp: 'Stamp', ink: 'Drawing', caret: 'Insertion', file: 'Attached file', other: 'Annotation',
}
const ICONS: Record<string, string> = { ink: 'pen' }
function Comments({ tab }: { tab: Tab }) {
  const [all, setAll] = useState<{ page: number, a: Annot }[] | null>(null)
  const { id, rev, pages } = tab.info
  useEffect(() => {
    let on = true
    void (async () => {
      const out: { page: number, a: Annot }[] = []
      for (let page = 0; page < pages.length && on; page++) out.push(...(await annotsOf(tab, page).catch(() => [])).map(a => ({ page, a })))
      if (on) setAll(out)
    })()
    return () => { on = false }
  }, [id, rev]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!all) return <p className='side-empty'>Reading the annotations…</p>
  if (!all.length) return <p className='side-empty'>Nothing yet. Highlights, notes and drawings made with the Annotate tab are listed here.</p>
  return (
    <div className='comments'>
      {all.map(({ page, a }) => (
        <div key={`${page}.${a.id}`} className={'comment' + (tab.annot?.id === a.id && tab.annot.page === page ? ' on' : '')}>
          <button type='button' onClick={() => { goTo(page, a.rect[1]); setState({ tool: 'object' }); patchTab(id, { annot: { page, id: a.id } }) }}>
            <Icon name={ICONS[a.kind] ?? a.kind} size={18} /><span><b>{NAMES[a.kind] ?? a.kind}</b><small>Page {page + 1}{a.author && ` · ${a.author}`}</small>{a.text && <em>{a.text}</em>}</span></button>
          <button type='button' className='row-x' title='Delete' aria-label='Delete this annotation' onClick={() => { void change('delete_annot', { page, id: a.id }, tab) }}>×</button>
        </div>
      ))}
    </div>
  )
}

export function SidePanel({ tab }: { tab: Tab }) {
  const side = useStore(s => s.settings.side)
  if (!side) return null
  const TABS = [['pages', 'Pages', 'thumbs'], ['outline', 'Bookmarks', 'outline'], ['comments', 'Comments', 'comments']] as const
  return (
    <aside className='side'>
      <div className='side-tabs' role='tablist'>
        {TABS.map(([id, name, icon]) => <button type='button' role='tab' key={id} aria-selected={side === id} className={side === id ? 'on' : ''} title={name} aria-label={name} onClick={() => setSettings({ side: id })}><Icon name={icon} size={18} /></button>)}
        <span>{TABS.find(t => t[0] === side)![1]}</span>
        <button type='button' title='Close the panel' aria-label='Close the panel' onClick={() => setSettings({ side: null })}>×</button>
      </div>
      {side === 'pages' ? <Pages key={tab.info.id} tab={tab} /> : side === 'outline' ? <Outline tab={tab} /> : <Comments key={tab.info.id} tab={tab} />}
    </aside>
  )
}
