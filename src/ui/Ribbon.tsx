// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// kTeX's Word-style ribbon (KherveTeX-React src/ui/Ribbon.tsx), adapted:
// flat text tabs, labelled groups of big 32 px buttons and rows of small
// 18 px ones, groups that shrink in steps when the window narrows, a
// double-click on a tab folds the ribbon, and a Search box that finds any
// tool. The contents come from ribbonModel.ts.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { runAction } from '../app/actions.ts'
import { currentTab, getState, setSettings, setStyle, styleOf, useStore, type RibbonMode } from '../app/store.ts'
import { change } from '../app/file.ts'
import { hex, unhex } from '../app/actions.ts'
import { baseName, dirName } from '../platform/tauri.ts'
import type { CommandState } from './commands'
import { Icon } from './icons'
import { Popup } from './Menu'
import {
  bigLabel, COMMANDS, RIBBON_TABS, shortText, type Command, type MenuEntry, type RibbonGroup, type RibbonItem,
} from './ribbonModel'
import { searchTools, TOOL_GO_EVENT, type ToolHit } from './ribbonSearch'
import './ribbon.css'

const cmdLabel = (c: Command) => shortText(c.ribbon ?? c.text)

function tipFor(c: Command): string {
  const head = shortText(c.text) + (c.shortcut ? `  (${c.shortcut})` : '')
  if (c.later) return `${head}\nStill in the Python KhervePDF; it comes to kPDF in ${c.later}.`
  return c.tooltip ? `${head}\n${c.tooltip}` : head
}

interface OpenMenu {
  owner: string
  rect: DOMRect
  entries: MenuEntry[]
  iconSize?: number
}

interface Ctx {
  cmd: CommandState
  menu: OpenMenu | null
  openMenu: (m: OpenMenu | null) => void
}

// Menus whose items follow the app: the recent files.
function liveMenu(c: Command): MenuEntry[] {
  if (c.id === 'open') {
    const recent = getState().settings.recent
    if (!recent.length) return [{ text: '(no recent files)', disabled: true }]
    return [
      ...recent.map((p, i): MenuEntry => ({ text: `&${(i + 1) % 10}  ${baseName(p)}`, detail: dirName(p) ?? '', command: `recent:${p}` })),
      '-', { text: '&Clear Recent Files', command: 'clear_recent' },
    ]
  }
  return c.menu ?? []
}

function Chevron({ className = '' }: { className?: string }) {
  return (
    <svg className={'rb-chevron ' + className} width='7' height='4' viewBox='0 0 7 4' aria-hidden='true'>
      <path d='M0 0 H7 L3.5 4 Z' fill='currentColor' />
    </svg>
  )
}

function iconOf(c: Command, size: number) {
  return c.icon ? <Icon name={c.icon} arg={c.iconArg} size={size} /> : null
}

function BigButton({ c, ctx }: { c: Command, ctx: Ctx }) {
  const text = cmdLabel(c)
  const [l1, l2] = bigLabel(text)
  const on = c.checkable && ctx.cmd.isChecked(c.id)
  const isOpen = ctx.menu?.owner === c.id
  const open = (el: HTMLElement) => ctx.openMenu(isOpen ? null : { owner: c.id, rect: el.getBoundingClientRect(), entries: liveMenu(c) })
  const label = <><span className='rb-label'>{l1}<br />{l2 || ' '}</span><span className='rb-label-1'>{text}</span></>
  const later = c.later ? ' later' : ''
  if (c.popup === 'split') {
    return (
      <div className={'rb-split' + (isOpen ? ' open' : '') + later} data-menu-owner title={tipFor(c)}>
        <button type='button' className={'rb-btn rb-big' + (on ? ' on' : '')} onClick={() => ctx.cmd.trigger(c.id)}>
          <span className='rb-icon32'>{iconOf(c, 32)}</span>{label}
        </button>
        <button type='button' className='rb-btn rb-split-arrow' aria-label={`${text} options`}
          onClick={e => open(e.currentTarget.parentElement!)}><Chevron /></button>
      </div>
    )
  }
  if (c.popup === 'instant') {
    return (
      <button type='button' data-menu-owner title={tipFor(c)} className={'rb-btn rb-big' + (isOpen ? ' on' : '') + later}
        onClick={e => open(e.currentTarget)}>
        <span className='rb-icon32'>{iconOf(c, 32)}</span>{label}
        <Chevron className='rb-chevron-under' />
      </button>
    )
  }
  return (
    <button type='button' title={tipFor(c)} className={'rb-btn rb-big' + (on ? ' on' : '') + later}
      aria-pressed={c.checkable ? on : undefined} onClick={() => ctx.cmd.trigger(c.id)}>
      <span className='rb-icon32'>{iconOf(c, 32)}</span>{label}
    </button>
  )
}

