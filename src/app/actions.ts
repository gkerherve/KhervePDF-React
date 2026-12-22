// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// What each ribbon command does (runAction), and which are "on".
import { askChoice, askForm, askText, showInfo } from '../ui/Dialogs.tsx'
import { digitalSignature } from '../ui/Sign.tsx'
import { showGuide } from '../ui/Guide.tsx'
import { AboutText } from '../ui/About.tsx'
import { baseName, openUrl, pdf, pickFolder, pickOpen, pickSave, type Field, type Meta, type OutlineItem, type Rgb } from '../platform/tauri.ts'
import { busy, change, clearRecent, closeTab, newDoc, openDialog, openFile, redacted, saveTab, settled, stem } from './file.ts'
import { startCompare } from './compare.ts'
import { showConnect } from '../mcp/Connect.tsx'
import { openHistory } from './history.ts'
import { recognise } from './ocr.ts'
import { printTab } from './print.ts'
import { toggleReadAloud, isReading } from './speech.ts'
import { currentTab, getState, NO_FIND, patchTab, setSettings, setState, styleOf, toast, type Settings, type Tab, type Tool } from './store.ts'
import { checkUpdate } from './update.ts'
import { goTo, setZoom, startSlideshow, textOf } from './view.ts'
import { COMMANDS } from '../ui/ribbonModel.ts'
import { createElement } from 'react'

const NO_DOC = new Set(['new', 'open', 'clear_recent', 'theme_light', 'theme_dark', 'ribbon_fold', 'reading', 'user_guide', 'update', 'auto_update',
  'about', 'side_pages', 'side_outline', 'comments', 'night_off', 'night_dark', 'night_invert', 'night_sepia', 'signature_new'])
// Tools that act at once on text that is already selected.
const MARKUP: Partial<Record<Tool, string>> = { highlight: 'highlight', underline: 'underline', strikeout: 'strikeout', squiggly: 'squiggly', redact: 'redact' }

export const hex = (c: Rgb) => '#' + c.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('')
export const unhex = (h: string): Rgb => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255) as Rgb

export function annotStyle(tool: string) {
  const s = styleOf(tool)
  return { color: s.color, fill: s.fill, width: s.width, opacity: s.opacity, size: s.size, author: getState().settings.author }
}

export function setTool(tool: Tool, payload = ''): void {
  setState({ tool, payload })
  const t = currentTab()
  if (t) patchTab(t.info.id, { annot: null, picture: null })
}

export async function markSelection(kind: string): Promise<void> {
  const t = currentTab()
  if (!t) return
  const sel = t.selection
  for (const s of sel) await change('add_annot', { page: s.page, annot: { kind, rects: s.rects }, style: annotStyle(kind) }, t)
}

const picked = (t: Tab) => (t.picked.length ? [...t.picked].sort((a, b) => a - b) : [t.page])
const pagesText = (p: number[]) => (p.length === 1 ? `page ${p[0] + 1}` : `${p.length} pages`)

