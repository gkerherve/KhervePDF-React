// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Every icon is drawn here, in code, on a 24-unit canvas, in the style of
// kTeX's and kBook's icons.tsx (whose drawing helpers these are). Colours
// are CSS variables, so a dark theme only has to redefine them.
import type { ReactElement, ReactNode } from 'react'

export interface IconProps {
  size?: number
  width?: number
  height?: number
  arg?: string
}
const INK = 'var(--icon-ink)'
const BLUE = 'var(--icon-blue)'
const PAPER = 'var(--icon-paper)'
const TINT = 'var(--icon-tint)'
const GREEN = '#107c10'
const RED = '#c42b1c'
const ORANGE = '#d96b00'
const SANS = "'Segoe UI', 'Helvetica Neue', Arial, sans-serif"
type Pt = [number, number]

function Svg({ size = 24, width, height, children }: { size?: number, width?: number, height?: number, children: ReactNode }) {
  return (
    <svg className='kicon' width={width ?? size} height={height ?? size} viewBox='0 0 24 24' aria-hidden='true'
      strokeLinecap='round' strokeLinejoin='round'>{children}</svg>
  )
}

function L(x1: number, y1: number, x2: number, y2: number, color = INK, w = 1.5, dash?: string): ReactElement {
  return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={w} strokeDasharray={dash} />
}

function R(x: number, y: number, w: number, h: number, o: { color?: string, fill?: string, r?: number, lw?: number, dash?: string } = {}): ReactElement {
  const r = o.r ?? 1.5
  return <rect x={x} y={y} width={w} height={h} rx={r} ry={r} stroke={o.color ?? INK} strokeWidth={o.lw ?? 1.5}
    fill={o.fill ?? 'none'} strokeDasharray={o.dash} />
}

function P(pts: Pt[], o: { color?: string, fill?: string, lw?: number, closed?: boolean } = {}): ReactElement {
  const d = pts.map(([x, y]) => `${x},${y}`).join(' ')
  return o.closed === false
    ? <polyline points={d} stroke={o.color ?? INK} strokeWidth={o.lw ?? 1.5} fill='none' />
    : <polygon points={d} stroke={o.color ?? INK} strokeWidth={o.lw ?? 1.5} fill={o.fill ?? 'none'} />
}

function D(x: number, y: number, r = 1.4, color = INK) {
  return <circle cx={x} cy={y} r={r} fill={color} />
}

function C(x: number, y: number, r: number, color = INK, w = 1.5, fill = 'none') {
  return <circle cx={x} cy={y} r={r} stroke={color} strokeWidth={w} fill={fill} />
}

function T(rect: [number, number, number, number], s: string, o: {
  size?: number, bold?: boolean, italic?: boolean, color?: string, family?: string,
} = {}): ReactElement {
  const [x, y, w, h] = rect
  return (
    <text x={x + w / 2} y={y + h / 2} textAnchor='middle' dominantBaseline='central'
      fontFamily={o.family ?? SANS} fontSize={o.size ?? 15} fontWeight={o.bold ? 700 : 400}
      fontStyle={o.italic ? 'italic' : 'normal'} fill={o.color ?? INK} stroke='none'>{s}</text>
  )
}

// A document sheet with a folded corner.
function Page(x = 5, y = 2.5, w = 14, h = 19, fold = 4): ReactElement {
  return <g>
    {P([[x, y], [x + w - fold, y], [x + w, y + fold], [x + w, y + h], [x, y + h]], { fill: PAPER })}
    {P([[x + w - fold, y], [x + w - fold, y + fold], [x + w, y + fold]], { closed: false })}
  </g>
}

function UndoArrow({ mirror, ...p }: IconProps & { mirror: boolean }) {
  const x = (v: number) => (mirror ? 24 - v : v)
  return <Svg {...p}>
    <path d={`M${x(9)},9.5 L${x(13)},9.5 C${x(21.5)},9.5 ${x(21.5)},20 ${x(13)},20 L${x(10)},20`} stroke={BLUE} strokeWidth={2} fill='none' />
    {P([[x(9.5), 4], [x(3.5), 9.5], [x(9.5), 15]], { color: BLUE, fill: BLUE, lw: 1 })}
  </Svg>
}