function SmallButton({ c, ctx, text }: { c: Command, ctx: Ctx, text: boolean }) {
  const on = c.checkable && ctx.cmd.isChecked(c.id)
  const later = c.later ? ' later' : ''
  if (c.menu && c.popup) {
    const isOpen = ctx.menu?.owner === c.id
    const open = (el: HTMLElement) => ctx.openMenu(isOpen ? null : { owner: c.id, rect: el.getBoundingClientRect(), entries: liveMenu(c) })
    return (
      <div className={'rb-split rb-split-small' + (isOpen ? ' open' : '') + later} data-menu-owner title={tipFor(c)}>
        <button type='button' className={'rb-btn rb-small' + (text ? ' rb-text' : '') + (on ? ' on' : '')} aria-label={cmdLabel(c)}
          onClick={e => (c.popup === 'split' ? ctx.cmd.trigger(c.id) : open(e.currentTarget.parentElement!))}>
          {c.icon && <Icon name={c.icon} arg={c.iconArg} size={18} />}
          {text && <span>{cmdLabel(c)}</span>}
        </button>
        <button type='button' className='rb-btn rb-split-arrow-small' aria-label={`${cmdLabel(c)} options`}
          onClick={e => open(e.currentTarget.parentElement!)}><Chevron /></button>
      </div>
    )
  }
  return (
    <button type='button' title={tipFor(c)} className={'rb-btn rb-small' + (text ? ' rb-text' : '') + (on ? ' on' : '') + later}
      aria-pressed={c.checkable ? on : undefined} aria-label={cmdLabel(c)} onClick={() => ctx.cmd.trigger(c.id)}>
      {c.icon && <Icon name={c.icon} arg={c.iconArg} size={18} />}
      {text && <span>{cmdLabel(c)}</span>}
    </button>
  )
}

// Annotate ▸ Style: the colour, fill, thickness, strength and size of the
// tool in hand, or of the annotation that is picked.
const SWATCHES = ['#ffe033', '#7ee081', '#7cc7ff', '#ff9ec4', '#d91a1a', '#1a59cc', '#0b8043', '#000000']
function StyleBox() {
  const tool = useStore(s => s.tool)
  const annot = useStore(s => currentTab(s)?.annot ?? null)
  const picked = useStore(s => s.pickedAnnot)
  useStore(s => s.settings.styles)
  const st = annot && picked ? { color: picked.color ?? [0, 0, 0], fill: picked.fill, width: picked.width, opacity: picked.opacity, size: picked.size } : styleOf(tool)
  const kind = annot && picked ? picked.kind : tool
  const put = (own: Parameters<typeof setStyle>[1], patch: Record<string, unknown>) => {
    if (annot) void change('patch_annot', { page: annot.page, id: annot.id, patch })
    else setStyle(tool, own)
  }
  const color = (h: string) => put({ color: unhex(h) }, { color: unhex(h) })
  const shape = /^(rect|ellipse|polygon|text)$/.test(kind)
  return (
    <div className='rb-style'>
      <div className='rb-style-row'>
        {SWATCHES.map(h => <button type='button' key={h} className={'rb-swatch' + (hex(st.color as [number, number, number]) === h ? ' on' : '')} style={{ background: h }} title={`Colour ${h}`} aria-label={`Colour ${h}`} onClick={() => color(h)} />)}
        <input type='color' title='Another colour' aria-label='Another colour' value={hex(st.color as [number, number, number])} onChange={e => color(e.target.value)} />
      </div>
      <div className='rb-style-row'>
        {kind === 'text'
          ? <label>Size<select value={Math.round(st.size)} onChange={e => put({ size: +e.target.value }, { size: +e.target.value })}>
            {[...new Set([8, 9, 10, 11, 12, 14, 16, 18, 24, 32, 48, 72, Math.round(st.size)])].sort((a, b) => a - b).map(v => <option key={v}>{v}</option>)}</select></label>
          : <label>Line<select value={st.width} onChange={e => put({ width: +e.target.value }, { width: +e.target.value })}>
            {[...new Set([0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, st.width])].sort((a, b) => a - b).map(v => <option key={v} value={v}>{v} pt</option>)}</select></label>}
        <label>Strength<select value={Math.round(st.opacity * 100)} onChange={e => put({ opacity: +e.target.value / 100 }, { opacity: +e.target.value / 100 })}>
          {[...new Set([100, 80, 60, 40, 20, Math.round(st.opacity * 100)])].sort((a, b) => b - a).map(v => <option key={v} value={v}>{v}%</option>)}</select></label>
        {shape && <label><input type='checkbox' checked={!!st.fill} onChange={e => (e.target.checked ? put({ fill: [1, 1, 1] }, { fill: [1, 1, 1] }) : put({ fill: null }, { no_fill: true }))} />Fill
          {st.fill && <input type='color' aria-label='Fill colour' value={hex(st.fill)} onChange={e => put({ fill: unhex(e.target.value) }, { fill: unhex(e.target.value) })} />}</label>}
      </div>
    </div>
  )
}

