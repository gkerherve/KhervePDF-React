// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The keyboard shortcuts of the ribbon's commands (Ctrl is Cmd on a Mac).
// Typing keys stay with the field being typed in.
import { COMMANDS } from '../ui/ribbonModel.ts'

export function keyOf(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>): string {
  const parts: string[] = []
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl')
  if (e.shiftKey) parts.push('Shift')
  if (e.altKey) parts.push('Alt')
  let k = e.key.length === 1 ? e.key.toUpperCase() : e.key
  // Shift changes the character: Ctrl+Shift+= arrives as "+".
  if (k === '+') { k = '='; if (e.shiftKey) parts.splice(parts.indexOf('Shift'), 1) }
  if (k === 'Backspace') k = 'Delete'
  parts.push(k)
  return parts.join('+')
}

export function commandForKey(e: KeyboardEvent): string | null {
  const key = keyOf(e)
  return Object.values(COMMANDS).find(c => c.shortcut === key || c.keys?.includes(key))?.id ?? null
}

export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  return !!t && (t.isContentEditable || /^(TEXTAREA|INPUT|SELECT)$/.test(t.tagName))
}
const ALWAYS = ['save', 'save_as', 'open', 'new', 'find', 'close_tab', 'print']
export const editorOwns = (e: KeyboardEvent, id: string) => isTyping(e) && !ALWAYS.includes(id)
