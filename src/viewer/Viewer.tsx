// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The document: its pages in a scrolling desk, and what the mouse does on
// them with each tool.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as Ptr } from 'react'
import { signHere } from '../ui/Sign.tsx'
import { annotStyle, markSelection, setTool } from '../app/actions.ts'
import { change } from '../app/file.ts'
import { currentTab, getState, patchTab, setState, styleOf, toast, useStore, type Tab } from '../app/store.ts'
import { annotsOf, clampZoom, GO_EVENT, linksOf, picturesOf, PX, textOf, type Go } from '../app/view.ts'
import { openUrl, pdf, type Annot, type EditBlock, type Rect } from '../platform/tauri.ts'
import { askChoice, askText } from '../ui/Dialogs.tsx'
import { box, PageView, type Live } from './PageView.tsx'
import { before, overText, posAt, slice, wordAt, type Pos } from './select.ts'
import { TextEditor, type EditEnd, type EditorHandle, type EditStart } from './TextEditor.tsx'

const GAP = 14, EDGE = 18
type Pt = [number, number]
type Edit = EditStart & { block?: number, annot?: number }
interface Spot { page: number, x: number, y: number }

interface Drag {
  kind: 'select' | 'pan' | 'draw' | 'frame' | 'erase' | 'block'
  start: Spot
  client: Pt
  moved: boolean
  anchor?: [Pos, Pos]
  scroll?: Pt
  handle?: string
  rect?: Rect
  block?: EditBlock
  gone?: Set<number>
}

// Where each page is on the desk, in CSS pixels.
export function layout(pages: { w: number, h: number }[], k: number, cols: number, gap = GAP): { tops: number[], height: number } {
  const tops: number[] = []
  let y = EDGE
  for (let i = 0; i < pages.length; i += cols) {
    const row = pages.slice(i, i + cols)
    row.forEach(() => tops.push(y))
    y += Math.max(...row.map(p => p.h)) * k + gap
  }
  return { tops, height: y - gap + EDGE }
}

const contains = (r: Rect, x: number, y: number, pad = 3) => x >= r[0] - pad && x <= r[2] + pad && y >= r[1] - pad && y <= r[3] + pad
const area = (r: Rect) => (r[2] - r[0]) * (r[3] - r[1])
// The smallest thing under the mouse, so nothing hides inside a big one.
const smallest = <T extends { rect: Rect }>(all: T[], x: number, y: number) => all.filter(a => contains(a.rect, x, y)).sort((a, b) => area(a.rect) - area(b.rect))[0] as T | undefined

function resized(r: Rect, h: string, dx: number, dy: number, keep: boolean): Rect {
  const o: Rect = [...r]
  if (h === 'move') return [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy]
  if (h.includes('w')) o[0] = Math.min(r[0] + dx, r[2] - 4)
  if (h.includes('e')) o[2] = Math.max(r[2] + dx, r[0] + 4)
  if (h.includes('n')) o[1] = Math.min(r[1] + dy, r[3] - 4)
  if (h.includes('s')) o[3] = Math.max(r[3] + dy, r[1] + 4)
  if (keep && h.length === 2) {
    // A corner keeps the shape's proportions.
    const height = (o[2] - o[0]) * (r[3] - r[1]) / (r[2] - r[0])
    if (h.includes('n')) o[1] = o[3] - height; else o[3] = o[1] + height
  }
  return o
}

const DRAWN: Record<string, Live['kind']> = {
  pen: 'ink', line: 'line', arrow: 'arrow', rect: 'rect', ellipse: 'ellipse', text: 'box', stamp: 'box', signature: 'box', image: 'box',
  redact: 'box', whiteout: 'box', crop: 'box', certify: 'box',
}
const MARKS = ['highlight', 'underline', 'strikeout', 'squiggly']

