// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// What the window shows: the open PDFs (a tab each), the tool in hand and
// the settings, which are kept between sessions.
import { useSyncExternalStore } from 'react'
import type { Annot, Compared, DocInfo, OutlineItem, Rect, Rgb } from '../platform/tauri.ts'
import { baseName } from '../platform/tauri.ts'

export type Tool = 'select' | 'hand' | 'object' | 'edit_text' | 'move_text' | 'picture' | 'highlight' | 'underline' | 'strikeout'
  | 'squiggly' | 'pen' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'note' | 'stamp' | 'signature' | 'redact' | 'whiteout'
  | 'erase' | 'crop' | 'image' | 'certify'
export type Fit = 'width' | 'page' | null
export type RibbonMode = 'full' | 'tabs' | 'hidden'
export type Side = 'pages' | 'outline' | 'comments' | null

export interface PenStyle { color: Rgb, fill: Rgb | null, width: number, opacity: number, size: number }

export interface Tab {
  info: DocInfo
  zoom: number
  fit: Fit
  page: number
  // The pages picked in the side panel.
  picked: number[]
  selection: { page: number, rects: Rect[], text: string }[]
  annot: { page: number, id: number } | null
  picture: { page: number, index: number } | null
}

export interface Settings {
  theme: 'light' | 'dark'
  recent: string[]
  // KhervePDF's recent files were brought over (once).
  tookOldRecent?: boolean
  ribbon: RibbonMode
  side: Side
  night: 'off' | 'invert' | 'dark' | 'sepia'
  layout: 'single' | 'double'
  // The pages follow on without a gap between them.
  seamless: boolean
  // Each save is kept for Tools > History.
  keepVersions: boolean
  author: string
  autoUpdate: boolean
  lastUpdateCheck: number
  places: Record<string, { page: number, zoom: number, fit: Fit }>
  styles: Record<string, PenStyle>
  // The drawn signature: strokes in a box 1 wide.
  signature: [number, number][][] | null
  // The certificate file last signed with, and the place written then.
  certificate: string
  signingPlace: string
}

export interface Find { open: boolean, text: string, hits: { page: number, rect: Rect }[], at: number, busy: boolean }

// Two PDFs being compared; `close` is the one opened only for that.
export interface Comparison { a: DocInfo, b: DocInfo, nameA: string, nameB: string, found: Compared, close: number | null }

export interface State {
  tabs: Tab[]
  current: number
  tool: Tool
  // The stamp or picture the next click or drag puts down.
  payload: string
  // The picked annotation as it is now (Tab.annot says which).
  pickedAnnot: Annot | null
  reading: boolean
  find: Find
  busy: string
  // Ends what `busy` tells of, when that can be stopped.
  stop: (() => void) | null
  compare: Comparison | null
  // The document whose History is shown.
  history: number | null
  toast: string
  update: { tag: string, url: string } | null
  settings: Settings
}

const YELLOW: Rgb = [1, 0.88, 0.2], RED: Rgb = [0.85, 0.1, 0.1], BLUE: Rgb = [0.1, 0.35, 0.8], BLACK: Rgb = [0, 0, 0]
const style = (color: Rgb, o: Partial<PenStyle> = {}): PenStyle => ({ color, fill: null, width: 2, opacity: 1, size: 12, ...o })
export const STYLES: Record<string, PenStyle> = {
  highlight: style(YELLOW), underline: style(BLUE), strikeout: style(RED), squiggly: style(RED), pen: style(BLUE),
  line: style(RED), arrow: style(RED), rect: style(RED), ellipse: style(RED), text: style(BLACK), note: style(YELLOW),
  stamp: style(RED), signature: style([0.05, 0.1, 0.45], { width: 1.5 }),
}

const KEY = 'kpdf.settings'
const DEFAULTS: Settings = {
  theme: typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  recent: [], ribbon: 'full', side: 'pages', night: 'off', layout: 'single', seamless: false, keepVersions: true, author: '', autoUpdate: true, lastUpdateCheck: 0,
  places: {}, styles: {}, signature: null, certificate: '', signingPlace: '',
}
function load(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } } catch { return DEFAULTS }
}

export const NO_FIND: Find = { open: false, text: '', hits: [], at: -1, busy: false }
let state: State = {
  tabs: [], current: -1, tool: 'select', payload: '', pickedAnnot: null, reading: false, find: NO_FIND, busy: '', stop: null, compare: null, history: null, toast: '', update: null, settings: load(),
}
const listeners = new Set<() => void>()

export const getState = () => state
export function setState(p: Partial<State>): void {
  state = { ...state, ...p }
  for (const l of listeners) l()
}
export function setSettings(p: Partial<Settings>): void {
  const settings = { ...state.settings, ...p }
  try { localStorage.setItem(KEY, JSON.stringify(settings)) } catch { /* full or private: kept for this session */ }
  setState({ settings })
}
export function useStore<T>(pick: (s: State) => T): T {
  return useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l) }, () => pick(state))
}

export const currentTab = (s: State = state): Tab | null => s.tabs[s.current] ?? null
export function patchTab(id: number, p: Partial<Tab>): void {
  setState({ tabs: state.tabs.map(t => (t.info.id === id ? { ...t, ...p } : t)) })
}
export const styleOf = (tool: string, s: State = state): PenStyle => s.settings.styles[tool] ?? STYLES[tool] ?? STYLES.pen
export function setStyle(tool: string, p: Partial<PenStyle>): void {
  setSettings({ styles: { ...state.settings.styles, [tool]: { ...styleOf(tool), ...p } } })
}
export const tabName = (t: Tab) => (t.info.path ? baseName(t.info.path) : 'Untitled.pdf')

let timer = 0
export function toast(text: string, ms = 5000): void {
  setState({ toast: text })
  clearTimeout(timer)
  timer = window.setTimeout(() => setState({ toast: '' }), ms)
}

export function flatOutline(items: OutlineItem[], depth = 0): { item: OutlineItem, depth: number }[] {
  return items.flatMap(item => [{ item, depth }, ...flatOutline(item.children, depth + 1)])
}
