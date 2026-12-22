// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Recognise Text: the scanned pages read one by one, then given their
// words in one step that Undo takes back.
import { askForm } from '../ui/Dialogs.tsx'
import { pdf, type TextLine } from '../platform/tauri.ts'
import { change, settled } from './file.ts'
import { getState, setState, toast, type Tab } from './store.ts'

interface Seen { text: string, rect: [number, number, number, number] }

export async function recognise(t: Tab): Promise<void> {
  await settled()
  const n = t.info.pages.length
  let pages = [t.page]
  if (n > 1) {
    const r = await askForm('Recognise Text', [{ id: 'which', label: 'Read', kind: 'select', value: 'all', options: [['all', 'Every scanned page'], ['one', `Only page ${t.page + 1}`]] }], 'Read',
      'The pages look the same afterwards, but their words can be selected, searched and copied. Pages that already have text are left alone.')
    if (!r) return
    if (r.which === 'all') pages = t.info.pages.map((_, i) => i)
  }
  let stopped = false
  setState({ stop: () => { stopped = true } })
  const seen: { page: number, words: Seen[] }[] = []
  let had = 0
  try {
    for (const [i, page] of pages.entries()) {
      if (stopped) break
      setState({ busy: `Reading page ${page + 1}${pages.length > 1 ? ` (${i + 1} of ${pages.length})` : ''}…` })
      if ((await pdf<TextLine[]>('text', { doc: t.info.id, page })).some(l => l.text.trim())) { had++; continue }
      const words = await pdf<Seen[]>('recognize', { doc: t.info.id, page })
      if (words.length) seen.push({ page, words })
    }
  } finally { setState({ busy: '', stop: null }) }
  const count = seen.reduce((s, p) => s + p.words.length, 0)
  if (!count) {
    toast(stopped ? 'Stopped. Nothing was changed.' : had === pages.length ? (had === 1 ? 'This page already has text.' : 'Every page already has text.') : 'No words were found.')
    return
  }
  await settled()
  const now = getState().tabs.find(x => x.info.id === t.info.id)
  if (!now) return
  if (now.info.rev !== t.info.rev) { toast('The document was changed while its pages were being read, so nothing was added. Try again.', 8000); return }
  if (await change('add_seen', { pages: seen }, t)) toast(`${stopped ? 'Stopped. ' : ''}${count} words recognised on ${seen.length === 1 ? '1 page' : `${seen.length} pages`}. Save to keep them.`, 6000)
}
