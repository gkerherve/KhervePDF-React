// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The open documents: opening, saving, closing, and every change sent to
// the engine (`change`), which answers with the document's new state.
import { askChoice, askText } from '../ui/Dialogs.tsx'
import { baseName, dirName, pdf, pickOpen, pickSave, type DocInfo, type Version } from '../platform/tauri.ts'
import { currentTab, getState, NO_FIND, patchTab, setSettings, setState, tabName, toast, type Tab } from './store.ts'

export const say = (e: unknown) => toast(e instanceof Error ? e.message : String(e), 8000)

export function applyInfo(info: DocInfo): void {
  const t = getState().tabs.find(t => t.info.id === info.id)
  if (!t) return
  const last = info.pages.length - 1
  patchTab(info.id, {
    info, selection: [], page: Math.min(t.page, last), picked: t.picked.filter(p => p <= last),
  })
}

// One change at a time, in the order they were asked for.
let chain: Promise<unknown> = Promise.resolve()
export function change(op: string, args: Record<string, unknown> = {}, tab: Tab | null = currentTab()): Promise<boolean> {
  if (!tab) return Promise.resolve(false)
  return attempt(op, args, tab).then(() => true, e => { say(e); return false })
}
// The same, for who wants to know what went wrong.
export function attempt(op: string, args: Record<string, unknown>, tab: Tab): Promise<void> {
  const run = chain.then(async () => applyInfo(await pdf(op, { doc: tab.info.id, ...args })))
  chain = run.catch(() => {})
  return run
}
export const settled = () => chain

// Something that takes a while: the status bar says what.
export async function busy<T>(what: string, f: () => Promise<T>): Promise<T | null> {
  setState({ busy: what })
  try { return await f() } catch (e) { say(e); return null } finally { setState({ busy: '' }) }
}

export function addTab(info: DocInfo): void {
  const s = getState()
  const place = info.path ? s.settings.places[info.path] : undefined
  const tab: Tab = {
    info, zoom: place?.zoom ?? 1, fit: place ? place.fit : 'width', page: Math.min(place?.page ?? 0, info.pages.length - 1),
    picked: [], selection: [], annot: null, picture: null,
  }
  setState({ tabs: [...s.tabs, tab], current: s.tabs.length, find: NO_FIND })
  if (info.path) addRecent(info.path)
}

function addRecent(path: string): void {
  setSettings({ recent: [path, ...getState().settings.recent.filter(p => p !== path)].slice(0, 20) })
}
export const clearRecent = () => setSettings({ recent: [] })

// Opens a file in the engine, asking for its password if it has one; null
// when that was given up.
export const openDoc = (path: string) => opening(baseName(path), password => pdf('open', { path, password }))
export async function opening(name: string, open: (password: string) => Promise<DocInfo>): Promise<DocInfo | null> {
  return busy(`Opening ${name}…`, async () => {
    let password = ''
    for (;;) {
      try { return await open(password) } catch (e) {
        if (String(e instanceof Error ? e.message : e) !== 'PASSWORD') throw e
        const p = await askText(password ? 'That password is not right' : 'Password needed', `The password of ${name}`, '', 'password')
        if (p === null) return null
        password = p
      }
    }
  })
}

export async function openFile(path: string): Promise<void> {
  const at = getState().tabs.findIndex(t => t.info.path === path)
  if (at >= 0) { setState({ current: at, find: NO_FIND }); return }
  const info = await openDoc(path)
  if (info) addTab(info)
}

export async function openDialog(): Promise<void> {
  for (const p of await pickOpen('any', true)) await openFile(p)
}

export async function newDoc(): Promise<void> {
  await busy('New document…', async () => addTab(await pdf('blank', { w: 595.28, h: 841.89 })))
}

