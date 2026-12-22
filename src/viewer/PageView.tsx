// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// One page: its picture from the engine, and over it the selection, the
// search hits, links, form fields, frames and what is being drawn.
import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { hex } from '../app/actions.ts'
import { change } from '../app/file.ts'
import { styleOf, useStore, type Tab } from '../app/store.ts'
import { signWith } from '../ui/Sign.tsx'
import { annotsOf, fieldsOf, linksOf, picturesOf } from '../app/view.ts'
import { renderPage, type Annot, type Field, type PageLink, type Picture, type Rect } from '../platform/tauri.ts'

export interface Live {
  page: number
  kind: 'ink' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'box' | 'frame'
  points: [number, number][]
  tool: string
}
export const box = (p: [number, number][]): Rect => {
  const a = p[0], b = p[p.length - 1]
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]
}
const place = (r: Rect, k: number) => ({ left: r[0] * k, top: r[1] * k, width: (r[2] - r[0]) * k, height: (r[3] - r[1]) * k })

// What the engine says about the page, asked again when the document changes.
function useData<T>(f: (t: Tab, p: number) => Promise<T[]>, tab: Tab, page: number, on: boolean): T[] {
  const [data, setData] = useState<T[]>([])
  const { id, rev } = tab.info
  useEffect(() => {
    if (!on) return
    let live = true
    f(tab, page).then(d => { if (live) setData(d) }).catch(() => { if (live) setData([]) })
    return () => { live = false }
  }, [id, rev, page, on]) // eslint-disable-line react-hooks/exhaustive-deps
  return data
}

