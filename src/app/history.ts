// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// History: the versions kept of a PDF each time it was saved.
import { baseName, pdf, pickSave, type DocInfo, type Version } from '../platform/tauri.ts'
import { showCompare } from './compare.ts'
import { busy, change, opening, settled, stem } from './file.ts'
import { getState, setState, toast, type Tab } from './store.ts'

export async function openHistory(t: Tab): Promise<void> {
  await settled()
  if (!t.info.path) { toast('Save this document first. From then on, each save is kept here.'); return }
  setState({ history: t.info.id })
}
export const endHistory = () => setState({ history: null })

export const versionsOf = (path: string) => pdf<Version[]>('versions', { path })
export const openVersion = (doc: number, path: string, v: Version) =>
  opening(baseName(path), password => pdf('open_version', { doc, path, version: v.id, password }))

export function whenText(ms: number, now = new Date()): string {
  const d = new Date(ms)
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const ago = Math.round((day(now) - day(d)) / 86400000)
  if (ago === 0) return `Today, ${time}`
  if (ago === 1) return `Yesterday, ${time}`
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })}, ${time}`
}
export const sizeText = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`)

// The version's document goes to the comparison, which closes it.
export async function compareVersion(t: Tab, info: DocInfo, v: Version): Promise<void> {
  endHistory()
  await showCompare(info, whenText(v.when), t, true)
}

export async function restoreVersion(t: Tab, info: DocInfo, v: Version): Promise<boolean> {
  if (!(await change('restore_version', { from: info.id }, t))) return false
  endHistory()
  toast(`Restored the version saved ${whenText(v.when)}. Save to keep it, or Undo.${t.info.encrypted && !info.encrypted ? ' This version has no password.' : ''}`, 7000)
  return true
}

export async function copyVersion(t: Tab, info: DocInfo, v: Version): Promise<void> {
  const d = new Date(v.when)
  const two = (n: number) => String(n).padStart(2, '0')
  const path = await pickSave(`${stem(t)} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}${two(d.getMinutes())}.pdf`)
  if (!path) return
  if (getState().tabs.some(x => x.info.path === path)) { toast(`${baseName(path)} is open. Choose another name.`); return }
  if (await busy(`Saving ${baseName(path)}…`, async () => { await pdf('save', { doc: info.id, path }); return true })) toast(`Saved ${baseName(path)}`, 2500)
}
