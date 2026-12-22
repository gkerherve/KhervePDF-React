// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Moving about in the document: pages, zoom, the text of a page, finding
// words and the slideshow.
import { pdf, type Annot, type Field, type PageLink, type Picture, type TextLine } from '../platform/tauri.ts'
import { currentTab, getState, patchTab, setState, type Tab } from './store.ts'

// CSS pixels to a point at 100 %.
export const PX = 96 / 72
export const GO_EVENT = 'kpdf-go'
export const SHOW_EVENT = 'kpdf-slideshow'
export interface Go { page: number, y?: number, smooth?: boolean }

// Scrolls the document to a page (and a height on it, in points).
export function goTo(page: number, y?: number): void {
  const t = currentTab()
  if (!t) return
  const p = Math.max(0, Math.min(page, t.info.pages.length - 1))
  patchTab(t.info.id, { page: p })
  requestAnimationFrame(() => window.dispatchEvent(new CustomEvent<Go>(GO_EVENT, { detail: { page: p, y } })))
}
// The page a turn forward (1) or back (-1) leads to: the next page, or
// the first of the next pair when two are side by side.
export const turned = (page: number, by: number, cols: number) => (Math.floor(page / cols) + by) * cols
export const across = () => (getState().settings.layout === 'double' ? 2 : 1)
export function turnPage(by: number): void {
  const t = currentTab()
  const to = t ? turned(t.page, by, across()) : -1
  if (t && to >= 0 && to < t.info.pages.length) goTo(to)
}
export const startSlideshow = () => window.dispatchEvent(new Event(SHOW_EVENT))

export const clampZoom = (z: number) => Math.max(0.1, Math.min(8, z))
export function setZoom(by: number): void {
  const t = currentTab()
  if (t) patchTab(t.info.id, { zoom: clampZoom(t.zoom * by), fit: null })
}

// Asked once per page and state of the document.
const asked = new Map<string, Promise<unknown>>()
function once<T>(key: string, f: () => Promise<T>): Promise<T> {
  let p = asked.get(key) as Promise<T> | undefined
  if (!p) {
    if (asked.size > 400) asked.clear()
    p = f()
    p.catch(() => asked.delete(key))
    asked.set(key, p)
  }
  return p
}
const of = <T,>(op: string) => (t: Tab, page: number) => once(`${op}${t.info.id}.${t.info.rev}.${page}`, () => pdf<T[]>(op, { doc: t.info.id, page }))
export const textOf = of<TextLine>('text')
export const linksOf = of<PageLink>('links')
export const annotsOf = of<Annot>('annots')
export const fieldsOf = of<Field>('fields')
export const picturesOf = of<Picture>('pictures')

let run = 0
export async function findText(text: string): Promise<void> {
  const mine = ++run
  const t = currentTab()
  setState({ find: { ...getState().find, text, hits: [], at: -1, busy: !!text.trim() } })
  if (!t || !text.trim()) return
  // From the page on screen, then round again from the start.
  const n = t.info.pages.length
  const order = Array.from({ length: n }, (_, i) => (t.page + i) % n)
  for (const page of order) {
    const rects = await pdf<[number, number, number, number][]>('search', { doc: t.info.id, page, text }).catch(() => [])
    if (mine !== run) return
    if (!rects.length) continue
    const f = getState().find
    const now = f.hits[f.at]
    const hits = [...f.hits, ...rects.map(rect => ({ page, rect }))].sort((a, b) => a.page - b.page)
    const at = now ? hits.indexOf(now) : 0
    setState({ find: { ...f, hits, at } })
    if (!now) goTo(page, rects[0][1])
  }
  if (mine === run) setState({ find: { ...getState().find, busy: false } })
}
export function stepFind(by: number): void {
  const f = getState().find
  if (!f.hits.length) return
  const at = (f.at + by + f.hits.length) % f.hits.length
  setState({ find: { ...f, at } })
  goTo(f.hits[at].page, f.hits[at].rect[1])
}
export function closeFind(): void {
  run++
  setState({ find: { open: false, text: '', hits: [], at: -1, busy: false } })
}