function Item({ it, ctx, large, text }: { it: RibbonItem, ctx: Ctx, large: boolean, text: boolean }) {
  if (typeof it !== 'string') return <StyleBox />
  const c = COMMANDS[it]
  if (!c) return null
  return large ? <BigButton c={c} ctx={ctx} /> : <SmallButton c={c} ctx={ctx} text={text} />
}

// The steps a group shrinks through when the window is narrow: 1 big
// buttons become small ones with labels, 2 the labels go, 3 the whole
// group is one button that drops it down.
export function shrinkSteps(g: RibbonGroup): number[] {
  if (g.keep) return []
  const large = g.large ?? []
  const items = large.length + (g.rows ?? []).reduce((n, r) => n + r.length, 0)
  const widgets = large.some(it => typeof it !== 'string')
  const steps: number[] = []
  if (!widgets && large.length) steps.push(1)
  if (!widgets && (large.length || g.text)) steps.push(2)
  if (items > 1) steps.push(3)
  return steps
}

function groupIcon(g: RibbonGroup): Command | undefined {
  const ids = [...(g.large ?? []), ...(g.rows ?? []).flat()].filter((it): it is string => typeof it === 'string')
  return ids.map(id => COMMANDS[id]).find(c => c?.icon)
}

function GroupBody({ g, ctx }: { g: RibbonGroup, ctx: Ctx }) {
  return (
    <div className='rb-group-body'>
      <div className='rb-large'>{g.large?.map((it, i) => <Item key={i} it={it} ctx={ctx} large text />)}</div>
      {g.rows && (g.text
        ? (
          <div className='rb-text-rows' style={{ gridTemplateRows: `repeat(${g.rows.length}, 1fr)` }}>
            {g.rows.map((row, r) => row.map((it, k) => (
              <div key={`${r}-${k}`} style={{ gridRow: r + 1, gridColumn: k + 1 }}><Item it={it} ctx={ctx} large={false} text /></div>
            )))}
          </div>
        )
        : (
          <div className='rb-icon-rows'>
            {g.rows.map((row, r) => (
              <div key={r} className='rb-icon-row'>{row.map((it, k) => <Item key={k} it={it} ctx={ctx} large={false} text={false} />)}</div>
            ))}
          </div>
        ))}
    </div>
  )
}

function Group({ g, ctx }: { g: RibbonGroup, ctx: Ctx }) {
  const [drop, setDrop] = useState<DOMRect | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!drop) return
    const away = (e: MouseEvent) => {
      const t = e.target as Element
      if (panel.current?.contains(t) || t.closest?.('.rb-collapsed')) return
      if (t.closest?.('.qmenu')) setTimeout(() => setDrop(null), 250)
      else setDrop(null)
    }
    const close = () => setDrop(null)
    window.addEventListener('mousedown', away, true)
    window.addEventListener('resize', close)
    return () => { window.removeEventListener('mousedown', away, true); window.removeEventListener('resize', close) }
  }, [drop])
  const icon = groupIcon(g)
  return (
    <>
      <div className={'rb-group'} data-group={g.label}>
        <GroupBody g={g} ctx={ctx} />
        <button type='button' className={'rb-btn rb-big rb-collapsed' + (drop ? ' on' : '')} title={g.label}
          onClick={e => setDrop(drop ? null : e.currentTarget.getBoundingClientRect())}>
          <span className='rb-icon32'>{icon && iconOf(icon, 32)}</span>
          <span className='rb-label'>{bigLabel(g.label)[0]}<br /><span className='rb-collapsed-l2'>{bigLabel(g.label)[1]}<Chevron /></span></span>
        </button>
        {drop && (
          <div ref={panel} className='rb-drop' style={{ left: Math.max(4, Math.min(drop.left, window.innerWidth - 40)), top: drop.bottom + 2 }}
            onClick={e => { if (!(e.target as Element).closest('[data-menu-owner]')) setDrop(null) }}>
            <div className='rb-group rb-group-dropped'><GroupBody g={g} ctx={ctx} /><div className='rb-caption'>{g.label}</div></div>
          </div>
        )}
        <div className='rb-caption'>{g.label}</div>
      </div>
      <div className='rb-sep' />
    </>
  )
}

