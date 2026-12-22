// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// What an assistant's tool calls do (tools.json lists them, src-tauri/src/
// mcp.rs lets them in). They go through the same steps as the ribbon, so
// the user sees each change and can undo it. Pages count from 1 out there.
import { annotStyle, parsePages, unhex } from '../app/actions.ts'
import { addTab, applyInfo, attempt, redacted, settled, stem } from '../app/file.ts'
import { sizeText, versionsOf } from '../app/history.ts'
import { currentTab, getState, setState, tabName, toast, type Tab } from '../app/store.ts'
import { goTo } from '../app/view.ts'
import { baseName, fileInfo, homePath, pdf, type Annot, type Compared, type DocInfo, type EditBlock, type Field, type Meta, type OutlineItem, type Rect, type TextLine } from '../platform/tauri.ts'
import TOOLS from './tools.json' with { type: 'json' }

type Args = Record<string, unknown>
const MOST_TEXT = 60000

const fail = (m: string): never => { throw new Error(m) }
const str = (a: Args, k: string): string => (typeof a[k] === 'string' ? a[k] as string : fail(`“${k}” is missing.`))
const num = (a: Args, k: string): number => { const n = Number(a[k] ?? NaN); return Number.isFinite(n) ? n : fail(`“${k}” must be a number.`) }
const some = (s: string, k: string) => (s.trim() ? s : fail(`“${k}” is empty.`))
const colour = (a: Args, k = 'color') => (a[k] == null ? undefined : /^#[0-9a-f]{6}$/i.test(String(a[k])) ? unhex(String(a[k])) : fail(`“${k}” must be like #1a59cc.`))
const box = (a: Args): Rect => {
  const r = a.rect as number[]
  return Array.isArray(r) && r.length === 4 && r.every(Number.isFinite) ? r as Rect : fail('“rect” must be four numbers: left, top, right, bottom.')
}
const upright = (r: Rect): Rect => [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])]

function tabOf(a: Args, key = 'document'): Tab {
  const id = a[key]
  if (id == null) return currentTab() ?? fail('No document is open in kPDF. Use open_document.')
  return getState().tabs.find(t => t.info.id === Number(id)) ?? fail(`No open document has the id ${String(id)}. Use list_documents.`)
}
const again = (t: Tab) => getState().tabs.find(x => x.info.id === t.info.id) ?? fail('The document was closed.')
function pageOf(t: Tab, a: Args, k = 'page'): number {
  const n = num(a, k)
  return Number.isInteger(n) && n >= 1 && n <= t.info.pages.length ? n - 1 : fail(`There is no page ${n}: the document has ${t.info.pages.length}.`)
}
// Where an insert goes: after page n, 0 is the start.
const afterOf = (t: Tab, a: Args) => (num(a, 'after') === 0 ? 0 : pageOf(t, a, 'after') + 1)
function pagesOf(t: Tab, a: Args): number[] {
  if (a.pages == null || a.pages === '') return t.info.pages.map((_, i) => i)
  return parsePages(String(a.pages), t.info.pages.length) ?? fail(`“pages” must be like "1-3, 7", between 1 and ${t.info.pages.length}.`)
}
const fresh = async (path: string, a: Args) => {
  if (getState().tabs.some(t => t.info.path === path)) fail(`${baseName(path)} is open in kPDF. Choose another name.`)
  if (a.overwrite !== true && (await fileInfo(path)).exists) fail(`${path} is already there. Pass overwrite only if the user wants it replaced.`)
}
const pathOf = async (a: Args, k = 'path', ext = '') => {
  const p = await homePath(some(str(a, k), k))
  if (!/^(\/|[a-z]:[\\/]|\\\\)/i.test(p)) fail(`“${k}” must be a full path.`)
  return ext && !p.toLowerCase().endsWith(ext) ? p + ext : p
}

const about = (t: Tab) => ({ document: t.info.id, name: tabName(t), path: t.info.path, pages: t.info.pages.length, unsaved_changes: t.info.dirty })
const done = (t: Tab, more: Args = {}) => ({ ...more, ...about(again(t)) })
const act = async (t: Tab, op: string, args: Args = {}) => { await attempt(op, args, t) }
const round = (r: readonly number[]) => r.map(v => Math.round(v * 10) / 10)
const doc = (t: Tab) => ({ doc: t.info.id })