export function Viewer({ tab }: { tab: Tab }) {
  const desk = useRef<HTMLDivElement>(null)
  const tool = useStore(s => s.tool)
  const cols = useStore(s => (s.settings.layout === 'double' ? 2 : 1))
  // Without page breaks the pages touch, as one long sheet.
  const seamless = useStore(s => s.settings.seamless)
  const gap = seamless ? 0 : GAP
  const night = useStore(s => s.settings.night)
  const [size, setSize] = useState<Pt>([0, 0])
  const [top, setTop] = useState(0)
  const [live, setLive] = useState<Live | null>(null)
  const [edit, setEdit] = useState<Edit | null>(null)
  const editor = useRef<EditorHandle>(null)
  const drag = useRef<Drag | null>(null)
  const { info } = tab
  const pages = info.pages

  // The zoom: the user's, or what fits the desk.
  const zoom = useMemo(() => {
    if (!tab.fit || !size[0]) return tab.zoom
    const wide = Math.max(...pages.map(p => p.w)) * cols
    const z = (size[0] - 2 * EDGE - (cols - 1) * gap) / wide / PX
    return clampZoom(tab.fit === 'width' ? z : Math.min(z, (size[1] - 2 * EDGE) / pages[Math.min(tab.page, pages.length - 1)].h / PX))
  }, [tab.fit, tab.zoom, tab.page, size, pages, cols, gap])
  useEffect(() => { if (Math.abs(zoom - tab.zoom) > 1e-4) patchTab(info.id, { zoom }) }, [zoom, tab.zoom, info.id])
  const k = zoom * PX
  const { tops } = useMemo(() => layout(pages, k, cols, gap), [pages, k, cols, gap])

  useLayoutEffect(() => {
    const el = desk.current!
    const see = () => setSize([el.clientWidth, el.clientHeight])
    see()
    const ro = new ResizeObserver(see)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The place on the page stays when the zoom or the layout changes.
  const spot = useRef<{ page: number, y: number }>({ page: tab.page, y: 0 })
  const now = useRef({ tops, k, pages, gap, cols })
  now.current = { tops, k, pages, gap, cols }
  useLayoutEffect(() => {
    const el = desk.current!
    if (!size[0]) return
    const p = Math.min(spot.current.page, pages.length - 1)
    el.scrollTop = tops[p] - gap + spot.current.y * k
  }, [k, cols, gap, size[0] > 0]) // eslint-disable-line react-hooks/exhaustive-deps
  const onScroll = useCallback(() => {
    const el = desk.current!
    const { tops, k, gap, cols } = now.current
    // The first page of the row at a height.
    const at = (y: number) => { let p = 0; while (p + cols < tops.length && tops[p + cols] <= y) p += cols; return p }
    const p = at(el.scrollTop + gap)
    spot.current = { page: p, y: (el.scrollTop - tops[p] + gap) / k }
    setTop(el.scrollTop)
    let page = at(el.scrollTop + el.clientHeight / 3)
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) page = Math.max(page, at(el.scrollTop + el.clientHeight - 60))
    const t = getState().tabs.find(t => t.info.id === info.id)
    if (t && Math.floor(t.page / cols) !== page / cols) patchTab(info.id, { page })
  }, [info.id])
  useEffect(() => {
    const go = (e: Event) => {
      const { page, y } = (e as CustomEvent<Go>).detail
      const { tops, k, gap } = now.current
      const el = desk.current
      if (el && tops[page] !== undefined) el.scrollTop = tops[page] - gap + (y === undefined ? 0 : Math.max(0, y * k - el.clientHeight / 4))
    }
    window.addEventListener(GO_EVENT, go)
    return () => window.removeEventListener(GO_EVENT, go)
  }, [])

  // Ctrl+wheel and a trackpad pinch zoom.
  useEffect(() => {
    const el = desk.current!
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const t = currentTab()
      if (t) patchTab(t.info.id, { zoom: clampZoom(t.zoom * Math.exp(-Math.max(-40, Math.min(40, e.deltaY)) * 0.01)), fit: null })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  // The style box follows the picked annotation.
  const pick = tab.annot
  useEffect(() => {
    let on = true
    if (!pick) { setState({ pickedAnnot: null }); return }
    void annotsOf(tab, pick.page).then(all => { if (on) setState({ pickedAnnot: all.find(a => a.id === pick.id) ?? null }) }).catch(() => {})
    return () => { on = false }
  }, [pick?.id, pick?.page, info.rev]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setEdit(null); setLive(null) }, [tool])

  // ----- the mouse -----

  const spotIn = (el: Element, page: number, e: { clientX: number, clientY: number }): Spot => {
    const r = el.getBoundingClientRect()
    return { page, x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k }
  }
  const locate = (e: { clientX: number, clientY: number }): Spot | null => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-page]')
    return el ? spotIn(el, Number((el as HTMLElement).dataset.page), e) : null
  }
  const onPage = (page: number, e: { clientX: number, clientY: number }): Spot => {
    const s = spotIn(desk.current!.querySelector(`[data-page="${page}"]`)!, page, e)
    const { w, h } = pages[page]
    return { page, x: Math.max(0, Math.min(w, s.x)), y: Math.max(0, Math.min(h, s.y)) }
  }

  const select = async (a: Pos, b: Pos) => {
    const [from, to] = before(a, b) <= 0 ? [a, b] : [b, a]
    const out: Tab['selection'] = []
    for (let page = from.page; page <= to.page; page++) {
      const part = slice(await textOf(tab, page), page === from.page ? from : null, page === to.page ? to : null)
      if (part.rects.length) out.push({ page, ...part })
    }
    patchTab(info.id, { selection: out })
  }

  const down = async (e: Ptr) => {
    if (e.button === 1) { e.preventDefault(); drag.current = { kind: 'pan', start: { page: 0, x: 0, y: 0 }, client: [e.clientX, e.clientY], moved: false, scroll: [desk.current!.scrollLeft, desk.current!.scrollTop] }; desk.current!.setPointerCapture(e.pointerId); return }
    if (e.button !== 0 || (e.target as Element).closest('.field, .text-edit')) return
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    if (edit) { editor.current?.keep(); return }
    const s = locate(e)
    const client: Pt = [e.clientX, e.clientY]
    const handle = (e.target as HTMLElement).dataset.handle
    const hold = (d: Omit<Drag, 'client' | 'moved'>) => { drag.current = { ...d, client, moved: false } }
    desk.current!.setPointerCapture(e.pointerId)
    if (!s) { patchTab(info.id, { selection: [], annot: null, picture: null }); return }

    if (tool === 'hand') { hold({ kind: 'pan', start: s, scroll: [desk.current!.scrollLeft, desk.current!.scrollTop] }); return }
    if (tool === 'select' || MARKS.includes(tool)) {
      const clicks = e.detail
      // Held from now, so moves before the page's text arrives are not lost.
      hold({ kind: 'select', start: s })
      const mine = drag.current
      if (!e.shiftKey) patchTab(info.id, { selection: [] })
      const lines = await textOf(tab, s.page).catch(() => [])
      const p = posAt(lines, s.page, s.x, s.y)
      if (!p || !mine) return
      let ends: [Pos, Pos] = [p, p]
      if (clicks === 2 && overText(lines, s.x, s.y)) ends = wordAt(lines, p)
      else if (clicks > 2) ends = [{ ...p, ch: 0 }, { ...p, ch: lines[p.line].xs.length - 1 }]
      mine.anchor = ends
      if (clicks > 1) { mine.moved = true; await select(...ends) }
      return
    }
    if (tool === 'object' || tool === 'picture') {
      const framed = tool === 'object' ? tab.annot : tab.picture
      const all: { rect: Rect, id?: number, index?: number }[] = tool === 'object' ? await annotsOf(tab, s.page) : await picturesOf(tab, s.page)
      const isPicked = (a: { id?: number, index?: number }) => framed?.page === s.page && ('id' in framed ? framed.id === a.id : framed.index === a.index)
      const own = all.find(isPicked)
      const hit = own && (handle || contains(own.rect, s.x, s.y)) ? own : smallest(all, s.x, s.y)
      if (tool === 'object') patchTab(info.id, { annot: hit ? { page: s.page, id: hit.id! } : null })
      else patchTab(info.id, { picture: hit ? { page: s.page, index: hit.index! } : null })
      if (hit) hold({ kind: 'frame', start: s, handle: handle ?? 'move', rect: hit.rect })
      return
    }
    if (tool === 'erase') { hold({ kind: 'erase', start: s, gone: new Set() }); void erase(s); return }
    if (tool === 'edit_text' || tool === 'move_text') {
      const b = await pdf<EditBlock | null>('text_block_at', { doc: info.id, page: s.page, x: s.x, y: s.y }).catch(() => null)
      if (!b) { toast('There is no text to change here. A scanned page holds a picture of its text.'); return }
      if (tool === 'move_text') { hold({ kind: 'block', start: s, rect: b.rect, block: b }); setLive({ page: s.page, kind: 'box', tool, points: [[b.rect[0], b.rect[1]], [b.rect[2], b.rect[3]]] }); return }
      setEdit({ page: s.page, rect: b.rect, text: b.lines.join('\n'), size: b.size, color: b.color, pitch: b.pitch, family: b.family, bold: b.bold, italic: b.italic, font: b.font, wrap: false, block: b.block })
      return
    }
    if (tool === 'note') {
      const text = await askText('Sticky note', 'Note', '', 'area')
      if (text?.trim()) await change('add_annot', { page: s.page, annot: { kind: 'note', at: [s.x, s.y], text }, style: annotStyle('note') }, tab)
      return
    }
    if (DRAWN[tool]) { hold({ kind: 'draw', start: s }); setLive({ page: s.page, kind: DRAWN[tool], tool, points: [[s.x, s.y]] }) }
  }

  const erase = async (s: Spot) => {
    const d = drag.current
    const hit = smallest(await annotsOf(tab, s.page), s.x, s.y)
    if (!hit || !d?.gone || d.gone.has(hit.id)) return
    d.gone.add(hit.id)
    await change('delete_annot', { page: s.page, id: hit.id }, tab)
  }

  const move = async (e: Ptr) => {
    const d = drag.current
    if (!d) return
    if (!(e.buttons & 5)) { void up(e); return }
    if (Math.hypot(e.clientX - d.client[0], e.clientY - d.client[1]) > 3) d.moved = true
    if (!d.moved) return
    if (d.kind === 'pan') {
      desk.current!.scrollLeft = d.scroll![0] - (e.clientX - d.client[0])
      desk.current!.scrollTop = d.scroll![1] - (e.clientY - d.client[1])
      return
    }
    if (d.kind === 'select') {
      const el = desk.current!, r = el.getBoundingClientRect()
      if (e.clientY > r.bottom - 24) el.scrollTop += 24; else if (e.clientY < r.top + 24) el.scrollTop -= 24
      const s = locate(e)
      if (!s || !d.anchor) return
      const p = posAt(await textOf(tab, s.page), s.page, s.x, s.y)
      if (!p || drag.current !== d) return
      const [a, b] = d.anchor
      await (before(p, a) < 0 ? select(p, b) : select(a, before(p, b) > 0 ? p : b))
      return
    }
    if (d.kind === 'erase') { const s = locate(e); if (s) void erase(s); return }
    const s = onPage(d.start.page, e)
    if (d.kind === 'draw') {
      let to: Pt = [s.x, s.y]
      if (e.shiftKey && tool !== 'pen') {
        const dx = s.x - d.start.x, dy = s.y - d.start.y
        if (tool === 'line' || tool === 'arrow') {
          const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI / 4, len = Math.hypot(dx, dy)
          to = [d.start.x + Math.cos(a) * len, d.start.y + Math.sin(a) * len]
        } else { const m = Math.max(Math.abs(dx), Math.abs(dy)); to = [d.start.x + Math.sign(dx) * m, d.start.y + Math.sign(dy) * m] }
      }
      setLive(l => l && { ...l, points: tool === 'pen' ? [...l.points, to] : [l.points[0], to] })
      return
    }
    const dx = s.x - d.start.x, dy = s.y - d.start.y
    const r = resized(d.rect!, d.handle ?? 'move', dx, dy, tool === 'picture' !== e.shiftKey)
    setLive({ page: d.start.page, kind: d.kind === 'block' ? 'box' : 'frame', tool, points: [[r[0], r[1]], [r[2], r[3]]] })
  }

  const up = async (e: Ptr) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    const shown = live
    if (d.kind === 'select') {
      if (MARKS.includes(tool)) { await markSelection(tool); return }
      if (!d.moved) await click(d.start)
      return
    }
    if (d.kind === 'pan') { if (!d.moved && tool === 'hand') await click(d.start); return }
    if (d.kind === 'frame') {
      if (d.moved && shown) {
        const rect = box(shown.points)
        if (tab.annot) await change('patch_annot', { page: d.start.page, id: tab.annot.id, patch: { rect } }, tab)
        else if (tab.picture) { patchTab(info.id, { picture: null }); await change('move_picture', { page: d.start.page, index: tab.picture.index, rect }, tab) }
      }
      setLive(null)
      return
    }
    if (d.kind === 'block') {
      if (d.moved && shown) await change('move_block', { page: d.start.page, block: d.block!.block, dx: shown.points[0][0] - d.rect![0], dy: shown.points[0][1] - d.rect![1] }, tab)
      setLive(null)
      return
    }
    if (d.kind === 'draw' && shown) await finish(shown, d.moved, e.shiftKey)
    if (d.kind === 'draw') setLive(null)
  }

  // A click while reading: a link, or a note to read and change.
  const click = async (s: Spot) => {
    const note = smallest((await annotsOf(tab, s.page)).filter(a => a.kind === 'note'), s.x, s.y)
    if (note) { await editNote(note, s.page); return }
    const l = (await linksOf(tab, s.page)).find(l => contains(l.rect, s.x, s.y, 0))
    if (!l) return
    if (l.page !== null) { window.dispatchEvent(new CustomEvent<Go>(GO_EVENT, { detail: { page: l.page, y: l.y ?? undefined } })); return }
    if (!l.uri) return
    if (!/^(https?|mailto):/i.test(l.uri)) { toast(`This link is not opened from a PDF: ${l.uri}`); return }
    if (await askChoice('Open this link?', l.uri, ['Open', 'Cancel']) === 0) await openUrl(l.uri)
  }
  const editNote = async (a: Annot, page: number) => {
    const text = await askText('Sticky note', a.author || 'Note', a.text, 'area')
    if (text !== null && text !== a.text) await (text.trim() ? change('patch_annot', { page, id: a.id, patch: { text } }, tab) : change('delete_annot', { page, id: a.id }, tab))
  }

  const finish = async (l: Live, moved: boolean, _shift: boolean) => {
    const { page } = l
    const add = (annot: Record<string, unknown>, style: Record<string, unknown> = annotStyle(tool)) => change('add_annot', { page, annot, style }, tab)
    const [a] = l.points
    let r = box(l.points)
    const payload = getState().payload
    // A click puts the thing down at a usual size, inside the page.
    const usual = (w: number, h: number): Rect => {
      const p = pages[page], x = Math.max(0, Math.min(a[0], p.w - w)), y = Math.max(0, Math.min(a[1], p.h - h))
      return [x, y, x + w, y + h]
    }
    const inside = (w: number, h: number): Rect => {
      // In the dragged box, keeping the proportions.
      const f = Math.min((r[2] - r[0]) / w, (r[3] - r[1]) / h)
      return [r[0], r[1], r[0] + w * f, r[1] + h * f]
    }
    const small = !moved || r[2] - r[0] < 4 || r[3] - r[1] < 4
    if (tool === 'pen') { if (l.points.length > 1) await add({ kind: 'ink', strokes: [l.points] }); return }
    if (tool === 'line' || tool === 'arrow') { if (moved) await add({ kind: tool, from: a, to: l.points[l.points.length - 1] }); return }
    if (tool === 'rect' || tool === 'ellipse') { if (!small) await add({ kind: tool, rect: r }); return }
    if (tool === 'whiteout') { if (!small) await add({ kind: 'rect', rect: r }, { color: [1, 1, 1], fill: [1, 1, 1], width: 0, opacity: 1 }); return }
    if (tool === 'redact') { if (!small) await add({ kind: 'redact', rects: [r] }); return }
    if (tool === 'text') {
      const st = styleOf('text')
      if (small) r = usual(Math.min(220, pages[page].w - 10), st.size * 1.4)
      setEdit({ page, rect: r, text: '', size: st.size, color: st.color, pitch: st.size * 1.2, wrap: true })
      return
    }
    if (tool === 'certify') { await signHere(tab, page, small ? usual(210, 60) : r); return }
    if (tool === 'stamp') { if (await add({ kind: 'stamp', rect: small ? usual(170, 45) : r, name: payload })) setTool('object'); return }
    if (tool === 'signature') {
      const strokes = getState().settings.signature
      if (!strokes) return
      const high = Math.max(0.05, ...strokes.flat().map(p => p[1]))
      const s = small ? usual(150, 150 * high) : inside(1, high)
      const w = s[2] - s[0]
      if (await add({ kind: 'ink', strokes: strokes.map(q => q.map(([x, y]) => [s[0] + x * w, s[1] + y * w])) })) setTool('object')
      return
    }
    if (tool === 'image') {
      try {
        const [w, h] = await pdf<[number, number]>('image_size', { path: payload })
        const f = Math.min(1, pages[page].w * 0.6 / (w * 0.75), pages[page].h * 0.6 / (h * 0.75)) * 0.75
        if (await change('insert_image', { page, path: payload, rect: small ? usual(w * f, h * f) : inside(w, h) }, tab)) setTool('picture')
      } catch (e) { toast(String(e)) }
      return
    }
    if (tool === 'crop' && !small) {
      const b = await askChoice('Crop', 'Keep only this area? What is outside is hidden, not removed: Remove Crop brings it back.', ['This Page', 'Every Page', 'Cancel'])
      if (b < 2) await change('crop', { pages: b === 0 ? [page] : pages.map((_, i) => i), rect: r }, tab)
      setTool('select')
    }
  }

  const dbl = async (e: React.MouseEvent) => {
    if (tool !== 'object') return
    const s = locate(e)
    if (!s) return
    const hit = smallest(await annotsOf(tab, s.page), s.x, s.y)
    if (!hit) return
    if (hit.kind === 'text') setEdit({ page: s.page, rect: hit.rect, text: hit.text, size: hit.size, color: hit.color ?? [0, 0, 0], pitch: hit.size * 1.2, wrap: true, annot: hit.id })
    else await editNote(hit, s.page)
  }

  const keep = async (v: EditEnd) => {
    const x = edit!
    setEdit(null)
    if (x.block !== undefined) {
      const style: Record<string, unknown> = {}
      if (v.family !== x.family) style.family = v.family
      if (v.size !== x.size) style.size = v.size
      if (v.bold !== x.bold) style.bold = v.bold
      if (v.italic !== x.italic) style.italic = v.italic
      if (v.color.some((c, i) => Math.abs(c - x.color[i]) > 0.003)) style.color = v.color
      if (v.text !== x.text || Object.keys(style).length) await change('replace_block', { page: x.page, block: x.block, text: v.text, style }, tab)
      return
    }
    const rect: Rect = [x.rect[0], x.rect[1], x.rect[2], Math.max(x.annot === undefined ? 0 : x.rect[3], x.rect[1] + v.height + 4)]
    if (x.annot !== undefined) {
      if (!v.text.trim()) await change('delete_annot', { page: x.page, id: x.annot }, tab)
      else await change('patch_annot', { page: x.page, id: x.annot, patch: { text: v.text, size: v.size, color: v.color, rect } }, tab)
    } else if (v.text.trim()) {
      await change('add_annot', { page: x.page, annot: { kind: 'text', rect, text: v.text }, style: { ...annotStyle('text'), size: v.size, color: v.color } }, tab)
    }
  }
  const drop = () => {
    const x = edit!
    setEdit(null)
    if (x.block !== undefined) void change('replace_block', { page: x.page, block: x.block, text: '' }, tab)
    else if (x.annot !== undefined) void change('delete_annot', { page: x.page, id: x.annot }, tab)
  }

  // Only the pages near the window are drawn.
  const isNear = (i: number) => tops[i] < top + size[1] * 2 && tops[i] + pages[i].h * k > top - size[1]
  const rows = []
  for (let i = 0; i < pages.length; i += cols) rows.push(pages.slice(i, i + cols).map((_, j) => i + j))
  return (
    <div ref={desk} className={`desk tool-${tool} night-${night}${seamless ? ' seamless' : ''}`} tabIndex={-1} onScroll={onScroll} onPointerDown={e => { void down(e) }} onPointerMove={e => { void move(e) }}
      onPointerUp={e => { void up(e) }} onPointerCancel={() => { drag.current = null; setLive(null) }} onDoubleClick={e => { void dbl(e) }}>
      <div className='sheets' style={{ padding: `${EDGE}px ${EDGE}px`, gap }}>
        {rows.map(row => (
          <div className='row' key={row[0]} style={{ gap }}>
            {row.map(i => (
              <PageView key={i} tab={tab} page={i} k={k} near={isNear(i)} live={live?.page === i ? live : null}>
                {edit?.page === i && <TextEditor handle={editor} start={edit} k={k} onKeep={v => { void keep(v) }} onCancel={() => setEdit(null)}
                  onDelete={edit.block !== undefined || edit.annot !== undefined ? drop : undefined} />}
              </PageView>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