export function PageCanvas({ doc, rev, page, scale, wait = 0 }: { doc: number, rev: number, page: number, scale: number, wait?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const drawn = useRef('')
  const [failed, setFailed] = useState('')
  useEffect(() => {
    let live = true
    const what = `${doc}.${rev}.${page}`
    // A new size shows the old picture stretched until the zoom rests.
    const t = setTimeout(() => {
      renderPage(doc, page, scale).then(data => {
        const c = ref.current
        if (!live || !c) return
        c.width = data.width; c.height = data.height
        c.getContext('2d')!.putImageData(data, 0, 0)
        drawn.current = what
        setFailed('')
      }).catch(e => { if (live) setFailed(String(e)) })
    }, drawn.current === what ? Math.max(wait, 120) : wait)
    return () => { live = false; clearTimeout(t) }
  }, [doc, rev, page, scale, wait])
  return <>{failed && <div className='page-failed'>This page cannot be shown: {failed}</div>}<canvas ref={ref} width={1} height={1} /></>
}

function FieldBox({ f, k, tab }: { f: Field, k: number, tab: Tab }) {
  const [v, setV] = useState(f.value)
  useEffect(() => setV(f.value), [f.value, tab.info.rev])
  if (f.kind === 'button') return null
  if (f.kind === 'signature') {
    if (f.value) return null
    return <button type='button' className='field field-sign' data-field={f.id} style={{ ...place(f.rect, k), fontSize: Math.min((f.rect[3] - f.rect[1]) * k * 0.5, 12 * k) }} title={f.label || f.name} onClick={() => { void signWith(tab, f) }}>Sign here</button>
  }
  const put = (value: string) => { if (value !== f.value) void change('set_field', { page: f.page, id: f.id, value }, tab).then(ok => { if (!ok) setV(f.value) }) }
  const h = (f.rect[3] - f.rect[1]) * k
  const common = { 'data-field': f.id, title: f.label || f.name, 'aria-label': f.label || f.name, disabled: f.readonly, className: 'field', style: { ...place(f.rect, k), fontSize: Math.min(h * 0.68, 12 * k) } }
  if (f.kind === 'checkbox' || f.kind === 'radio') {
    const on = f.value !== 'Off' && f.value !== ''
    return <button type='button' role={f.kind} aria-checked={on} {...common} className='field field-tick' onClick={() => put(on && f.kind === 'checkbox' ? 'Off' : f.on)} />
  }
  if (f.kind === 'combo' || f.kind === 'list') {
    return <select {...common} value={v} onChange={e => { setV(e.target.value); put(e.target.value) }}>{!f.options.includes(v) && <option value={v}>{v}</option>}{f.options.map(o => <option key={o}>{o}</option>)}</select>
  }
  const typing = { ...common, value: v, onChange: (e: { target: { value: string } }) => setV(e.target.value), onBlur: () => put(v) }
  return f.multiline ? <textarea {...typing} /> : <input {...typing} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
function Frame({ r, k, resize }: { r: Rect, k: number, resize: boolean }) {
  return <div className='frame' style={place(r, k)}>{resize && HANDLES.map(h => <span key={h} className={`handle h-${h}`} data-handle={h} />)}</div>
}

function LiveShape({ live, k }: { live: Live, k: number }) {
  const st = styleOf(live.tool)
  const r = box(live.points)
  const stroke = { stroke: hex(st.color), strokeWidth: st.width * k, fill: st.fill ? hex(st.fill) : 'none', opacity: st.opacity, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  const [a, b] = [live.points[0], live.points[live.points.length - 1]]
  let shape: ReactNode
  if (live.kind === 'ink') shape = <polyline {...stroke} fill='none' points={live.points.map(p => `${p[0] * k},${p[1] * k}`).join(' ')} />
  else if (live.kind === 'line' || live.kind === 'arrow') shape = <line {...stroke} x1={a[0] * k} y1={a[1] * k} x2={b[0] * k} y2={b[1] * k} />
  else if (live.kind === 'ellipse') shape = <ellipse {...stroke} cx={(r[0] + r[2]) / 2 * k} cy={(r[1] + r[3]) / 2 * k} rx={(r[2] - r[0]) / 2 * k} ry={(r[3] - r[1]) / 2 * k} />
  else if (live.kind === 'rect') shape = <rect {...stroke} x={r[0] * k} y={r[1] * k} width={(r[2] - r[0]) * k} height={(r[3] - r[1]) * k} />
  else return <div className='live-box' style={place(r, k)} />
  return <svg className='live'>{shape}</svg>
}

const NOTES = /^(note|highlight|underline|strikeout|squiggly)$/
export const PageView = memo(function PageView({ tab, page, k, near, live, children }: {
  tab: Tab, page: number, k: number, near: boolean, live: Live | null, children?: ReactNode,
}) {
  const { w, h } = tab.info.pages[page]
  const tool = useStore(s => s.tool)
  const find = useStore(s => s.find)
  const reading = tool === 'select' || tool === 'hand'
  const links = useData<PageLink>(linksOf, tab, page, near && reading)
  const fields = useData<Field>(fieldsOf, tab, page, near && tab.info.has_form)
  const annots = useData<Annot>(annotsOf, tab, page, near)
  const pictures = useData<Picture>(picturesOf, tab, page, near && tool === 'picture')
  const sel = tab.selection.filter(s => s.page === page)
  const picked = tab.annot?.page === page ? annots.find(a => a.id === tab.annot!.id) : undefined
  const picture = tab.picture?.page === page ? pictures.find(p => p.index === tab.picture!.index) : undefined
  const framed = live?.kind === 'frame' ? box(live.points) : picked?.rect ?? picture?.rect
  return (
    <div className='page' data-page={page} style={{ width: w * k, height: h * k }} aria-label={`Page ${page + 1}`}>
      {near && <PageCanvas doc={tab.info.id} rev={tab.info.rev} page={page} scale={k * (window.devicePixelRatio || 1)} />}
      {near && <div className='over'>
        {find.open && find.hits.map((hit, i) => hit.page === page && <div key={i} className={'hit' + (i === find.at ? ' on' : '')} style={place(hit.rect, k)} />)}
        {sel.flatMap((s, i) => s.rects.map((r, j) => <div key={`${i}.${j}`} className='sel' style={place(r, k)} />))}
        {reading && links.map((l, i) => <div key={i} className='link' title={l.uri ?? (l.page !== null ? `Page ${l.page + 1}` : '')} style={place(l.rect, k)} />)}
        {reading && annots.filter(a => a.text && NOTES.test(a.kind)).map(a => <div key={a.id} className='tip' data-note={a.id} title={a.author ? `${a.author}: ${a.text}` : a.text} style={place(a.rect, k)} />)}
        {tool === 'object' && annots.map(a => <div key={a.id} className='pickable' style={place(a.rect, k)} />)}
        {tool === 'picture' && pictures.map(p => <div key={p.index} className='pickable' style={place(p.rect, k)} />)}
        {framed && <Frame r={framed} k={k} resize={!!picture || !NOTES.test(picked?.kind ?? '')} />}
        {live && live.kind !== 'frame' && <LiveShape live={live} k={k} />}
      </div>}
      {near && reading && fields.map(f => <FieldBox key={f.id} f={f} k={k} tab={tab} />)}
      {children}
    </div>
  )
})
