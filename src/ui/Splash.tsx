// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The starting image, as every Kherve app has it: a 640 x 360 picture over
// a dark strip with what is loading, a progress bar and the version. It is
// the "splash" window of tauri.conf.json, up while the main window loads
// hidden; main.tsx says when that is ready, and this one closes. The
// picture is public/splash.png, drawn by scripts/icon/make.mjs.
import { useEffect, useState } from 'react'
import { SHORT_NAME, VERSION } from '../version.ts'

export const SPLASH_HASH = '#splash'
export const SPLASH_STEP_EVENT = 'splash-step'
// The least time the splash stays up, from the start of the main page.
const MIN_SHOW_MS = 1500

const WIDTH = 640
const PICTURE_H = 360 // the 16:9 picture
const HEIGHT = PICTURE_H + 44 // and the strip beneath it
const RED = '#ff5a4f'
export const STEPS = ['Starting the PDF engine', 'Building the window', 'Opening your PDF', 'Ready'] as const
export type SplashStep = typeof STEPS[number]

export function Splash() {
  const [step, setStep] = useState<string>(STEPS[0])
  useEffect(() => {
    let off: (() => void) | undefined
    void import('@tauri-apps/api/event').then(({ listen }) =>
      listen<string>(SPLASH_STEP_EVENT, e => setStep(e.payload))).then(f => { off = f })
    // Should the main window never say it is ready, show it anyway: a
    // hidden window would look like an app that did not start.
    const timer = window.setTimeout(() => {
      void import('@tauri-apps/api/webviewWindow').then(async ({ WebviewWindow, getCurrentWebviewWindow }) => {
        await (await WebviewWindow.getByLabel('main'))?.show()
        await getCurrentWebviewWindow().close()
      })
    }, 10000)
    return () => { off?.(); clearTimeout(timer) }
  }, [])
  const i = STEPS.indexOf(step as SplashStep)
  const fraction = i >= 0 ? i / (STEPS.length - 1) : 0
  const font = "-apple-system, 'Segoe UI', system-ui, sans-serif"
  const bar = 260
  return (
    <svg width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className='splash' style={{ display: 'block' }}
      role='img' aria-label={`${SHORT_NAME} ${VERSION} is starting`}>
      <defs>
        <clipPath id='splash-clip'><rect width={WIDTH} height={HEIGHT} rx={14} /></clipPath>
        <clipPath id='splash-track'><rect x={20} y={PICTURE_H + 28} width={bar} height={4} rx={2} /></clipPath>
      </defs>
      <g clipPath='url(#splash-clip)'>
        <image href='splash.png' x={0} y={0} width={WIDTH} height={PICTURE_H} preserveAspectRatio='xMidYMid slice' />
        <rect y={PICTURE_H} width={WIDTH} height={HEIGHT - PICTURE_H} fill='#160807' />
        <text x={20} y={PICTURE_H + 14} dominantBaseline='central' fontFamily={font} fontSize='12px'
          fill='rgba(255,255,255,0.84)'>{step}{step === 'Ready' ? '' : '…'}</text>
        <rect x={20} y={PICTURE_H + 28} width={bar} height={4} rx={2} fill='rgba(255,255,255,0.14)' />
        <rect className='splash-bar' x={20} y={PICTURE_H + 28} height={4} rx={2} fill={RED} style={{ width: bar * Math.max(0.06, fraction) }} />
        <g clipPath='url(#splash-track)'><rect className='splash-glint' x={20} y={PICTURE_H + 28} width={44} height={4} rx={2} fill='rgba(255,255,255,0.35)' /></g>
        <text x={WIDTH - 20} y={PICTURE_H + 14} textAnchor='end' dominantBaseline='central' fontFamily={font}
          fontSize='12px' fill='rgba(255,255,255,0.59)'>{SHORT_NAME} {VERSION}</text>
        <text x={WIDTH - 20} y={PICTURE_H + 30} textAnchor='end' dominantBaseline='central' fontFamily={font}
          fontSize='10.5px' fill='rgba(255,255,255,0.36)'>© 2026 Gwilherm Kerherve · GPL-3.0</text>
      </g>
    </svg>
  )
}

// From the main window: the next start-up step, then (at "Ready") the main
// window shown and the splash closed. Outside the desktop app, nothing.
export async function splashStep(step: SplashStep): Promise<void> {
  const { isTauri } = await import('../platform/tauri.ts')
  if (!isTauri) return
  const { emit } = await import('@tauri-apps/api/event')
  await emit(SPLASH_STEP_EVENT, step).catch(() => {})
  if (step !== 'Ready') return
  const { WebviewWindow, getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow')
  const me = getCurrentWebviewWindow()
  if (me.label !== 'main') return
  // The web app starts in well under a second: hold the picture long
  // enough to be seen.
  const shown = performance.now()
  if (shown < MIN_SHOW_MS) await new Promise(r => setTimeout(r, MIN_SHOW_MS - shown))
  await me.show().catch(() => {})
  await me.setFocus().catch(() => {})
  await (await WebviewWindow.getByLabel('splash'))?.close().catch(() => {})
}