async function hitsOf(t: Tab, pages: number[], text: string): Promise<{ page: number, rect: Rect }[]> {
  const out: { page: number, rect: Rect }[] = []
  for (const page of pages) for (const rect of await pdf<Rect[]>('search', { ...doc(t), page, text })) out.push({ page, rect })
  return out
}

async function replaceText(t: Tab, a: Args) {
  const find = some(str(a, 'find'), 'find').trim(), put = str(a, 'replace')
  // A line break in the paragraph counts as a space.
  const re = new RegExp(find.split(/\s+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'g')
  let count = 0
  const on = new Set<number>()
  for (const page of pagesOf(t, a)) {
    const seen: Rect[] = []
    for (const { rect } of await hitsOf(t, [page], find)) {
      const x = (rect[0] + rect[2]) / 2, y = (rect[1] + rect[3]) / 2
      if (seen.some(r => x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3])) continue
      const b = await pdf<EditBlock | null>('text_block_at', { ...doc(t), page, x, y })
      if (!b) continue
      seen.push(b.rect)
      const text = b.lines.join('\n')
      const n = text.match(re)?.length ?? 0
      if (!n) continue
      await act(t, 'replace_block', { page, block: b.block, text: text.replace(re, () => put) })
      count += n
      on.add(page + 1)
    }
  }
  if (!count) fail(`“${find}” was not found as text that can be changed. Check upper and lower case with read_pages; a scan is a picture, and text split over two paragraphs must be changed in parts.`)
  return done(t, { replaced: count, on_pages: [...on] })
}

async function recognise(t: Tab, a: Args) {
  const seen: { page: number, words: unknown[] }[] = []
  let had = 0
  const pages = pagesOf(t, a), rev = again(t).info.rev
  try {
    for (const [i, page] of pages.entries()) {
      setState({ busy: `Reading page ${page + 1} (${i + 1} of ${pages.length})…` })
      if ((await pdf<TextLine[]>('text', { ...doc(t), page })).some(l => l.text.trim())) { had++; continue }
      const words = await pdf<unknown[]>('recognize', { ...doc(t), page })
      if (words.length) seen.push({ page, words })
    }
  } finally { setState({ busy: '' }) }
  if (again(t).info.rev !== rev) fail('The document was changed meanwhile, so nothing was added. Try again.')
  if (seen.length) await act(t, 'add_seen', { pages: seen })
  return done(t, { pages_read: seen.map(s => s.page + 1), pages_that_had_text: had })
}

function outlineOf(list: unknown): OutlineItem[] {
  const top: OutlineItem[] = [], path: OutlineItem[] = []
  for (const b of Array.isArray(list) ? list as { title: string, page: number, level?: number }[] : fail('“bookmarks” must be a list.')) {
    const item: OutlineItem = { title: String(b.title), page: Math.max(0, Number(b.page) - 1), children: [] }
    path.length = Math.min(path.length, Math.max(0, (b.level ?? 1) - 1))
    const last = path[path.length - 1]
    ;(last ? last.children : top).push(item)
    path.push(item)
  }
  return top
}
const flat = (l: OutlineItem[], level = 1): Args[] => l.flatMap(i => [{ title: i.title, page: i.page == null ? null : i.page + 1, level }, ...flat(i.children, level + 1)])

const perPage = async <T,>(t: Tab, a: Args, op: string, f: (x: T, page: number) => Args) => {
  const out: Args[] = []
  for (const page of pagesOf(t, a)) for (const x of await pdf<T[]>(op, { ...doc(t), page })) out.push(f(x, page + 1))
  return out
}
const style = (kind: string, a: Args) => ({ ...annotStyle(kind), ...(colour(a) && { color: colour(a) }), ...(a.fill != null && { fill: colour(a, 'fill') }), ...(a.width != null && { width: num(a, 'width') }), ...(a.size != null && { size: num(a, 'size') }) })
async function annotate(t: Tab, page: number, annot: Args, a: Args) {
  await act(t, 'add_annot', { page, annot, style: style(String(annot.kind), a) })
  if (currentTab()?.info.id === t.info.id) goTo(page)
  return done(t)
}

