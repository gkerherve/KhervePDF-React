// KhervePDF-React — GPL-3.0-or-later. See LICENSE.
import { expect, it } from 'vitest'
import type { TextLine } from '../src/platform/tauri.ts'
import { posAt, slice, wordAt } from '../src/viewer/select.ts'

const line = (text: string, y: number) => ({ text, rect: [0, y, text.length * 10, y + 10], xs: Array.from({ length: text.length + 1 }, (_, i) => i * 10) }) as unknown as TextLine
const lines = [line('hello world', 0), line('second line', 20)]

it('finds the letter under the mouse', () => {
  expect(posAt(lines, 0, 61, 5)).toEqual({ page: 0, line: 0, ch: 6 })
  expect(posAt([], 0, 1, 1)).toBeNull()
})
it('picks a word', () => {
  const [a, b] = wordAt(lines, { page: 0, line: 0, ch: 8 })
  expect(slice(lines, a, b).text).toBe('world')
})
it('takes the text between two places over lines', () => {
  const s = slice(lines, { page: 0, line: 0, ch: 6 }, { page: 0, line: 1, ch: 6 })
  expect(s.text).toBe('world\nsecond')
  expect(s.rects).toEqual([[60, 0, 110, 10], [0, 20, 60, 30]])
  expect(slice(lines, null, null).rects.length).toBe(2)
})
