// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The kPDF icon, drawn from code in the style of kBook, kPaint and kTeX:
//   node scripts/icon/make.mjs        writes public/icon.png (1024 px)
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

const dir = mkdtempSync(join(tmpdir(), 'kpdf-icon-'))
const out = process.argv[2] ?? new URL('../../public/icon.png', import.meta.url).pathname
writeFileSync(join(dir, 'p.html'), `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`)
execFileSync(CHROME, ['--headless=new', `--user-data-dir=${join(dir, 'profile')}`, '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=1', '--default-background-color=00000000',
  '--window-size=1024,1024', `--screenshot=${out}`, 'file://' + join(dir, 'p.html')], { stdio: 'ignore', timeout: 60000 })
rmSync(dir, { recursive: true, force: true })
console.log(out)
