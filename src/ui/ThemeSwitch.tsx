// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The status bar's Light / Dark switch, as kTeX has it (KherveTeX-React's
// StatusBar.tsx ThemeSwitch, from theme_switch.ThemeSwitch): a sliding pill
// whose knob shows a sun or a moon. On, it is filled with kPDF's red.
// The choice is the `theme` setting, kept with the others and applied at
// start; View ▸ Light / Dark set the same.
import { setSettings, useStore } from '../app/store.ts'

const ON = '#b3261e' // kPDF's red, the pill's fill when dark is on

export function ThemeSwitch() {
  const dark = useStore(s => s.settings.theme === 'dark')
  const h = 18
  const r = h / 2 - 2
  const cx = dark ? 39 - h / 2 : 1 + h / 2
  const cy = 10
  const rays = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]
  return (
    <button type='button' className='sb-switch' role='switch' aria-checked={dark} aria-label='Dark theme'
      title={dark ? 'Switch to the light theme' : 'Switch to the dark theme'}
      onClick={() => setSettings({ theme: dark ? 'light' : 'dark' })}>
      <svg width='40' height='20' viewBox='0 0 40 20' aria-hidden='true'>
        <defs>
          <mask id='sb-moon'>
            <circle cx={cx} cy={cy} r={r * 0.72} fill='white' />
            <circle cx={cx + r * 0.38} cy={cy - r * 0.3} r={r * 0.62} fill='black' />
          </mask>
        </defs>
        <rect x='1' y='1' width='38' height={h} rx={h / 2} fill={dark ? ON : '#c8cdd3'} />
        <circle cx={cx} cy={cy} r={r} fill='#ffffff' />
        {dark
          ? <circle cx={cx} cy={cy} r={r * 0.72} fill={ON} mask='url(#sb-moon)' />
          : (
            <g stroke='#d98a00' strokeWidth='1.1' strokeLinecap='round'>
              <circle cx={cx} cy={cy} r={r * 0.42} fill='#d98a00' stroke='none' />
              {rays.map(([dx, dy]) => (
                <line key={`${dx},${dy}`} x1={cx + dx * r * 0.62} y1={cy + dy * r * 0.62}
                  x2={cx + dx * r * 0.88} y2={cy + dy * r * 0.88} />
              ))}
            </g>
          )}
      </svg>
    </button>
  )
}