const Plus = (x: number, y: number) => <>{C(x, y, 4.2, GREEN, 1, GREEN)}{L(x - 2, y, x + 2, y, '#fff', 1.5)}{L(x, y - 2, x, y + 2, '#fff', 1.5)}</>
const Cross = (x: number, y: number) => <>{C(x, y, 4.2, RED, 1, RED)}{L(x - 1.7, y - 1.7, x + 1.7, y + 1.7, '#fff', 1.5)}{L(x - 1.7, y + 1.7, x + 1.7, y - 1.7, '#fff', 1.5)}</>
const Lines = (x1: number, x2: number, ys: number[], c = INK) => <>{ys.map(y => <g key={y}>{L(x1, y, x2, y, c, 1.2)}</g>)}</>
const Glass = (children?: ReactNode) => <>{C(10, 10, 6.5, INK, 1.7, PAPER)}{L(15, 15, 21, 21, INK, 2.4)}{children}</>
const Pencil = (x: number, y: number, c = ORANGE) => <path d={`M${x},${y} l7,-7 l2.4,2.4 l-7,7 l-3,0.6 z`} fill={c} stroke={INK} strokeWidth={0.9} />
const Head = (x: number, y: number, dir: 'u' | 'd' | 'l' | 'r', c = BLUE) => {
  const d = { u: [[-3, 3], [0, 0], [3, 3]], d: [[-3, -3], [0, 0], [3, -3]], l: [[3, -3], [0, 0], [3, 3]], r: [[-3, -3], [0, 0], [-3, 3]] }[dir] as Pt[]
  return P(d.map(([a, b]) => [x + a, y + b]), { closed: false, color: c, lw: 1.8 })
}
const Turn = (left: boolean) => <g transform={left ? undefined : 'translate(24,0) scale(-1,1)'}>
  {R(9, 9, 11, 12, { fill: PAPER })}<path d='M5,13 C4,6.5 9,3.5 14,4.5' stroke={BLUE} strokeWidth={1.8} fill='none' />{P([[2, 11], [5.2, 14.5], [8, 10.7]], { color: BLUE, fill: BLUE, lw: 0.6 })}</g>
const A = (s: string, o: { color?: string, size?: number, bold?: boolean, y?: number } = {}) => T([2, o.y ?? 0, 20, 19], s, { size: o.size ?? 15, bold: o.bold, color: o.color })

