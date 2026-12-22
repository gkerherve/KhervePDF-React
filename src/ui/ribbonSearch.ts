// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Word's "Search" box, after kTeX's ribbonSearch.ts: every ribbon tool (and
// every item of its menus) with where it lives, "Insert ▸ Text ▸ Note".
import { COMMANDS, RIBBON_TABS, shortText, type MenuEntry, type RibbonItem } from './ribbonModel.ts'

export interface ToolHit {
  label: string
  // Tab ▸ Group (▸ the button whose menu holds it).
  where: string
  tab: string
  group: string
  command?: string
  icon?: string
  iconArg?: string
  keywords: string
}

let cache: ToolHit[] | null = null

export function toolIndex(): ToolHit[] {
  if (cache) return cache
  const out: ToolHit[] = []
  const seen = new Set<string>()
  const add = (h: ToolHit) => {
    const k = `${h.label}|${h.where}`
    if (seen.has(k) || !h.label) return
    seen.add(k)
    out.push(h)
  }
  const menu = (entries: MenuEntry[] | undefined, where: string, tab: string, group: string) => {
    for (const e of entries ?? []) {
      if (typeof e === 'string') {
        const c = COMMANDS[e]
        if (c && !c.later) add({ label: shortText(c.text), where, tab, group, command: c.id, icon: c.icon, iconArg: c.iconArg, keywords: `${c.tooltip ?? ''} ${c.shortcut ?? ''}` })
        continue
      }
      if (e.disabled) continue
      const label = shortText(e.text || '')
      if (e.items) menu(e.items, `${where} ▸ ${label}`, tab, group)
      else if (label && e.command) add({ label, where, tab, group, command: e.command, icon: e.icon, iconArg: e.iconArg, keywords: e.detail ?? '' })
    }
  }
  for (const t of RIBBON_TABS) {
    for (const g of t.groups) {
      const where = `${t.name} ▸ ${g.label}`
      const items: RibbonItem[] = [...(g.large ?? []), ...(g.rows ?? []).flat()]
      for (const it of items) {
        if (typeof it !== 'string') continue
        const c = COMMANDS[it]
        if (!c || c.later) continue
        add({
          label: shortText(c.ribbon ?? c.text), where, tab: t.name, group: g.label, command: c.menu && c.popup === 'instant' ? undefined : c.id,
          icon: c.icon, iconArg: c.iconArg, keywords: `${shortText(c.text)} ${c.tooltip ?? ''} ${c.shortcut ?? ''}`,
        })
        if (c.menu) menu(c.menu, `${where} ▸ ${shortText(c.ribbon ?? c.text)}`, t.name, g.label)
      }
    }
  }
  cache = out
  return out
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

// The best matches first: a label that starts with the query, then one
// with a word that does, then anywhere, then the location or tooltip.
export function searchTools(query: string, limit = 12): ToolHit[] {
  const q = norm(query.trim())
  if (!q) return []
  const words = q.split(/\s+/)
  const scored: [number, ToolHit][] = []
  for (const h of toolIndex()) {
    const label = norm(h.label), where = norm(h.where), kw = norm(h.keywords)
    if (!words.every(w => label.includes(w) || where.includes(w) || kw.includes(w))) continue
    let s = 4
    if (label.startsWith(q)) s = 0
    else if (label.split(/[\s(/-]+/).some(w => w.startsWith(words[0]))) s = 1
    else if (label.includes(q)) s = 2
    else if (where.includes(q)) s = 3
    scored.push([s * 1000 + label.length, h])
  }
  return scored.sort((a, b) => a[0] - b[0]).slice(0, limit).map(([, h]) => h)
}

// The title bar's search box sends the chosen tool to the ribbon, which
// opens its tab, flashes its group and runs it.
export const TOOL_GO_EVENT = 'kpdf-tool-go'
