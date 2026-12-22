// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The kPDF icon and its starting image, drawn from code in the style of
// kBook, kPaint and kTeX:
//   node scripts/icon/make.mjs [icon|splash]
// writes public/icon.png (1024 px) and public/splash.png (1280 x 720).
//   npx tauri icon public/icon.png    makes every size of the packages
// Needs Google Chrome, which draws it.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

// A page standing at an angle: its own flat drawing (W x H), sheared.
const W = 400, H = 510, FOLD = 92
const [X, Y, AX, AY] = [300, 208, 0.93, -0.27]
const at = (x, y) => [X + AX * x, Y + AY * x + y]
const stand = (dx = 0, dy = 0) => `matrix(${AX} ${AY} 0 1 ${X + dx} ${Y + dy})`
const page = `M12 0H${W - FOLD}L${W} ${FOLD}V${H - 12}Q${W} ${H} ${W - 12} ${H}H12Q0 ${H} 0 ${H - 12}V12Q0 0 12 0Z`
const bar = (x, y, w, c = '#8a909c') => `<rect x="${x + 2}" y="${y + 3}" width="${w}" height="17" rx="8" fill="#5b1210" opacity=".18"/><rect x="${x}" y="${y}" width="${w}" height="17" rx="8" fill="${c}"/>`

// A highlighter pen from its point to its end, both on the screen.
function pen(tip, end, w) {
  const len = Math.hypot(end[0] - tip[0], end[1] - tip[1]), deg = Math.atan2(end[1] - tip[1], end[0] - tip[0]) * 180 / Math.PI
  const across = (id, stops) => `<linearGradient id="${id}" x1="0" y1="${-w}" x2="0" y2="${w}" gradientUnits="userSpaceOnUse">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`
  return `<g transform="translate(${tip.join(' ')}) rotate(${deg})">
  ${across('pb', [[0, '#c98a08'], [0.25, '#eeb01c'], [0.55, '#ffd75a'], [0.72, '#fff0b0'], [0.86, '#ffcf3f'], [1, '#c98a08']])}
  ${across('pg', [[0, '#141822'], [0.35, '#3e4858'], [0.68, '#a9b4c6'], [0.84, '#3e4858'], [1, '#141822']])}
  <path d="M0 ${-w * 0.1}L${w * 0.75} ${-w * 0.42}V${w * 0.42}L${w * 0.1} ${w * 0.36}Z" fill="#ffd21f" stroke="#8a5d06" stroke-width="3"/>
  <path d="M${w * 0.7} ${-w * 0.5}L${w * 1.7} ${-w * 0.92}V${w * 0.92}L${w * 0.7} ${w * 0.5}Z" fill="url(#pg)" stroke="#10131a" stroke-width="3"/>
  <path d="M${w * 1.7} ${-w}H${len - 14}Q${len} ${-w} ${len} ${-w + 14}V${w - 14}Q${len} ${w} ${len - 14} ${w}H${w * 1.7}Z" fill="url(#pb)" stroke="#8a5d06" stroke-width="3"/>
  <rect x="${len - w * 1.5}" y="${-w - 1}" width="${w * 0.62}" height="${2 * w + 2}" fill="url(#pg)"/></g>`
}