const RUN: Record<string, (a: Args) => Promise<unknown>> = {
  list_documents: async () => ({ documents: getState().tabs.map((t, i) => ({ ...about(t), in_front: i === getState().current, page_shown: t.page + 1 })) }),
  get_document_info: async a => {
    const t = tabOf(a), m = await pdf<Meta>('meta', doc(t))
    return { ...about(t), page_sizes: t.info.pages.slice(0, 500).map((p, i) => ({ page: i + 1, width: round([p.w])[0], height: round([p.h])[0] })), bookmarks: flat(t.info.outline), properties: m, has_form: t.info.has_form, has_password: t.info.encrypted, signatures: t.info.signatures ? await pdf('signatures', doc(t)) : [], undo: t.info.undo, redo: t.info.redo }
  },
  read_pages: async a => {
    const t = tabOf(a), out: Args[] = []
    let left = MOST_TEXT
    for (const page of pagesOf(t, a)) {
      if (left <= 0) return { pages: out, cut: `Stopped before page ${page + 1}. Ask for the rest with “pages”.` }
      const text = await pdf<string>('plain_text', { ...doc(t), page })
      out.push({ page: page + 1, text: text.slice(0, left), ...(text.length > left && { cut: true }), ...(!text.trim() && { note: 'No text: perhaps a scan.' }) })
      left -= text.length
    }
    return { pages: out }
  },
  render_page: async a => {
    const t = tabOf(a), page = pageOf(t, a)
    const width = Math.min(2000, Math.max(200, a.width == null ? 1000 : num(a, 'width'))), { w, h } = t.info.pages[page]
    return { page: page + 1, points: round([w, h]), png: await pdf<string>('page_png', { ...doc(t), page, scale: Math.min(width / w, 3000 / h) }) }
  },
  search_text: async a => {
    const t = tabOf(a), hits = await hitsOf(t, pagesOf(t, a), some(str(a, 'text'), 'text'))
    return { found: hits.length, hits: hits.slice(0, 300).map(h => ({ page: h.page + 1, rect: round(h.rect) })) }
  },
  list_annotations: async a => ({ annotations: await perPage<Annot>(tabOf(a), a, 'annots', (x, page) => ({ page, id: x.id, kind: x.kind, rect: round(x.rect), text: x.text, author: x.author })) }),
  list_form_fields: async a => ({ fields: await perPage<Field>(tabOf(a), a, 'fields', (x, page) => ({ page, id: x.id, name: x.name, label: x.label, kind: x.kind, value: x.value, read_only: x.readonly, ...(x.options.length && { choices: x.options }), ...(x.on && { on: x.on }) })) }),
  list_versions: async a => {
    const t = tabOf(a)
    if (!t.info.path) return { versions: [] }
    return { versions: (await versionsOf(t.info.path)).map(v => ({ version: v.id, saved: new Date(v.when).toString(), size: sizeText(v.size), note: v.note, saved_last: v.current })) }
  },
  compare_documents: async a => {
    const t = tabOf(a), old = tabOf(a, 'with_document')
    if (t.info.id === old.info.id) fail('Those are the same document.')
    const c = await pdf<Compared>('compare', { doc: old.info.id, other: t.info.id })
    if (c.no_text) fail('Neither document has text. Scans need recognise_text first.')
    return { words_taken_out: c.removed_words, words_added: c.added_words, changes: c.changes.slice(0, 300).map(x => ({ page: x.b[0] + 1, before: x.before, after: x.after })), all_shown: c.changes.length <= 300 }
  },
  go_to_page: async a => {
    const t = tabOf(a), page = pageOf(t, a)
    setState({ current: getState().tabs.indexOf(t) })
    goTo(page)
    return done(t)
  },

  replace_text: a => replaceText(tabOf(a), a),
  mark_text: async a => {
    const t = tabOf(a), kind = String(a.style ?? 'highlight')
    if (!['highlight', 'underline', 'strikeout', 'squiggly'].includes(kind)) fail('No such style.')
    const hits = await hitsOf(t, pagesOf(t, a), some(str(a, 'text'), 'text'))
    if (!hits.length) fail('Those words were not found.')
    for (const h of hits) await act(t, 'add_annot', { page: h.page, annot: { kind, rects: [h.rect] }, style: style(kind, a) })
    if (currentTab()?.info.id === t.info.id) goTo(hits[0].page, hits[0].rect[1])
    return done(t, { marked: hits.length, on_pages: [...new Set(hits.map(h => h.page + 1))] })
  },
  add_note: async a => { const t = tabOf(a); return annotate(t, pageOf(t, a), { kind: 'note', at: [num(a, 'x'), num(a, 'y')], text: str(a, 'text') }, a) },
  add_text_box: async a => { const t = tabOf(a); return annotate(t, pageOf(t, a), { kind: 'text', rect: upright(box(a)), text: some(str(a, 'text'), 'text') }, a) },
  add_shape: async a => {
    const t = tabOf(a), kind = str(a, 'shape'), r = box(a)
    if (kind === 'line' || kind === 'arrow') return annotate(t, pageOf(t, a), { kind, from: r.slice(0, 2), to: r.slice(2) }, a)
    return kind === 'rect' || kind === 'ellipse' ? annotate(t, pageOf(t, a), { kind, rect: upright(r) }, a) : fail('No such shape.')
  },
  change_annotation: async a => {
    const t = tabOf(a)
    await act(t, 'patch_annot', { page: pageOf(t, a), id: num(a, 'id'), patch: { ...(a.text != null && { text: str(a, 'text') }), ...(a.rect != null && { rect: upright(box(a)) }), ...(colour(a) && { color: colour(a) }), ...(a.size != null && { size: num(a, 'size') }) } })
    return done(t)
  },
  delete_annotation: async a => { const t = tabOf(a); await act(t, 'delete_annot', { page: pageOf(t, a), id: num(a, 'id') }); return done(t) },
  fill_form_field: async a => {
    const t = tabOf(a), page = pageOf(t, a), id = num(a, 'id')
    const f = (await pdf<Field[]>('fields', { ...doc(t), page })).find(f => f.id === id) ?? fail('No such field on that page.')
    if (f.readonly) fail('That field cannot be filled in.')
    await act(t, 'set_field', { page, id, value: str(a, 'value') })
    return done(t, { value: (await pdf<Field[]>('fields', { ...doc(t), page })).find(x => x.name === f.name)?.value })
  },
  redact_text: async a => {
    const t = tabOf(a), text = some(str(a, 'text'), 'text'), pages = pagesOf(t, a)
    // Applying takes every mark in the document, the user's own too.
    for (const page of t.info.pages.keys()) if ((await pdf<Annot[]>('annots', { ...doc(t), page })).some(x => x.kind === 'redact')) fail('The document already has redaction marks that are not applied. Ask the user to apply or remove them first.')
    const hits = await hitsOf(t, pages, text)
    if (!hits.length) fail('Those words were not found.')
    for (const h of hits) await act(t, 'add_annot', { page: h.page, annot: { kind: 'redact', rects: [h.rect] }, style: annotStyle('redact') })
    await act(t, 'apply_redactions')
    redacted.add(t.info.id)
    return done(t, { removed: hits.length, still_found: (await hitsOf(t, pages, text)).length, on_pages: [...new Set(hits.map(h => h.page + 1))] })
  },
  delete_pages: async a => { const t = tabOf(a); await act(t, 'delete_pages', { pages: some(str(a, 'pages'), 'pages') && pagesOf(t, a) }); return done(t) },
  rotate_pages: async a => {
    const t = tabOf(a), by = num(a, 'degrees')
    if (![90, -90, 180].includes(by)) fail('“degrees” must be 90, -90 or 180.')
    await act(t, 'rotate_pages', { pages: some(str(a, 'pages'), 'pages') && pagesOf(t, a), by })
    return done(t)
  },
  move_page: async a => { const t = tabOf(a); await act(t, 'move_page', { from: pageOf(t, a), to: pageOf(t, a, 'to') }); return done(t) },
  insert_blank_page: async a => { const t = tabOf(a); await act(t, 'insert_blank', { before: afterOf(t, a) }); return done(t) },
  add_page_text: async a => {
    const t = tabOf(a), place = String(a.place ?? 'bottom-center'), mark = place === 'center'
    await act(t, 'mark_pages', { mark: { text: some(str(a, 'text'), 'text'), place, size: a.size == null ? (mark ? 90 : 10) : num(a, 'size'), color: colour(a) ?? (mark ? [0.78, 0.16, 0.16] : [0, 0, 0]), pages: pagesOf(t, a), ...(mark && { angle: 45, opacity: 0.18, bold: true }) } })
    return done(t)
  },
  set_bookmarks: async a => { const t = tabOf(a); await act(t, 'set_outline', { items: outlineOf(a.bookmarks) }); return done(t, { bookmarks: flat(again(t).info.outline) }) },
  set_properties: async a => {
    const t = tabOf(a), m = await pdf<Meta>('meta', doc(t)), keys = ['title', 'author', 'subject', 'keywords'] as const
    await act(t, 'set_meta', { meta: Object.fromEntries(keys.map(k => [k, a[k] == null ? m[k] : String(a[k])])) })
    return done(t)
  },
  recognise_text: a => recognise(tabOf(a), a),
  restore_version: async a => {
    const t = tabOf(a), path = t.info.path ?? fail('This document was never saved.')
    const v = await pdf<DocInfo>('open_version', { ...doc(t), path, version: str(a, 'version'), password: '' })
    try { await act(t, 'restore_version', { from: v.id }) } finally { void pdf('close', { doc: v.id }) }
    return done(t)
  },
  undo: async a => { const t = tabOf(a), what = t.info.undo ?? fail('There is nothing to undo.'); await act(t, 'undo'); return done(t, { undone: what }) },
  redo: async a => { const t = tabOf(a), what = t.info.redo ?? fail('There is nothing to redo.'); await act(t, 'redo'); return done(t, { redone: what }) },
  save_document: async a => save(tabOf(a), null, a.break_signature === true),
  new_document: async () => { addTab(await pdf('blank', { w: 595.28, h: 841.89 })); return about(currentTab()!) },

  open_document: async a => {
    const path = await pathOf(a)
    const at = getState().tabs.findIndex(t => t.info.path === path)
    if (at >= 0) setState({ current: at })
    else {
      const info = await pdf<DocInfo>('open', { path, password: '' }).catch(e => fail(String(e instanceof Error ? e.message : e) === 'PASSWORD' ? 'It has a password. Ask the user to open it in kPDF; then use list_documents.' : String(e instanceof Error ? e.message : e)))
      addTab(info)
    }
    return about(currentTab()!)
  },
  save_document_as: async a => { const path = await pathOf(a, 'path', '.pdf'); await fresh(path, a); return save(tabOf(a), path, true) },
  extract_pages: async a => {
    const t = tabOf(a), path = await pathOf(a, 'path', '.pdf'), pages = some(str(a, 'pages'), 'pages') && pagesOf(t, a)
    await fresh(path, a)
    await pdf('extract', { ...doc(t), pages, path })
    return { written: path, pages: pages.length }
  },
  insert_file: async a => { const t = tabOf(a); await act(t, 'insert_file', { path: await pathOf(a), before: afterOf(t, a) }); return done(t) },
  export_text: async a => { const t = tabOf(a), path = await pathOf(a, 'path', '.txt'); await fresh(path, a); await pdf('export_text', { ...doc(t), path }); return { written: path } },
  export_page_pictures: async a => {
    const t = tabOf(a), dir = await pathOf(a, 'folder')
    return { pictures: await pdf<number>('export_png', { ...doc(t), pages: pagesOf(t, a), dpi: a.dpi == null ? 200 : num(a, 'dpi'), dir, stem: stem(t) }), folder: dir }
  },
}