// Documents with something redacted since their last save.
export const redacted = new Set<number>()
// The versions kept before still have what was just hidden.
async function offerForget(path: string, locked: boolean): Promise<void> {
  const old = (await pdf<Version[]>('versions', { path }).catch(() => [])).filter(v => !v.current)
  if (!old.some(v => !v.id.startsWith('git:'))) return
  const b = await askChoice('Delete the older versions?', `History still keeps versions of ${baseName(path)} ${locked ? 'without the new password' : 'with what you redacted'}. They are on this computer only.`, ['Delete Them', 'Keep Them'])
  if (b === 0) await pdf('forget_versions', { path }).catch(say)
}

export async function saveTab(tab: Tab | null = currentTab(), as = false, options: Record<string, unknown> = {}): Promise<boolean> {
  if (!tab) return false
  await settled()
  let path = tab.info.path
  if (!path || as) path = await pickSave(tab.info.path ?? 'Untitled.pdf')
  if (!path) return false
  if (getState().tabs.some(t => t.info.id !== tab.info.id && t.info.path === path)) {
    toast(`${baseName(path)} is open in another tab. Close it first, or choose another name.`)
    return false
  }
  // A signature holds for the file as it was signed, not with changes in it.
  const now = getState().tabs.find(t => t.info.id === tab.info.id) ?? tab
  if (now.info.signed && (now.info.dirty || options.compress || options.password !== undefined)) {
    if (path === tab.info.path) {
      const b = await askChoice('This PDF is signed', 'Saved with your changes, it no longer counts as signed. A copy keeps the signed file as it is.', ['Save a Copy…', 'Save Anyway', 'Cancel'])
      if (b === 2) return false
      if (b === 0) return saveTab(now, true, options)
    }
    options = { ...options, break_signatures: true }
  }
  const secret = !!options.password || redacted.has(tab.info.id)
  const ok = await busy(`Saving ${baseName(path)}…`, async () => { applyInfo(await pdf('save', { doc: tab.info.id, path, options, keep: getState().settings.keepVersions })); return true })
  if (!ok) return false
  addRecent(path)
  toast(`Saved ${baseName(path)}`, 2500)
  redacted.delete(tab.info.id)
  if (secret) await offerForget(path, !!options.password)
  return true
}

// Asks about unsaved changes; false keeps the document open.
export async function mayClose(tab: Tab): Promise<boolean> {
  await settled()
  const now = getState().tabs.find(t => t.info.id === tab.info.id)
  if (!now?.info.dirty) return true
  const b = await askChoice('Save the changes?', `“${tabName(now)}” has changes that are not saved.`, ['Save', 'Don’t Save', 'Cancel'])
  return b === 0 ? saveTab(now) : b === 1
}

export function rememberPlace(tab: Tab): void {
  if (!tab.info.path) return
  const places = { ...getState().settings.places }
  delete places[tab.info.path]
  const kept = Object.entries(places).slice(-199)
  setSettings({ places: { ...Object.fromEntries(kept), [tab.info.path]: { page: tab.page, zoom: tab.zoom, fit: tab.fit } } })
}

export async function closeTab(tab: Tab | null = currentTab()): Promise<void> {
  if (!tab || !(await mayClose(tab))) return
  const now = getState().tabs.find(t => t.info.id === tab.info.id)
  if (!now) return
  rememberPlace(now)
  const s = getState()
  const at = s.tabs.indexOf(now)
  const tabs = s.tabs.filter(t => t !== now)
  setState({ tabs, current: Math.min(at < s.current ? s.current - 1 : s.current, tabs.length - 1), find: NO_FIND })
  await pdf('close', { doc: now.info.id }).catch(() => {})
}

export async function mayQuit(): Promise<boolean> {
  for (const t of getState().tabs) {
    if (!(await mayClose(t))) return false
    const now = getState().tabs.find(x => x.info.id === t.info.id)
    if (now) rememberPlace(now)
  }
  return true
}

export const stem = (t: Tab) => tabName(t).replace(/\.pdf$/i, '')
export const folder = (t: Tab) => dirName(t.info.path)