// "1-3, 7" → [0, 1, 2, 6]; null when it is not that.
export function parsePages(text: string, count: number): number[] | null {
  const out = new Set<number>()
  for (const part of text.split(',').map(s => s.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(part)
    if (!m) return null
    const a = Number(m[1]), b = Number(m[2] ?? m[1])
    if (a < 1 || b > count || a > b) return null
    for (let i = a; i <= b; i++) out.add(i - 1)
  }
  return out.size ? [...out].sort((a, b) => a - b) : null
}

export async function newSignature(): Promise<boolean> {
  const r = await askForm('Your signature', [{ id: 's', label: '', kind: 'signature' }], 'Keep', 'Sign with the mouse or trackpad. It is kept on this computer only.')
  if (!r?.s) return false
  const strokes = JSON.parse(r.s) as [number, number][][]
  const all = strokes.flat()
  const x0 = Math.min(...all.map(p => p[0])), x1 = Math.max(...all.map(p => p[0])), y0 = Math.min(...all.map(p => p[1]))
  const w = Math.max(1, x1 - x0)
  setSettings({ signature: strokes.map(s => s.map(([x, y]) => [(x - x0) / w, (y - y0) / w])) })
  return true
}

type Handler = (t: Tab) => unknown
const HANDLERS: Record<string, Handler> = {
  save: t => saveTab(t),
  save_as: t => saveTab(t, true),
  save_small: t => saveTab(t, true, { compress: true }),
  close_tab: t => closeTab(t),
  print: t => printTab(t),
  undo: t => change('undo', {}, t),
  redo: t => change('redo', {}, t),
  copy: async t => {
    const text = t.selection.map(s => s.text).join('\n')
    if (text) { await navigator.clipboard.writeText(text); toast('Copied', 1500) } else toast('Select some text first.')
  },
  select_all: async t => {
    const lines = await textOf(t, t.page)
    if (!lines.length) { toast('This page has no text to select.'); return }
    patchTab(t.info.id, { selection: [{ page: t.page, rects: lines.map(l => l.rect), text: lines.map(l => l.text).join('\n') }] })
  },
  delete: t => {
    if (t.annot) { void change('delete_annot', t.annot, t); patchTab(t.info.id, { annot: null }) }
    else if (t.picture) { void change('delete_picture', t.picture, t); patchTab(t.info.id, { picture: null }) }
  },
  find: () => {
    setState({ find: { ...getState().find, open: true } })
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.findbar input')?.select())
  },
  signature: async () => { if (getState().settings.signature || await newSignature()) { setTool('signature'); toast('Drag where the signature goes, or click.') } },
  flatten: async t => {
    if (await askChoice('Flatten', 'Annotations and form fields become part of the pages: nobody can change or remove them afterwards. Undo still works until you close the document.', ['Flatten', 'Cancel']) === 0)
      await change('flatten', { annots: true, widgets: true }, t)
  },
  insert_image: async () => { const [p] = await pickOpen('picture'); if (p) { setTool('image', p); toast('Drag where the picture goes, or click to put it at its own size.') } },
  delete_text: async t => {
    if (!t.selection.length) { setTool('select'); toast('Select the text to delete first.'); return }
    for (const s of t.selection) await change('delete_text', { page: s.page, rects: s.rects }, t)
  },
  apply_redact: async t => {
    if (await askChoice('Apply redactions', 'What the marks cover is removed for good, once you save.', ['Remove', 'Cancel']) === 0 && await change('apply_redactions', {}, t)) redacted.add(t.info.id)
  },
  highlight_fields: async t => {
    if (!t.info.has_form) { toast('This PDF has no form to fill in. Use a Text Box to write on it.'); return }
    setTool('select')
    for (let page = 0; page < t.info.pages.length; page++) {
      const f = (await pdf<Field[]>('fields', { doc: t.info.id, page })).find(f => !f.readonly && f.kind !== 'button')
      if (!f) continue
      goTo(page, f.rect[1])
      setTimeout(() => document.querySelector<HTMLElement>(`[data-field="${f.id}"]`)?.focus(), 400)
      return
    }
  },
  page_insert: async t => { if (await change('insert_blank', { before: t.page + 1 }, t)) goTo(t.page + 1) },
  page_file: async t => {
    let at = t.page + 1
    for (const path of await pickOpen('any', true)) {
      const had = getState().tabs.find(x => x.info.id === t.info.id)?.info.pages.length ?? 0
      if (!(await change('insert_file', { path, before: at }, t))) return
      at += (getState().tabs.find(x => x.info.id === t.info.id)?.info.pages.length ?? 0) - had
    }
    if (at > t.page + 1) goTo(t.page + 1)
  },
  page_delete: async t => { const pages = picked(t); if (await change('delete_pages', { pages }, t)) { patchTab(t.info.id, { picked: [] }); toast(`Deleted ${pagesText(pages)}. Undo brings ${pages.length > 1 ? 'them' : 'it'} back.`) } },
  page_duplicate: t => change('duplicate_page', { page: t.page }, t),
  rotate_l: t => change('rotate_pages', { pages: picked(t), by: -90 }, t),
  rotate_r: t => change('rotate_pages', { pages: picked(t), by: 90 }, t),
  page_up: async t => { if (t.page > 0 && await change('move_page', { from: t.page, to: t.page - 1 }, t)) goTo(t.page - 1) },
  page_down: async t => { if (t.page < t.info.pages.length - 1 && await change('move_page', { from: t.page, to: t.page + 1 }, t)) goTo(t.page + 1) },
  extract: async t => {
    const r = await askText('Extract pages', 'Pages, such as 1-3, 7', picked(t).map(p => p + 1).join(', '))
    if (r === null) return
    const pages = parsePages(r, t.info.pages.length)
    if (!pages) { toast(`Write page numbers between 1 and ${t.info.pages.length}, such as 1-3, 7.`); return }
    const path = await pickSave(`${stem(t)} - extract.pdf`)
    if (path) await busy('Extracting…', async () => { await settled(); await pdf('extract', { doc: t.info.id, pages, path }); await openFile(path) })
  },
  split: async t => {
    const r = await askText('Split', 'Pages in each new PDF', '1', 'number')
    const every = Math.floor(Number(r))
    if (r === null || !(every >= 1)) return
    const dir = await pickFolder('Choose the folder for the new PDFs')
    if (dir) await busy('Splitting…', async () => { await settled(); toast(`${await pdf<number>('split', { doc: t.info.id, every, dir, stem: stem(t) })} PDFs written in ${baseName(dir)}`) })
  },
  export_png: async t => {
    const r = await askForm('Pages as pictures', [
      { id: 'pages', label: 'Pages', value: `1-${t.info.pages.length}` },
      { id: 'dpi', label: 'Dots per inch', kind: 'select', value: '200', options: [['96', '96 (screen)'], ['200', '200 (good)'], ['300', '300 (print)'], ['600', '600 (very fine)']] }], 'Choose Folder…')
    if (!r) return
    const pages = parsePages(r.pages, t.info.pages.length)
    if (!pages) { toast('Write page numbers such as 1-3, 7.'); return }
    const dir = await pickFolder('Choose the folder for the pictures')
    if (dir) await busy('Exporting…', async () => { await settled(); toast(`${await pdf<number>('export_png', { doc: t.info.id, pages, dpi: Number(r.dpi), dir, stem: stem(t) })} pictures written in ${baseName(dir)}`) })
  },
  export_txt: async t => {
    const path = await pickSave(`${stem(t)}.txt`, 'txt')
    if (path) await busy('Exporting…', async () => { await settled(); await pdf('export_text', { doc: t.info.id, path }); toast(`Saved ${baseName(path)}`) })
  },
  uncrop: t => change('uncrop', { pages: picked(t) }, t),
  page_numbers: async t => {
    const r = await askForm('Page numbers', [
      { id: 'text', label: 'Text', value: '{n}', hint: '{n} is the page’s number, {N} how many pages there are. Example: Page {n} of {N}' },
      { id: 'place', label: 'Where', kind: 'select', value: 'bottom-center', options: [['top-left', 'Top left'], ['top-center', 'Top middle'], ['top-right', 'Top right'], ['bottom-left', 'Bottom left'], ['bottom-center', 'Bottom middle'], ['bottom-right', 'Bottom right']] },
      { id: 'first', label: 'First number', kind: 'number', value: '1' },
      { id: 'digits', label: 'Digits', kind: 'number', value: '1', hint: '6 gives Bates numbers: 000001' },
      { id: 'skip', label: 'Not on the first page', kind: 'check' },
      { id: 'size', label: 'Size', kind: 'number', value: '10' }, { id: 'color', label: 'Colour', kind: 'color', value: '#000000' }], 'Add')
    if (!r?.text) return
    const pages = t.info.pages.map((_, i) => i).slice(r.skip ? 1 : 0)
    await change('mark_pages', { mark: { text: r.text, place: r.place, first: Math.round(Number(r.first)) || 0, digits: Math.min(12, Math.max(0, Math.round(Number(r.digits)) || 0)), size: Number(r.size) || 10, color: unhex(r.color), pages } }, t)
  },
  watermark: async t => {
    const r = await askForm('Watermark', [
      { id: 'text', label: 'Text', value: 'DRAFT' }, { id: 'size', label: 'Size', kind: 'number', value: '90' },
      { id: 'angle', label: 'Turned by (degrees)', kind: 'number', value: '45' }, { id: 'opacity', label: 'Strength (%)', kind: 'number', value: '18' },
      { id: 'color', label: 'Colour', kind: 'color', value: '#c62828' }], 'Add')
    if (!r?.text) return
    await change('mark_pages', { mark: { text: r.text, place: 'center', size: Number(r.size) || 90, angle: Number(r.angle) || 0, opacity: Math.min(1, Math.max(0.02, Number(r.opacity) / 100 || 0.18)), color: unhex(r.color), bold: true } }, t)
  },
  bookmark_add: async t => {
    const title = await askText('Bookmark this page', 'Name', t.selection[0]?.text.split('\n')[0].slice(0, 80) || `Page ${t.page + 1}`)
    if (!title) return
    const items: OutlineItem[] = [...t.info.outline]
    const at = items.findIndex(i => (i.page ?? -1) > t.page)
    items.splice(at < 0 ? items.length : at, 0, { title, page: t.page, children: [] })
    if (await change('set_outline', { items }, t)) setSettings({ side: 'outline' })
  },
  properties: async t => {
    const m = await pdf<Meta>('meta', { doc: t.info.id })
    const about = [m.format, m.producer && `Made by ${m.producer}`, `${t.info.pages.length} pages`, m.encryption && m.encryption !== 'None' && `Encryption: ${m.encryption}`].filter(Boolean).join(' · ')
    const r = await askForm('Properties', [
      { id: 'title', label: 'Title', value: m.title }, { id: 'author', label: 'Author', value: m.author },
      { id: 'subject', label: 'Subject', value: m.subject }, { id: 'keywords', label: 'Keywords', value: m.keywords }], 'OK', about)
    if (r && (['title', 'author', 'subject', 'keywords'] as const).some(k => r[k] !== m[k])) await change('set_meta', { meta: r }, t)
  },
  password: async t => {
    const r = await askForm('Password', [{ id: 'a', label: 'New password', kind: 'password', hint: 'Leave empty to open without a password' }, { id: 'b', label: 'Again', kind: 'password' }], 'Save',
      'The document is saved now. A forgotten password cannot be recovered.')
    if (!r) return
    if (r.a !== r.b) { toast('The two passwords are not the same. Nothing was changed.'); return }
    await saveTab(t, false, { password: r.a })
  },
  zoom_in: () => setZoom(1.2), zoom_out: () => setZoom(1 / 1.2),
  zoom_100: t => patchTab(t.info.id, { zoom: 1, fit: null }),
  fit_width: t => patchTab(t.info.id, { fit: 'width' }), fit_page: t => patchTab(t.info.id, { fit: 'page' }),
  two_pages: () => setSettings({ layout: getState().settings.layout === 'double' ? 'single' : 'double' }),
  seamless: () => setSettings({ seamless: !getState().settings.seamless }),
  compare: t => startCompare(t), git: t => openHistory(t), ocr: t => recognise(t), digital_sign: t => digitalSignature(t),
  slideshow: () => startSlideshow(),
  read_aloud: t => toggleReadAloud(t),
}

const side = (s: 'pages' | 'outline' | 'comments') => setSettings({ side: getState().settings.side === s ? null : s })
const APP: Record<string, () => unknown> = {
  connect: () => showConnect(),
  new: newDoc, open: openDialog, clear_recent: clearRecent, signature_new: newSignature,
  theme_light: () => setSettings({ theme: 'light' }), theme_dark: () => setSettings({ theme: 'dark' }),
  ribbon_fold: () => setSettings({ ribbon: getState().settings.ribbon === 'full' ? 'tabs' : 'full' }),
  reading: () => setState({ reading: !getState().reading }),
  side_pages: () => side('pages'), side_outline: () => side('outline'), comments: () => side('comments'),
  user_guide: showGuide, update: () => checkUpdate(true), auto_update: () => setSettings({ autoUpdate: !getState().settings.autoUpdate }),
  about: () => showInfo('About kPDF', createElement(AboutText)),
}

export async function runAction(id: string): Promise<void> {
  try {
    if (id.startsWith('recent:')) return await openFile(id.slice(7))
    const c = COMMANDS[id]
    if (c?.later) { toast(`${c.text.replace(/[&…]/g, '')} is still in the Python KhervePDF; it comes to kPDF in ${c.later}.`); return }
    if (APP[id]) { await APP[id](); return }
    if (id.startsWith('night_')) { setSettings({ night: id.slice(6) as Settings['night'] }); return }
    const t = currentTab()
    if (!t) { if (!NO_DOC.has(id)) toast('Open a PDF first.'); return }
    if (id.startsWith('stamp:')) { setTool('stamp', id.slice(6)); toast('Drag where the stamp goes, or click.'); return }
    if (id.startsWith('tool_')) {
      const tool = id.slice(5) as Tool
      if (MARKUP[tool] && t.selection.length) { await markSelection(MARKUP[tool]!); return }
      setTool(tool)
      return
    }
    await HANDLERS[id]?.(t)
  } catch (e) { toast(e instanceof Error ? e.message : String(e), 8000) }
}

export const hasHandler = (id: string) => !!(COMMANDS[id]?.later || APP[id] || HANDLERS[id] || /^(tool_|night_)/.test(id) || COMMANDS[id]?.popup === 'instant')

// Checks that follow what is shown.
export function liveChecked(id: string): boolean | undefined {
  const s = getState(), t = currentTab(s)
  if (id.startsWith('tool_')) return s.tool === id.slice(5)
  if (id.startsWith('night_')) return s.settings.night === id.slice(6)
  switch (id) {
    case 'theme_light': return s.settings.theme === 'light'
    case 'theme_dark': return s.settings.theme === 'dark'
    case 'side_pages': return s.settings.side === 'pages'
    case 'side_outline': return s.settings.side === 'outline'
    case 'comments': return s.settings.side === 'comments'
    case 'fit_width': return t?.fit === 'width'
    case 'fit_page': return t?.fit === 'page'
    case 'two_pages': return s.settings.layout === 'double'
    case 'seamless': return s.settings.seamless
    case 'reading': return s.reading
    case 'auto_update': return s.settings.autoUpdate
    case 'read_aloud': return isReading()
  }
  return undefined
}
export { NO_FIND, openUrl }
