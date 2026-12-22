// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Read Aloud: the selection, or this page and the ones after it, in the
// computer's own voice.
import { pdf } from '../platform/tauri.ts'
import { getState, setState, toast, type Tab } from './store.ts'
import { goTo } from './view.ts'

let on = false
let run = 0
export const isReading = () => on
const set = (v: boolean) => { on = v; setState({}) }

export function stopReading(): void { run++; if ('speechSynthesis' in window) speechSynthesis.cancel(); if (on) set(false) }

function speak(text: string, mine: number): Promise<void> {
  // A sentence at a time: long texts are cut short by some voices.
  const parts = text.replace(/-\n(?=\p{Ll})/gu, '').replace(/\s+/g, ' ').match(/[^.!?]+[.!?]*\s*/g) ?? []
  return parts.reduce((p, s) => p.then(() => new Promise<void>(done => {
    if (mine !== run) { done(); return }
    const u = new SpeechSynthesisUtterance(s)
    u.onend = () => done()
    u.onerror = () => done()
    speechSynthesis.speak(u)
  })), Promise.resolve())
}

export async function toggleReadAloud(t: Tab): Promise<void> {
  if (on) { stopReading(); return }
  if (!('speechSynthesis' in window)) { toast('This computer has no voice for reading aloud.'); return }
  const mine = ++run
  set(true)
  const chosen = t.selection.map(s => s.text).join('\n')
  if (chosen) await speak(chosen, mine)
  else {
    for (let page = t.page; page < t.info.pages.length && mine === run; page++) {
      if (!getState().tabs.some(x => x.info.id === t.info.id)) break
      const text = await pdf<string>('plain_text', { doc: t.info.id, page }).catch(() => '')
      if (mine !== run) break
      if (page !== t.page) goTo(page)
      await speak(text, mine)
    }
  }
  if (mine === run) set(false)
}
