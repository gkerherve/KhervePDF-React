// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Two PDFs side by side, the words taken out in red, the new ones in
// green, and the list of changes. The two scroll together.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { anchors, endCompare, matching } from '../app/compare.ts'
import { useStore, type Comparison } from '../app/store.ts'
import type { DocInfo, Spot } from '../platform/tauri.ts'
import { PageCanvas } from '../viewer/PageView.tsx'

const GAP = 12
const short = (s: string) => (s.length > 90 ? `${s.slice(0, 88)}…` : s)

function Pane({ info, name, spots, kind, at, k, tops, view, onScroll, pane }: {
  info: DocInfo, name: string, spots: Spot[], kind: 'removed' | 'added', at: number, k: number, tops: number[], view: [number, number],
  onScroll: () => void, pane: React.RefObject<HTMLDivElement | null>,
}) {
  const byPage = useMemo(() => {
    const m = new Map<number, Spot[]>()
    for (const s of spots) { const l = m.get(s.page); if (l) l.push(s); else m.set(s.page, [s]) }
    return m
  }, [spots])
  return (
    <section className='cmp-pane' aria-label={name}>
      <h3 title={info.path ?? name}>{name}</h3>
      <div className='cmp-desk' ref={pane} onScroll={onScroll} tabIndex={0}>
        {info.pages.map((p, i) => {
          const near = tops[i] < view[0] + view[1] * 2 && tops[i] + p.h * k > view[0] - view[1]
          return (
            <div key={i} className='page' style={{ width: p.w * k, height: p.h * k, marginBottom: GAP }}>
              {near && <PageCanvas doc={info.id} rev={info.rev} page={i} scale={k * (window.devicePixelRatio || 1)} />}
              {near && byPage.get(i)?.map((s, j) => (
                <span key={j} className={`cmp-mark ${kind}${s.change === at ? ' now' : ''}`}
                  style={{ left: s.rect[0] * k, top: s.rect[1] * k, width: (s.rect[2] - s.rect[0]) * k, height: (s.rect[3] - s.rect[1]) * k }} />
              ))}
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function Compare() {
  const c = useStore(s => s.compare)
  return c && <Shown key={`${c.a.id}.${c.b.id}`} c={c} />
}

function Shown({ c }: { c: Comparison }) {
  const { a, b, found } = c
  const [at, setAt] = useState(found.changes.length ? 0 : -1)
  const [size, setSize] = useState<[number, number]>([0, 0])
  const [views, setViews] = useState<[number, number]>([0, 0])
  const box = useRef<HTMLDivElement>(null), left = useRef<HTMLDivElement>(null), right = useRef<HTMLDivElement>(null)
  // Panes sent somewhere, until their own scroll has arrived there.
  const led = useRef(new Map<HTMLElement, number>())
  const list = useRef<HTMLOListElement>(null)

  useLayoutEffect(() => {
    const see = () => { const el = left.current; if (el) setSize([el.clientWidth, el.clientHeight]) }
    see()
    const ro = new ResizeObserver(see)
    ro.observe(box.current!)
    return () => ro.disconnect()
  }, [])
  const wide = (d: DocInfo) => Math.max(...d.pages.map(p => p.w))
  const [ka, kb] = [a, b].map(d => Math.max(0.1, (size[0] - 24) / wide(d)))
  const [topsA, topsB] = useMemo(() => ([[a, ka], [b, kb]] as [DocInfo, number][]).map(([d, k]) => {
    let y = GAP
    const tops = d.pages.map(p => { const t = y; y += p.h * k + GAP; return t })
    return [...tops, y]
  }), [a, b, ka, kb])
  const [fa, fb] = useMemo(() => anchors(found.changes.map(x => [topsA[x.a[0]] + x.a[1] * ka, topsB[x.b[0]] + x.b[1] * kb]),
    topsA[topsA.length - 1], topsB[topsB.length - 1]), [found, topsA, topsB, ka, kb])

  const lead = useCallback((el: HTMLElement | null, top: number) => {
    if (!el) return
    const to = Math.round(Math.max(0, Math.min(top, el.scrollHeight - el.clientHeight)))
    if (Math.abs(el.scrollTop - to) < 1) return
    led.current.set(el, to)
    el.scrollTop = to
  }, [])
  const scrolled = (me: 'a' | 'b') => {
    const el = (me === 'a' ? left : right).current!, other = (me === 'a' ? right : left).current
    setViews(v => (me === 'a' ? [el.scrollTop, v[1]] : [v[0], el.scrollTop]))
    const sent = led.current.get(el)
    led.current.delete(el)
    if (sent !== undefined && Math.abs(sent - el.scrollTop) < 2) return
    // A third of the way down is what is being read.
    const eye = el.clientHeight / 3
    lead(other, matching(el.scrollTop + eye, me === 'a' ? fa : fb, me === 'a' ? fb : fa) - eye)
  }
  const show = useCallback((i: number) => {
    const x = found.changes[i]
    if (!x || !left.current) return
    const eye = left.current.clientHeight / 3
    // Each goes to its own place; neither leads the other.
    for (const [el, top] of [[left.current, topsA[x.a[0]] + x.a[1] * ka], [right.current, topsB[x.b[0]] + x.b[1] * kb]] as [HTMLElement, number][]) {
      lead(el, top - eye)
    }
    setViews([left.current.scrollTop, right.current!.scrollTop])
    list.current?.children[i]?.scrollIntoView({ block: 'nearest' })
  }, [found, topsA, topsB, ka, kb, lead])
  const ready = size[0] > 0
  useEffect(() => { if (ready) show(at) }, [at, ready]) // eslint-disable-line react-hooks/exhaustive-deps
  const n = found.changes.length
  const step = useCallback((by: number) => { if (n) setAt(i => (i + by + n) % n) }, [n])
  useEffect(() => {
    box.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('.dlg-backdrop')) return
      // Nothing behind this view may answer, save or change anything.
      e.stopPropagation()
      if (e.key === 'Escape') { e.preventDefault(); endCompare() }
      else if (e.key === 'ArrowRight' || e.key === 'F3') { e.preventDefault(); step(e.shiftKey ? -1 : 1) }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1) }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [step])
  const words = (k: number) => `${k} ${k === 1 ? 'word' : 'words'}`
  return (
    <div className='cmp' role='dialog' aria-modal='true' aria-label='Compare' tabIndex={-1} ref={box}>
      <header>
        <b>{n ? `${n} ${n === 1 ? 'change' : 'changes'}` : 'The words are the same'}</b>
        {n ? <span><i className='removed'>{words(found.removed_words)} taken out</i><i className='added'>{words(found.added_words)} added</i></span> : <span>Pictures and layout are not compared.</span>}
        {n > 0 && <div><button type='button' onClick={() => step(-1)}>‹ Previous</button><em>{at + 1} of {n}</em><button type='button' onClick={() => step(1)}>Next ›</button></div>}
        <button type='button' className='primary' onClick={endCompare}>Close</button>
      </header>
      <div className='cmp-body'>
        {n > 0 && (
          <ol ref={list} aria-label='Changes'>
            {found.changes.map((x, i) => (
              <li key={i}><button type='button' className={i === at ? 'on' : ''} onClick={() => { if (i === at) show(i); else setAt(i) }}>
                <small>Page {x.b[0] + 1}</small>{x.before && <del>{short(x.before)}</del>}{x.after && <ins>{short(x.after)}</ins>}</button></li>
            ))}
          </ol>
        )}
        <Pane info={a} name={c.nameA} spots={found.removed} kind='removed' at={at} k={ka} tops={topsA} view={[views[0], size[1]]} onScroll={() => scrolled('a')} pane={left} />
        <Pane info={b} name={c.nameB} spots={found.added} kind='added' at={at} k={kb} tops={topsB} view={[views[1], size[1]]} onScroll={() => scrolled('b')} pane={right} />
      </div>
    </div>
  )
}