// Fits the shown tab's groups in the ribbon's width: shrinks them one step
// at a time, the rightmost first, until nothing is cut off.
function fitGroups(body: HTMLElement, groups: RibbonGroup[]): void {
  const els = [...body.children].filter(el => el.classList.contains('rb-group')) as HTMLElement[]
  for (const el of els) el.removeAttribute('data-level')
  const over = () => body.scrollWidth > body.clientWidth + 1
  if (!over()) return
  const steps = groups.map(shrinkSteps)
  for (const level of [1, 2, 3]) {
    for (let i = els.length - 1; i >= 0; i--) {
      if (!steps[i]?.includes(level)) continue
      els[i].setAttribute('data-level', String(level))
      if (!over()) return
    }
  }
}

function Corner({ ids, ctx, side }: { ids: (string | null)[], ctx: Ctx, side: string }) {
  return (
    <div className={`rb-corner rb-corner-${side}`}>
      {ids.map((id, i) => id === null ? <div key={i} className='rb-corner-sep' /> : <SmallButton key={id} c={COMMANDS[id]} ctx={ctx} text={false} />)}
    </div>
  )
}

function TabBar({ tabs, current, onPick, onFold }: {
  tabs: typeof RIBBON_TABS, current: string, onPick: (name: string, clicks?: number) => void, onFold: (name: string) => void
}) {
  return (
    <div className='rb-tabs' role='tablist'>
      {tabs.map(t => (
        <button type='button' key={t.name} role='tab' aria-selected={t.name === current}
          className={'rb-tab' + (t.name === current ? ' on' : '')}
          onClick={e => onPick(t.name, e.detail)} onDoubleClick={() => onFold(t.name)}>
          <span className='rb-tab-text' data-text={t.name}>{t.name}</span>
        </button>
      ))}
    </div>
  )
}

