// KhervePDF-React — GPL-3.0-or-later. See LICENSE.
import { expect, it } from 'vitest'
import { anchors, matching } from '../src/app/compare.ts'

it('keeps two documents level at their changes', () => {
  const [a, b] = anchors([[100, 100], [300, 500], [200, 600]], 1000, 1200)
  expect([a, b]).toEqual([[0, 100, 300, 1000], [0, 100, 500, 1200]])
  expect(matching(300, a, b)).toBe(500)
  expect(matching(200, a, b)).toBe(300)
  expect(matching(5000, a, b)).toBe(1200)
  expect(matching(0, ...anchors([], 10, 20))).toBe(0)
})
