// KhervePDF-React — GPL-3.0-or-later. See LICENSE.
import { describe, expect, it } from 'vitest'
import { hasTool, runTool } from '../src/mcp/tools.ts'
import TOOLS from '../src/mcp/tools.json' with { type: 'json' }

describe('assistant tools', () => {
  it('has every tool it offers, each with a level', () => {
    expect(TOOLS.filter(t => !hasTool(t.name)).map(t => t.name)).toEqual([])
    expect(TOOLS.filter(t => !['read', 'edit', 'full'].includes(t.level))).toEqual([])
    expect(new Set(TOOLS.map(t => t.name)).size).toBe(TOOLS.length)
  })
  it('says what is wrong instead of failing silently', async () => {
    await expect(runTool('read_pages', {})).rejects.toThrow('No document is open')
    await expect(runTool('undo', { document: 9 })).rejects.toThrow('id 9')
    await expect(runTool('nope', {})).rejects.toThrow('no tool')
    expect(await runTool('list_documents', null)).toEqual({ documents: [] })
  })
})