// Word's Search box: type what you want to do; each tool shows where it
// lives (Tab ▸ Group). Enter or a click goes there and runs it.
export function ToolSearch({ onGo }: { onGo: (h: ToolHit) => void }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [sel, setSel] = useState(0)
  const hits = searchTools(q)
  const go = (h: ToolHit | undefined) => {
    if (!h) return
    setOpen(false); setQ('')
    onGo(h)
  }
  const closing = useRef(0)
  return (
    <div className='rb-search'>
      <svg width='13' height='13' viewBox='0 0 13 13' aria-hidden='true' className='rb-search-glass'>
        <circle cx='5.5' cy='5.5' r='4.2' fill='none' stroke='currentColor' strokeWidth='1.4' />
        <path d='M8.6 8.6 L12 12' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' /></svg>
      <input type='search' placeholder='Search tools' aria-label='Search tools' value={q}
        spellCheck={false} autoCorrect='off' autoCapitalize='off' autoComplete='off'
        onChange={e => { setQ(e.target.value); setSel(0); setOpen(true) }}
        onFocus={() => { clearTimeout(closing.current); setOpen(true) }}
        onBlur={() => { closing.current = window.setTimeout(() => setOpen(false), 150) }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setSel(i => Math.min(hits.length - 1, i + 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(i => Math.max(0, i - 1)) }
          else if (e.key === 'Enter') { e.preventDefault(); go(hits[sel]) }
          else if (e.key === 'Escape') { setQ(''); setOpen(false); (e.target as HTMLInputElement).blur() }
        }} />
      {open && q.trim() && (
        <div className='rb-search-list' role='listbox'>
          {!hits.length && <div className='rb-search-none'>No tool matches “{q}”.</div>}
          {hits.map((h, i) => (
            <div key={h.label + h.where} role='option' aria-selected={i === sel} className={'rb-search-hit' + (i === sel ? ' on' : '')}
              onMouseEnter={() => setSel(i)} onMouseDown={e => { e.preventDefault(); go(h) }}>
              <span className='rb-search-icon'>{h.icon && <Icon name={h.icon} arg={h.iconArg} size={18} />}</span>
              <span className='rb-search-label'>{h.label}</span>
              <span className='rb-search-where'>{h.where}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// What the ribbon keeps when there is no title bar of our own (Linux).
const BAR_LEFT = ['new', 'save', null, 'undo', 'redo']

// The tab stays chosen while the reading view hides the ribbon.
let lastTab = 'Home'

// `mode`: full; tabs only (a click on a tab brings the whole ribbon back);
// hidden is the reading view, where App.tsx leaves the ribbon out.
export function Ribbon({ cmd, titleBar = false }: { cmd: CommandState, titleBar?: boolean }) {
  const [current, setCurrent] = useState(lastTab)
  useEffect(() => { lastTab = current }, [current])
  const folded = useStore(s => s.settings.ribbon) !== 'full'
  const fold = (f: boolean) => setSettings({ ribbon: (f ? 'tabs' : 'full') satisfies RibbonMode })
  const before = useRef(false)
  const pick = (name: string, clicks = 1) => {
    if (clicks <= 1) before.current = folded
    setCurrent(name)
    if (folded) fold(false)
  }
  const toggleFold = (name: string) => { setCurrent(name); fold(!before.current) }
  const [menu, setMenu] = useState<OpenMenu | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  // Checks and live menus follow the document.
  useStore(s => s)
  const shown = RIBBON_TABS.find(t => t.name === current) ?? RIBBON_TABS[0]
  const groups = shown.groups
  const menuCmd: CommandState = { isChecked: cmd.isChecked, trigger: id => { if (COMMANDS[id]) cmd.trigger(id); else void runAction(id) } }
  const ctx: Ctx = { cmd: menuCmd, menu, openMenu: setMenu }

  const goTool = (h: ToolHit) => {
    setCurrent(h.tab)
    setTimeout(() => {
      const el = document.querySelector(`.rb-group[data-group="${CSS.escape(h.group)}"]`)
      if (el) { el.classList.remove('rb-flash'); void (el as HTMLElement).offsetWidth; el.classList.add('rb-flash') }
    }, 30)
    if (h.command) menuCmd.trigger(h.command)
    else if (folded) fold(false)
  }
  // The title bar's search box.
  const goRef = useRef(goTool)
  goRef.current = goTool
  useEffect(() => {
    const on = (e: Event) => goRef.current((e as CustomEvent<ToolHit>).detail)
    window.addEventListener(TOOL_GO_EVENT, on)
    return () => window.removeEventListener(TOOL_GO_EVENT, on)
  }, [])

  const bodyRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const fit = () => fitGroups(body, groups)
    fit()
    let last = body.clientWidth
    const ro = new ResizeObserver(() => { if (body.clientWidth !== last) { last = body.clientWidth; fit() } })
    ro.observe(body)
    return () => ro.disconnect()
  }, [groups, folded])

  return (
    <div className={'ribbon' + (folded ? ' rb-folded' : '')}
      // A button leaves the focus in the page; fields still take it.
      onMouseDown={e => { const t = e.target as HTMLElement; if (t.closest('button') && !t.closest('input,select,textarea')) e.preventDefault() }}>
      <div className='rb-bar'>
        {!titleBar && <Corner ids={BAR_LEFT} ctx={ctx} side='left' />}
        <TabBar tabs={RIBBON_TABS} current={shown.name} onPick={pick} onFold={toggleFold} />
        <div className='rb-bar-fill' />
        {!titleBar && <><ToolSearch onGo={goTool} /><Corner ids={['user_guide']} ctx={ctx} side='right' /></>}
        <button type='button' className='rb-btn rb-fold' aria-expanded={!folded} title={folded ? 'Show the ribbon  (Ctrl+F1)' : 'Hide the ribbon  (Ctrl+F1)'}
          aria-label={folded ? 'Show the ribbon' : 'Hide the ribbon'} onClick={() => fold(!folded)}>
          <svg width='12' height='8' viewBox='0 0 12 8' aria-hidden='true'><path d={folded ? 'M1.5 1.5 L6 6 L10.5 1.5' : 'M1.5 6 L6 1.5 L10.5 6'} fill='none' stroke='currentColor' strokeWidth='1.6' strokeLinecap='round' strokeLinejoin='round' /></svg>
        </button>
      </div>
      {!folded && (
        <div className='rb-body' role='tabpanel' aria-label={shown.name} ref={bodyRef}>
          {groups.map(g => <Group key={`${shown.name}-${g.label}`} g={g} ctx={ctx} />)}
        </div>
      )}
      {menu && <Popup key={menu.owner} entries={menu.entries} anchor={menu.rect} cmd={menuCmd} onClose={closeMenu} iconSize={menu.iconSize} />}
    </div>
  )
}
