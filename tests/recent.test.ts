// KhervePDF-React — GPL-3.0-or-later. See LICENSE.
import { expect, it } from 'vitest'
import { mergeRecent } from '../src/app/recent.ts'

it("puts kPDF's own files before KhervePDF's, each once", () => {
  expect(mergeRecent(['/b', '/a'], ['/a', '/c'])).toEqual(['/b', '/a', '/c'])
  expect(mergeRecent([], Array.from({ length: 30 }, (_, i) => `/${i}`)).length).toBe(20)
})
