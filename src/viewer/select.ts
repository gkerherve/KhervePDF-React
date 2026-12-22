// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Selecting text: from a point on a page to a character, and from two
// characters to the boxes and the words between them.
import type { Rect, TextLine } from '../platform/tauri.ts'

export interface Pos { page: number, line: number, ch: number }
export const before = (a: Pos, b: Pos) => a.page - b.page || a.line - b.line || a.ch - b.ch

const gap = (v: number, lo: number, hi: number) => (v < lo ? lo - v : v > hi ? v - hi : 0)

// The nearest line, height first, then the nearest edge between letters.
export function posAt(lines: TextLine[], page: number, x: number, y: number): Pos | null {
  let best = -1, least = Infinity
  lines.forEach((l, i) => {
    const d = gap(y, l.rect[1], l.rect[3]) * 3 + gap(x, l.rect[0], l.rect[2])
    if (d < least) { least = d; best = i }
  })
  if (best < 0) return null
  const xs = lines[best].xs
  let ch = 0
  while (ch < xs.length - 1 && x > (xs[ch] + xs[ch + 1]) / 2) ch++
  return { page, line: best, ch }
}

export const overText = (lines: TextLine[], x: number, y: number) =>
  lines.some(l => x >= l.rect[0] - 2 && x <= l.rect[2] + 2 && y >= l.rect[1] - 1 && y <= l.rect[3] + 1)

// The part of one page between two places (null: from its start / to its end).
export function slice(lines: TextLine[], from: Pos | null, to: Pos | null): { rects: Rect[], text: string } {
  const rects: Rect[] = [], text: string[] = []
  const first = from?.line ?? 0, last = to?.line ?? lines.length - 1
  for (let i = first; i <= last && i < lines.length; i++) {
    const l = lines[i], chars = [...l.text]
    const a = from && i === first ? from.ch : 0, b = to && i === last ? to.ch : chars.length
    if (b <= a) continue
    rects.push([l.xs[a], l.rect[1], l.xs[b], l.rect[3]])
    text.push(chars.slice(a, b).join(''))
  }
  return { rects, text: text.join('\n') }
}

export function wordAt(lines: TextLine[], p: Pos): [Pos, Pos] {
  const chars = [...lines[p.line].text]
  const word = (c: string | undefined) => !!c && /[\p{L}\p{N}_'’-]/u.test(c)
  let a = Math.min(p.ch, chars.length - 1), b = a
  if (!word(chars[a]) && word(chars[a - 1])) a = b = a - 1
  if (!word(chars[a])) return [{ ...p, ch: a }, { ...p, ch: a + 1 }]
  while (word(chars[a - 1])) a--
  while (word(chars[b])) b++
  return [{ ...p, ch: a }, { ...p, ch: b }]
}
