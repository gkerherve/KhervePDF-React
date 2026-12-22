// KhervePDF-React — GPL-3.0-or-later. See LICENSE.
import { expect, it } from 'vitest'
import { turned } from '../src/app/view.ts'
import { layout } from '../src/viewer/Viewer.tsx'

const pages = [{ w: 100, h: 200 }, { w: 100, h: 300 }, { w: 100, h: 200 }]
it('puts two pages in a row, with a gap or without', () => {
  const gaps = layout(pages, 1, 2), none = layout(pages, 1, 2, 0)
  expect(gaps.tops[0]).toBe(gaps.tops[1])
  expect(gaps.tops[2] - gaps.tops[0]).toBeGreaterThan(300)
  expect(none.tops[2] - none.tops[0]).toBe(300)
})

it('turns one page, or one pair', () => {
  expect([turned(3, 1, 1), turned(3, -1, 1)]).toEqual([4, 2])
  expect([turned(2, 1, 2), turned(3, 1, 2), turned(3, -1, 2), turned(1, -1, 2)]).toEqual([4, 4, 0, -2])
})