const ART: Record<string, () => ReactNode> = {
  new: () => <>{Page()}{Plus(18, 18)}</>,
  open: () => <><path d='M2.5,19.5 V5 h6.5 l2,2.5 h9 V19.5 z' fill='var(--icon-folder)' stroke={INK} strokeWidth={1.2} /><path d='M2.5,19.5 L6,10.5 h16 l-3.2,9 z' fill='var(--icon-folder-front)' stroke={INK} strokeWidth={1.2} /></>,
  save: () => <>{P([[3.5, 3.5], [17, 3.5], [20.5, 7], [20.5, 20.5], [3.5, 20.5]], { fill: TINT })}{R(7.5, 3.5, 8, 5.5, { fill: PAPER, r: 0.4, lw: 1.2 })}{R(6.8, 12.5, 10.4, 8, { fill: PAPER, r: 0.4, lw: 1.2 })}</>,
  save_as: () => <>{P([[2.5, 3.5], [14, 3.5], [17, 6.5], [17, 18.5], [2.5, 18.5]], { fill: TINT })}{R(6, 3.5, 7, 4.5, { fill: PAPER, r: 0.4, lw: 1.1 })}{Pencil(12, 21)}</>,
  compress: () => <>{Page()}{L(12, 6, 12, 10, BLUE, 1.8)}{Head(12, 10.5, 'd')}{L(12, 19, 12, 15, BLUE, 1.8)}{Head(12, 14.2, 'u')}</>,
  close: () => <>{Page()}{Cross(18, 18)}</>,
  print: () => <>{R(6.5, 3, 11, 6, { fill: PAPER, r: 0.6 })}{R(3, 8.5, 18, 8.5, { fill: TINT })}{R(6.5, 13.5, 11, 7.5, { fill: PAPER, r: 0.6 })}{D(17.8, 11, 0.9, GREEN)}</>,
  export: () => <>{Page(3, 2.5, 13, 19)}{L(11, 14, 21, 14, BLUE, 2)}{Head(21.5, 14, 'r')}</>,
  text_file: () => <>{Page()}{Lines(8, 16, [10, 13, 16])}</>,
  undo: () => null, redo: () => null,
  copy: () => <>{Page(3, 2.5, 11, 15, 3)}{Page(9.5, 7, 11, 15, 3)}</>,
  select_all: () => <>{R(3, 3, 18, 18, { color: BLUE, dash: '2.5 2.2', r: 1 })}{Lines(7, 17, [8, 12, 16])}</>,
  delete: () => <>{L(4, 6, 20, 6, INK, 1.6)}{L(9.5, 3.5, 14.5, 3.5, INK, 1.6)}<path d='M6,6 l1,15 h10 l1,-15 z' fill={PAPER} stroke={INK} strokeWidth={1.4} />{L(10, 10, 10.3, 17.5, RED, 1.4)}{L(14, 10, 13.7, 17.5, RED, 1.4)}</>,
  find: () => Glass(), select_text: () => <>{T([1, 1, 14, 20], 'A', { size: 17 })}<path d='M14.5,4.5 h5 M14.5,19.5 h5 M17,4.5 v15' stroke={BLUE} strokeWidth={1.8} fill='none' /></>,
  hand: () => <path d='M7,13 V6.5 a1.4,1.4 0 0 1 2.8,0 V11 V4.4 a1.4,1.4 0 0 1 2.8,0 V11 V5.4 a1.4,1.4 0 0 1 2.8,0 V12 V8 a1.4,1.4 0 0 1 2.8,0 V15 c0,4 -2.4,6.5 -6,6.5 c-3.4,0 -4.8,-1.7 -6.4,-4.6 L3.6,13.6 c-0.7,-1.3 1.2,-2.4 2.1,-1.3 z' fill={PAPER} stroke={INK} strokeWidth={1.4} />,
  object: () => <>{R(3.5, 3.5, 13, 13, { color: BLUE, dash: '2.5 2', r: 0.5 })}{P([[10, 9], [10, 21], [13, 18.2], [15, 22], [17, 21], [15.1, 17.4], [19, 17]], { fill: PAPER, lw: 1.3 })}</>,
  highlight: () => <><rect x={2.5} y={17} width={19} height={4.5} rx={1} fill='#ffd633' /><path d='M7,14.5 L15.5,3.5 L20,7 L11.5,17 L7.5,17.3 z' fill={PAPER} stroke={INK} strokeWidth={1.4} />{L(12.7, 7.2, 17.2, 10.6, INK, 1.2)}</>,
  underline: () => <>{A('U')}{L(5, 20.5, 19, 20.5, BLUE, 2.2)}</>, strikeout: () => <>{A('S', { y: 2 })}{L(4, 12, 20, 12, RED, 1.9)}</>,
  squiggly: () => <>{A('W', { size: 14 })}<path d='M4,20.5 q2,-3 4,0 t4,0 t4,0 t4,0' stroke={RED} strokeWidth={1.7} fill='none' /></>,
  pen: () => <><path d='M3,19 C6,12 8,22 12,18' stroke={BLUE} strokeWidth={2} fill='none' />{Pencil(11.5, 16.5)}</>,
  line: () => L(4, 19.5, 20, 4.5, INK, 2), arrow: () => <>{L(4, 19.5, 17.5, 6.5, INK, 2)}{P([[20.5, 3.5], [18.6, 10], [14, 5.4]], { fill: INK, lw: 0.8 })}</>,
  rect: () => R(3.5, 5.5, 17, 13, { fill: TINT, r: 0.8, lw: 1.7 }), ellipse: () => <ellipse cx={12} cy={12} rx={9} ry={6.5} fill={TINT} stroke={INK} strokeWidth={1.7} />,
  text: () => <>{R(3, 4.5, 18, 15, { color: BLUE, dash: '2.5 2', r: 0.6 })}{T([3, 3.5, 18, 16], 'T', { size: 13, bold: true })}</>,
  note: () => <>{P([[3.5, 3.5], [20.5, 3.5], [20.5, 14.5], [14.5, 20.5], [3.5, 20.5]], { fill: '#ffe066', lw: 1.3 })}{P([[20.5, 14.5], [14.5, 14.5], [14.5, 20.5]], { fill: PAPER, lw: 1.2 })}{Lines(7, 16.5, [8, 11.3])}</>,
  erase: () => <>{P([[9, 20], [3, 14], [13, 4], [20, 11], [11.5, 20]], { fill: PAPER })}{P([[7.7, 9.3], [14.7, 16.3], [20, 11], [13, 4]], { fill: '#f3a6b0' })}{L(9, 20.4, 21, 20.4, INK, 1.4)}</>,
  stamp: () => <><path d='M9.5,13.5 C10.5,10 8,8.5 8.5,6 a3.5,3.5 0 0 1 7,0 C16,8.5 13.5,10 14.5,13.5 z' fill={TINT} stroke={INK} strokeWidth={1.4} />{R(4.5, 13.5, 15, 4, { fill: PAPER, r: 0.8 })}{L(5, 21, 19, 21, RED, 2)}</>,
  signature: () => <><path d='M3,16 C7,3 10.5,4 8.5,11 C7,17.5 10,17 12,12.5 C13,17 15,16.5 16.5,14 C17.5,16.5 19,16 21,14.5' stroke={BLUE} strokeWidth={1.8} fill='none' />{L(3, 20.5, 21, 20.5, INK, 1.3)}</>,
  comments: () => <><path d='M3,4 h18 v12.5 h-10 l-4.5,4.5 v-4.5 h-3.5 z' fill={PAPER} stroke={INK} strokeWidth={1.5} />{Lines(7, 17, [8, 12], BLUE)}</>,
  flatten: () => <>{P([[12, 3], [21, 7], [12, 11], [3, 7]], { fill: TINT })}{L(12, 12.5, 12, 16, BLUE, 1.8)}{Head(12, 16.5, 'd')}{L(3, 20.5, 21, 20.5, INK, 2)}</>,
  edit_text: () => <>{T([0, 0, 15, 18], 'A', { size: 16, bold: true })}{Pencil(12, 20.5)}{L(3, 20.5, 10, 20.5, BLUE, 1.6)}</>,
  move_text: () => <>{T([0, 0, 13, 14], 'A', { size: 14, bold: true })}{L(15, 9, 15, 22, BLUE, 1.7)}{L(8.5, 15.5, 21.5, 15.5, BLUE, 1.7)}{Head(15, 8.8, 'u')}{Head(15, 22.2, 'd')}{Head(8.3, 15.5, 'l')}{Head(21.7, 15.5, 'r')}</>,
  picture: () => <>{R(3, 4.5, 18, 15, { fill: PAPER })}{D(8, 9, 1.8, ORANGE)}{P([[4, 18.5], [10, 12], [13, 15], [16.5, 10.5], [20, 15], [20, 18.5]], { color: GREEN, fill: GREEN, lw: 0.6 })}</>,
  image: () => <>{R(2.5, 3.5, 16, 13, { fill: PAPER })}{D(7, 7.5, 1.6, ORANGE)}{P([[3.5, 15.5], [8.5, 10], [11.5, 13], [14, 9.5], [17.5, 13], [17.5, 15.5]], { color: GREEN, fill: GREEN, lw: 0.6 })}{Plus(18.5, 18)}</>,
  delete_text: () => <>{T([0, 0, 16, 18], 'A', { size: 16, bold: true })}{Cross(17.5, 17.5)}</>,
  whiteout: () => <>{Lines(3, 21, [5, 9.5, 14, 18.5])}{R(6, 7, 12, 9, { fill: PAPER, r: 0.5, color: BLUE })}</>,
  redact: () => <>{Lines(3, 21, [4.5, 19.5])}<rect x={3} y={8} width={18} height={3.6} fill={INK} /><rect x={3} y={13} width={11} height={3.6} fill={INK} /></>,
  apply_redact: () => <>{Page(3, 2.5, 14, 19)}<rect x={5.5} y={10} width={9} height={3.2} fill={INK} />{C(18, 18, 4.4, GREEN, 1, GREEN)}{P([[15.8, 18], [17.5, 19.7], [20.4, 16.4]], { closed: false, color: '#fff', lw: 1.5 })}</>,
  form: () => <>{R(3, 3.5, 18, 17, { fill: PAPER })}{R(6, 6.5, 4, 4, { r: 0.5, lw: 1.2, color: BLUE })}{P([[6.8, 8.4], [7.8, 9.6], [9.8, 6.8]], { closed: false, color: GREEN, lw: 1.3 })}{Lines(12.5, 18, [8.5])}{R(6, 13.5, 12, 4, { r: 0.5, lw: 1.2, color: BLUE, fill: TINT })}</>,
  page_insert: () => <>{Page(3, 2.5, 13, 19)}{Plus(18, 17.5)}</>, page_delete: () => <>{Page(3, 2.5, 13, 19)}{Cross(18, 17.5)}</>,
  page_merge: () => <>{Page(2.5, 2.5, 10, 13, 3)}{Page(11.5, 8.5, 10, 13, 3)}{Plus(6.5, 19)}</>, page_duplicate: () => <>{Page(3, 2.5, 11, 15, 3)}{Page(9.5, 6.5, 11, 15, 3)}{Lines(12, 17.5, [13, 16], BLUE)}</>,
  rotate_l: () => Turn(true), rotate_r: () => Turn(false),
  page_up: () => <>{Page(3, 5, 11, 15, 3)}{L(18.5, 20, 18.5, 5, BLUE, 1.9)}{Head(18.5, 4.5, 'u')}</>, page_down: () => <>{Page(3, 4, 11, 15, 3)}{L(18.5, 4, 18.5, 19, BLUE, 1.9)}{Head(18.5, 19.7, 'd')}</>,
  extract: () => <>{R(3, 7, 11, 14, { fill: TINT })}{Page(10, 2.5, 11, 14, 3)}{L(13, 11.5, 18, 11.5, BLUE, 1.7)}{Head(18.3, 11.5, 'r')}</>,
  split: () => <>{Page(2, 5, 8, 14, 2.5)}{Page(14, 5, 8, 14, 2.5)}{L(12, 2.5, 12, 21.5, RED, 1.5, '2.4 2')}</>,
  crop: () => <>{P([[6.5, 2], [6.5, 17.5], [22, 17.5]], { closed: false, lw: 1.9 })}{P([[2, 6.5], [17.5, 6.5], [17.5, 22]], { closed: false, color: BLUE, lw: 1.9 })}</>,
  uncrop: () => <>{R(7.5, 7.5, 9, 9, { dash: '2 2', r: 0.5 })}{P([[8, 3], [3, 3], [3, 8]], { closed: false, color: BLUE, lw: 1.8 })}{P([[16, 21], [21, 21], [21, 16]], { closed: false, color: BLUE, lw: 1.8 })}{P([[16, 3], [21, 3], [21, 8]], { closed: false, color: BLUE, lw: 1.8 })}{P([[8, 21], [3, 21], [3, 16]], { closed: false, color: BLUE, lw: 1.8 })}</>,
  page_numbers: () => <>{Page()}{T([5, 11, 14, 9], '12', { size: 8.5, bold: true, color: BLUE })}</>,
  watermark: () => <>{Page()}<g transform='rotate(-38 12 13)'>{T([2, 8, 20, 10], 'DRAFT', { size: 5.8, bold: true, color: RED })}</g></>,
  bookmark: () => P([[6, 3], [18, 3], [18, 21], [12, 16], [6, 21]], { fill: '#e57373', lw: 1.4 }),
  properties: () => <>{Page()}{T([5, 6, 14, 14], 'i', { size: 13, bold: true, color: BLUE })}</>,
  lock: () => <><path d='M7.5,11 V8 a4.5,4.5 0 0 1 9,0 V11' stroke={INK} strokeWidth={1.8} fill='none' />{R(5, 11, 14, 10, { fill: '#ffd97a' })}{D(12, 15.5, 1.5)}{L(12, 16, 12, 18.5, INK, 1.4)}</>,
  thumbs: () => <>{R(3, 3.5, 18, 17, { fill: PAPER })}{L(10, 3.5, 10, 20.5)}{R(4.9, 6, 3.4, 4, { r: 0.4, lw: 1.1, fill: TINT, color: BLUE })}{R(4.9, 13, 3.4, 4, { r: 0.4, lw: 1.1, fill: TINT, color: BLUE })}</>,
  outline: () => <>{[5.5, 10, 14.5, 19].map((y, i) => <g key={y}>{D(i % 2 ? 7.5 : 4, y, 1.3, BLUE)}{L(i % 2 ? 11 : 7.5, y, 20.5, y, INK, 1.4)}</g>)}</>,
  zoom_in: () => Glass(<>{L(7, 10, 13, 10, BLUE, 1.8)}{L(10, 7, 10, 13, BLUE, 1.8)}</>), zoom_out: () => Glass(L(7, 10, 13, 10, BLUE, 1.8)), zoom_100: () => Glass(T([4, 4.5, 12, 11], '1:1', { size: 6.2, bold: true, color: BLUE })),
  fit_width: () => <>{R(5.5, 3, 13, 18, { fill: PAPER })}{L(2, 12, 22, 12, BLUE, 1.8)}{Head(2, 12, 'l')}{Head(22, 12, 'r')}</>, fit_page: () => <>{R(5.5, 3, 13, 18, { fill: PAPER })}{L(12, 5.5, 12, 18.5, BLUE, 1.8)}{Head(12, 5.3, 'u')}{Head(12, 18.7, 'd')}</>,
  two_pages: () => <>{R(2.5, 4.5, 9, 15, { fill: PAPER, r: 0.6 })}{R(12.5, 4.5, 9, 15, { fill: PAPER, r: 0.6 })}{Lines(4.8, 9, [9, 12, 15], BLUE)}{Lines(14.8, 19, [9, 12, 15], BLUE)}</>,
  one_page: () => <>{R(6, 3.5, 12, 17, { fill: PAPER, r: 0.6 })}{Lines(8.8, 15.2, [8, 12, 16], BLUE)}</>,
  seamless: () => <><path d='M5.5,1.5 V22.5 H18.5 V1.5' fill={PAPER} stroke={INK} strokeWidth={1.4} />{Lines(8.5, 15.5, [5, 8.5], BLUE)}{L(3, 12, 21, 12, RED, 1.3, '2 2.4')}{Lines(8.5, 15.5, [15.5, 19], BLUE)}</>,
  night: () => <path d='M15,3.5 A9,9 0 1 0 20.5,15 A7.5,7.5 0 0 1 15,3.5 z' fill={TINT} stroke={BLUE} strokeWidth={1.6} />,
  light: () => <>{C(12, 12, 4, ORANGE, 1.4, '#ffd97a')}{[0, 45, 90, 135, 180, 225, 270, 315].map(a => <g key={a} transform={`rotate(${a} 12 12)`}>{L(12, 2.5, 12, 5.3, ORANGE, 1.7)}</g>)}</>,
  ribbon_fold: () => <>{R(3, 4, 18, 6, { fill: TINT, r: 1 })}{L(12, 21, 12, 14.5, BLUE, 1.9)}{Head(12, 14, 'u')}</>,
  reading: () => <><path d='M12,6 C9.5,4 6,3.8 2.5,4.5 V18.5 C6,17.8 9.5,18 12,20 C14.5,18 18,17.8 21.5,18.5 V4.5 C18,3.8 14.5,4 12,6 z' fill={PAPER} stroke={INK} strokeWidth={1.5} />{L(12, 6, 12, 20, INK, 1.2)}{Lines(5, 9.5, [8.5, 11.5], BLUE)}{Lines(14.5, 19, [8.5, 11.5], BLUE)}</>,
  slideshow: () => <>{R(3, 4, 18, 12, { fill: PAPER })}{L(12, 16, 12, 18)}{L(7.5, 21, 12, 17.7)}{L(16.5, 21, 12, 17.7)}{P([[10, 7], [15, 10], [10, 13]], { color: GREEN, fill: GREEN, lw: 1 })}</>,
  read_aloud: () => <>{P([[3, 9], [7, 9], [12, 4.5], [12, 19.5], [7, 15], [3, 15]], { fill: TINT })}<path d='M15,9 a4.5,4.5 0 0 1 0,6 M17.5,6 a8.5,8.5 0 0 1 0,12' stroke={BLUE} strokeWidth={1.8} fill='none' /></>,
  compare: () => <>{Page(2, 4, 9, 15, 2.5)}{Page(13, 4, 9, 15, 2.5)}{L(4.5, 12, 8.5, 12, RED, 1.8)}{L(15.5, 12, 19.5, 12, GREEN, 1.8)}</>,
  ocr: () => <>{P([[3, 8], [3, 3], [8, 3]], { closed: false, color: BLUE, lw: 1.8 })}{P([[16, 3], [21, 3], [21, 8]], { closed: false, color: BLUE, lw: 1.8 })}{P([[3, 16], [3, 21], [8, 21]], { closed: false, color: BLUE, lw: 1.8 })}{P([[16, 21], [21, 21], [21, 16]], { closed: false, color: BLUE, lw: 1.8 })}{T([2, 2, 20, 20], 'A', { size: 13, bold: true })}</>,
  history: () => <>{C(12, 12, 8.5, INK, 1.6, PAPER)}{P([[12, 6.5], [12, 12], [16, 14]], { closed: false, color: BLUE, lw: 1.9 })}</>, recent: () => <>{C(12, 12, 8.5, INK, 1.7)}{P([[12, 6.5], [12, 12], [16, 14]], { closed: false, lw: 1.8 })}</>,
  ai: () => <path d='M11,3 L13.2,9.3 L19.5,11.5 L13.2,13.7 L11,20 L8.8,13.7 L2.5,11.5 L8.8,9.3 z M19,2.5 l0.9,2.4 l2.4,0.9 l-2.4,0.9 l-0.9,2.4 l-0.9,-2.4 l-2.4,-0.9 l2.4,-0.9 z' fill={TINT} stroke={BLUE} strokeWidth={1.3} />,
  certificate: () => <>{R(3, 3.5, 18, 12.5, { fill: PAPER })}{Lines(6, 13, [7.5, 11])}{C(16, 14.5, 3.4, ORANGE, 1.3, '#ffd97a')}{P([[14, 17], [13.5, 22], [16, 20.4], [18.5, 22], [18, 17]], { fill: '#ffd97a', color: ORANGE, lw: 1.1 })}</>,
  reference: () => <>{R(4, 3, 14, 18, { fill: TINT })}{L(8, 3, 8, 21)}{Plus(18, 17.5)}</>,
  help: () => <>{C(12, 12, 9, INK, 1.7)}{T([2, 2.5, 20, 20], '?', { size: 13, bold: true })}</>,
  update: () => <>{C(12, 12, 9, GREEN, 1.6, PAPER)}{L(12, 6.5, 12, 15.5, GREEN, 2)}{Head(12, 16.8, 'd', GREEN)}</>, auto_update: () => <>{R(3.5, 5, 17, 15.5, { fill: PAPER })}{L(3.5, 9.5, 20.5, 9.5)}{L(8, 3, 8, 6.5)}{L(16, 3, 16, 6.5)}{P([[8, 14.5], [11, 17.5], [16.5, 12]], { closed: false, color: GREEN, lw: 2 })}</>,
  about: () => <>{C(12, 12, 9, BLUE, 1.7, PAPER)}{D(12, 7.6, 1.4, BLUE)}{L(12, 11.3, 12, 17, BLUE, 2.2)}</>,
  pdf_file: () => <>{Page()}<rect x={3} y={11} width={14} height={6.5} rx={1} fill='#c62828' />{T([3, 11, 14, 6.5], 'PDF', { size: 5, bold: true, color: '#fff' })}</>,
}
export const hasIcon = (name: string) => name in ART

export function Icon({ name, ...p }: IconProps & { name: string }) {
  if (name === 'undo' || name === 'redo') return <UndoArrow mirror={name === 'redo'} {...p} />
  return <Svg {...p}>{ART[name]?.()}</Svg>
}