const mark = [44, 352, 214]   // the highlighted line: x, y, width
const tip = at(mark[0] + mark[2] + 6, mark[1] + 12)
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs>
  <filter id="shadow" x="-20%" y="-20%" width="150%" height="150%"><feGaussianBlur stdDeviation="16"/></filter><filter id="soft" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="7"/></filter>
  <linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e2463f"/><stop offset=".5" stop-color="#b3261e"/><stop offset="1" stop-color="#701310"/></linearGradient>
  <radialGradient id="glow" cx=".55" cy=".2" r=".62"><stop offset="0" stop-color="#ff8f84" stop-opacity=".75"/><stop offset="1" stop-color="#ff8f84" stop-opacity="0"/></radialGradient>
  <linearGradient id="sheet" x1="0" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#cdd1da"/></linearGradient>
  <linearGradient id="fold" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#f7f8fa"/><stop offset="1" stop-color="#8f96a5"/></linearGradient>
  <linearGradient id="band" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8483f"/><stop offset="1" stop-color="#a81c16"/></linearGradient>
  <clipPath id="on"><path d="${page}"/></clipPath></defs>
  <rect x="50" y="50" width="924" height="924" rx="196" fill="url(#tile)"/><rect x="50" y="50" width="924" height="924" rx="196" fill="url(#glow)"/>
  <rect x="50" y="50" width="924" height="924" rx="196" fill="none" stroke="#4a0c0a" stroke-width="8"/>
  <path d="${page}" transform="${stand(34, 26)}" fill="#2a0504" opacity=".6" filter="url(#shadow)"/>
  <path d="${page}" transform="${stand(-34, -20)}" fill="#969dab" stroke="#3a4050" stroke-width="3"/>
  <path d="${page}" transform="${stand(-17, -10)}" fill="#bcc1cc" stroke="#3a4050" stroke-width="3"/>
  <g transform="${stand()}">
    <path d="${page}" fill="url(#sheet)" stroke="#3a4050" stroke-width="3"/>
    <g clip-path="url(#on)"><path d="M${W - FOLD - 8} 6V${FOLD + 14}H${W + 10}Z" fill="#2a1010" opacity=".35" filter="url(#soft)"/></g>
    <path d="M${W - FOLD} 0V${FOLD - 12}Q${W - FOLD} ${FOLD} ${W - FOLD + 12} ${FOLD}H${W}Z" fill="url(#fold)" stroke="#3a4050" stroke-width="3" stroke-linejoin="round"/>
    <rect x="44" y="126" width="238" height="112" rx="14" fill="#3a0806" opacity=".35" transform="translate(5 7)"/>
    <rect x="44" y="126" width="238" height="112" rx="14" fill="url(#band)" stroke="#6d100c" stroke-width="3"/>
    <text x="163" y="214" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="90" text-anchor="middle" fill="#fff">PDF</text>
    ${bar(44, 286, 312)}
    <rect x="${mark[0] - 14}" y="${mark[1] - 15}" width="${mark[2] + 28}" height="46" rx="8" fill="#ffd21f"/>
    ${bar(...mark, '#6d5a1c')}${bar(44, 412, 290)}${bar(44, 456, 180)}
  </g>
  <g transform="translate(18 40)" opacity=".42" filter="url(#soft)"><path d="M${tip.join(' ')}L${tip[0] + 225} ${tip[1] - 150}" stroke="#1d0605" stroke-width="46" stroke-linecap="round"/></g>
  ${pen(tip, [tip[0] + 262, tip[1] - 262], 40)}
  <g font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="216" text-anchor="middle"><text x="520" y="917" fill="#4a0c0a">kPDF</text><text x="512" y="909" fill="#fff">kPDF</text></g></svg>`

// ---- the starting image: three pages standing on a dark desk ---------------
const LINE = '#a4a9b4'
const lines = (x, y, widths, step = 34) => widths.map((w, i) => `<rect x="${x}" y="${y + i * step}" width="${w}" height="12" rx="6" fill="${LINE}"/>`).join('')
function standing(x, y, k, body, back = 2) {
  const m = (dx, dy) => `matrix(${AX * k} ${AY * k} 0 ${k} ${x + dx} ${y + dy})`
  return `<path d="${page}" transform="${m(30, 26)}" fill="#000" opacity=".5" filter="url(#shadow)"/>
  ${Array.from({ length: back }, (_, i) => back - i).map(i => `<path d="${page}" transform="${m(-13 * i, -8 * i)}" fill="${i > 1 ? '#969dab' : '#bcc1cc'}" stroke="#3a4050" stroke-width="3"/>`).join('')}
  <g transform="${m(0, 0)}"><path d="${page}" fill="url(#sheet)" stroke="#3a4050" stroke-width="3"/>
  <path d="M${W - FOLD} 0V${FOLD - 12}Q${W - FOLD} ${FOLD} ${W - FOLD + 12} ${FOLD}H${W}Z" fill="url(#fold)" stroke="#3a4050" stroke-width="3" stroke-linejoin="round"/>${body}</g>`
}
const chart = `<rect x="44" y="52" width="180" height="20" rx="10" fill="#4a5160"/>${lines(44, 96, [220, 190])}
  <path d="M52 180V372H356" fill="none" stroke="#4a5160" stroke-width="5" stroke-linecap="round"/>
  ${[[78, 90, '#2f7de0'], [134, 130, '#3fae5a'], [190, 78, '#f0b51e'], [246, 164, '#c92f27'], [302, 118, '#8b57d6']].map(([x, h, c]) => `<rect x="${x}" y="${369 - h}" width="38" height="${h}" rx="4" fill="${c}"/>`).join('')}
  ${lines(44, 408, [310, 280])}`
const form = `<rect x="44" y="52" width="150" height="20" rx="10" fill="#4a5160"/>${[104, 160, 216].map((y, i) => `<rect x="44" y="${y}" width="30" height="30" rx="6" fill="#fff" stroke="#6d7380" stroke-width="4"/>${i < 2 ? `<path d="M51 ${y + 15}l8 9 14-19" fill="none" stroke="#1f8a3b" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>` : ''}<rect x="94" y="${y + 9}" width="${[190, 150, 210][i]}" height="12" rx="6" fill="${LINE}"/>`).join('')}
  ${lines(44, 282, [300, 270])}<path d="M44 440H330" stroke="#6d7380" stroke-width="4"/>
  <path d="M58 428c22-62 48-74 44-34-3 28-20 44-10 40 18-8 26-52 40-48 12 4-10 42 6 40 18-2 20-34 34-32 10 2-2 28 12 28 22 0 40-24 84-34" fill="none" stroke="#1c4fb0" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`
const text = `<rect x="44" y="112" width="238" height="112" rx="14" fill="url(#band)" stroke="#6d100c" stroke-width="3"/><text x="163" y="200" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="90" text-anchor="middle" fill="#fff">PDF</text>
  ${lines(44, 262, [312, 290])}<rect x="32" y="334" width="250" height="42" rx="8" fill="#ffd21f"/><rect x="44" y="349" width="226" height="12" rx="6" fill="#6d5a1c"/>${lines(44, 398, [300, 312, 200])}`
const [FX, FY, FK] = [684, 266, 0.84]
const nib = [FX + AX * FK * 288, FY + AY * FK * 288 + FK * 354]
const splash = () => `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">${svg.slice(svg.indexOf('<defs>'), svg.indexOf('</defs>'))}
  <linearGradient id="bg" x1="0" y1="0" x2=".9" y2="1"><stop offset="0" stop-color="#46201d"/><stop offset="1" stop-color="#170807"/></linearGradient>
  <radialGradient id="light" cx=".7" cy=".42" r=".6"><stop offset="0" stop-color="#e2463f" stop-opacity=".5"/><stop offset="1" stop-color="#e2463f" stop-opacity="0"/></radialGradient></defs>
  <rect width="1280" height="720" fill="url(#bg)"/><rect width="1280" height="720" fill="url(#light)"/>
  ${standing(948, 158, 0.78, chart)}${standing(446, 222, 0.76, form)}${standing(FX, FY, FK, text)}
  <g transform="translate(16 36)" opacity=".4" filter="url(#soft)"><path d="M${nib.join(' ')}L${nib[0] + 146} ${nib[1] - 97}" stroke="#1d0605" stroke-width="34" stroke-linecap="round"/></g>
  ${pen(nib, [nib[0] + 176, nib[1] - 176], 29)}
  <g font-family="Helvetica, Arial, sans-serif"><text x="64" y="330" font-size="104" font-weight="700" fill="#fff">kPDF</text><rect x="68" y="360" width="92" height="7" rx="3.5" fill="#ff5a4f"/>
  <text x="68" y="418" font-size="30" fill="#f3dfdc">View, annotate</text><text x="68" y="456" font-size="30" fill="#f3dfdc">and edit PDFs</text><text x="68" y="660" font-size="20" fill="#b08a86">Part of the Kherve office</text></g></svg>`

function render(svg, w, h, out) {
  const dir = mkdtempSync(join(tmpdir(), 'kpdf-icon-'))
  writeFileSync(join(dir, 'p.html'), `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`)
  execFileSync(CHROME, ['--headless=new', `--user-data-dir=${join(dir, 'profile')}`, '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=1', '--default-background-color=00000000',
    `--window-size=${w},${h}`, `--screenshot=${out}`, 'file://' + join(dir, 'p.html')], { stdio: 'ignore', timeout: 60000 })
  rmSync(dir, { recursive: true, force: true })
  console.log(out)
}
const root = new URL('../../', import.meta.url).pathname
const what = process.argv[2]
if (what !== 'splash') render(svg, 1024, 1024, root + 'public/icon.png')
if (what !== 'icon') render(splash(), 1280, 720, root + 'public/splash.png')
