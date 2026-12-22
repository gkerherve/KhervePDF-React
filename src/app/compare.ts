// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Compare: which other PDF, then what the engine found (Compare.tsx shows it).
import { askForm } from '../ui/Dialogs.tsx'
import { pdf, pickOpen, type Compared, type DocInfo } from '../platform/tauri.ts'
import { busy, openDoc, settled } from './file.ts'
import { getState, setState, tabName, toast, type Tab } from './store.ts'

export async function startCompare(t: Tab): Promise<void> {
  await settled()
  const others = getState().tabs.filter(x => x.info.id !== t.info.id)
  const options: [string, string][] = [
    ...others.map((x): [string, string] => [String(x.info.id), tabName(x)]),
    ...(t.info.path && t.info.dirty ? [['saved', 'This document as last saved'] as [string, string]] : []),
    ['file', 'Another file…'],
  ]
  let which = 'file'
  if (options.length > 1) {
    const r = await askForm('Compare', [{ id: 'with', label: `Compare ${tabName(t)} with`, kind: 'select', value: options[0][0], options }], 'Compare')
    if (!r) return
    which = r.with
  }
  const open = others.find(x => String(x.info.id) === which)
  let other = open ? { info: open.info, name: tabName(open) } : null
  if (!other) {
    const path = which === 'saved' ? t.info.path : (await pickOpen('any'))[0]
    if (!path) return
    const info = await openDoc(path)
    if (!info) return
    other = { info, name: which === 'saved' ? 'As last saved' : path.split(/[\\/]/).pop()! }
  }
  await showCompare(other.info, other.name, t, !open)
}

// `mine`: opened only for this, so closed after it.
export async function showCompare(info: DocInfo, name: string, t: Tab, mine: boolean): Promise<void> {
  const close = mine ? info.id : null
  // The other one on the left: what this document took out of it, and added.
  const found = await busy('Comparing…', () => pdf<Compared>('compare', { doc: info.id, other: t.info.id }))
  if (!found || found.no_text) {
    if (close !== null) void pdf('close', { doc: close })
    if (found) toast('Neither PDF has any text to compare. Scanned pages need Recognise Text first.', 8000)
    return
  }
  const now = getState().tabs.find(x => x.info.id === t.info.id)
  if (!now) { if (close !== null) void pdf('close', { doc: close }); return }
  setState({ compare: { a: info, b: now.info, nameA: name, nameB: tabName(now), found, close } })
}

export function endCompare(): void {
  const c = getState().compare
  if (c?.close != null) void pdf('close', { doc: c.close })
  setState({ compare: null })
}

// Where a height of one document lies in the other: the changes are the
// fixed points, and between two of them the way is divided evenly.
export function matching(y: number, from: number[], to: number[]): number {
  let i = 1
  while (i < from.length - 1 && from[i] <= y) i++
  const span = from[i] - from[i - 1]
  return to[i - 1] + (span > 0 ? Math.min(1, Math.max(0, (y - from[i - 1]) / span)) : 0) * (to[i] - to[i - 1])
}
// Only the points that go down in both, so scrolling never turns back.
export function anchors(pairs: [number, number][], endA: number, endB: number): [number[], number[]] {
  const a = [0], b = [0]
  for (const [x, y] of pairs) if (x > a[a.length - 1] && y >= b[b.length - 1] && x < endA && y < endB) { a.push(x); b.push(y) }
  return [[...a, endA], [...b, endB]]
}
