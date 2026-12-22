// KhervePDF-React — GPL-3.0-or-later. See LICENSE.
import { expect, it } from 'vitest'
import { whenText } from '../src/app/history.ts'

it('says when a version was saved', () => {
  const now = new Date(2026, 2, 1, 0, 30)
  expect(whenText(new Date(2026, 2, 1, 0, 5).getTime(), now)).toMatch(/^Today, /)
  expect(whenText(new Date(2026, 1, 28, 23, 55).getTime(), now)).toMatch(/^Yesterday, /)
  expect(whenText(new Date(2026, 1, 10, 9, 0).getTime(), now)).not.toMatch(/2026/)
  expect(whenText(new Date(2025, 1, 10, 9, 0).getTime(), now)).toMatch(/2025/)
})