async function save(t: Tab, as: string | null, unsign: boolean) {
  const path = as ?? t.info.path ?? fail('This document has no file yet. Use save_document_as.')
  if (t.info.signed && t.info.dirty && !unsign) fail('This PDF is signed, and with the changes saved in it the signature no longer holds. Save it under another name, or ask the user and pass break_signature.')
  applyInfo(await pdf('save', { ...doc(t), path, options: { break_signatures: unsign }, keep: getState().settings.keepVersions }))
  return done(t, { ...(redacted.has(t.info.id) && { note: 'History on this computer keeps earlier versions with what was redacted. The user can delete them in Tools > History.' }) })
}

export const hasTool = (name: string) => name in RUN
const level = (name: string) => TOOLS.find(t => t.name === name)?.level

let last: Promise<unknown> = Promise.resolve()
// One at a time, in order.
export function runTool(name: string, args: Args | null): Promise<unknown> {
  const run = last.then(async () => {
    const f = RUN[name] ?? fail(`kPDF has no tool ${name}.`)
    const s = getState()
    const changes = level(name) !== 'read'
    if (changes && (s.compare || s.history !== null)) fail('The user is looking at Compare or History in kPDF. Try again when it is closed.')
    await settled()
    const result = await f(args ?? {})
    if (changes) toast(`Assistant: ${name.replaceAll('_', ' ')}`, 2500)
    return result
  })
  last = run.catch(() => {})
  return run
}
