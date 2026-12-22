// KhervePDF-React — GPL-3.0-or-later. See LICENSE.
import { describe, expect, it } from 'vitest'
import { hasHandler, hex, parsePages, unhex } from '../src/app/actions.ts'
import { keyOf } from '../src/app/shortcuts.ts'
import { tagNumber } from '../src/app/update.ts'
import { hasIcon } from '../src/ui/icons.tsx'
import { COMMANDS, RIBBON_TABS } from '../src/ui/ribbonModel.ts'
import { searchTools } from '../src/ui/ribbonSearch.ts'

const shown = RIBBON_TABS.flatMap(t => t.groups.flatMap(g => [...(g.large ?? []), ...(g.rows ?? []).flat()])).filter((i): i is string => typeof i === 'string')

describe('ribbon', () => {
  it('shows only commands that exist, each with an icon and a handler', () => {
    expect(shown.filter(id => !COMMANDS[id])).toEqual([])
    expect(shown.filter(id => !hasHandler(id))).toEqual([])
    expect(shown.filter(id => { const c = COMMANDS[id] as { icon?: string }; return c.icon && !hasIcon(c.icon) })).toEqual([])
  })
  it('gives no shortcut to two commands', () => {
    const keys = Object.values(COMMANDS).map(c => c.shortcut).filter(Boolean)
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([])
  })
  it('finds tools by name', () => {
    expect(searchTools('highlight')[0]?.command).toBe('tool_highlight')
    expect(searchTools('rotate').length).toBeGreaterThan(0)
  })
})

describe('helpers', () => {
  it('reads page lists', () => {
    expect(parsePages('1-3, 5', 6)).toEqual([0, 1, 2, 4])
    expect(parsePages('9', 6)).toBeNull()
    expect(parsePages('x', 6)).toBeNull()
  })
  it('keeps colours through hex', () => { expect(hex(unhex('#1a59cc'))).toBe('#1a59cc') })
  it('reads release tags', () => {
    expect(tagNumber('v97')).toBe(97)
    expect(tagNumber('v0.80')).toBe(0)
  })
  it('names keys', () => {
    expect(keyOf({ key: 's', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false })).toBe('Ctrl+Shift+S')
  })
})
