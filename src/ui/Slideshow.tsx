// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The slideshow: one whole page at a time on the full screen.
import { useEffect, useState } from 'react'
import { currentTab, useStore } from '../app/store.ts'
import { goTo, SHOW_EVENT } from '../app/view.ts'
import { isTauri } from '../platform/tauri.ts'
import { PageCanvas } from '../viewer/PageView.tsx'

async function full(on: boolean) {
  if (!isTauri) return
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  await getCurrentWindow().setFullscreen(on).catch(() => {})
}

export function Slideshow() {
  const [on, setOn] = useState(false)
  const [, seen] = useState(0)
  const tab = useStore(currentTab)
  const page = tab?.page ?? 0
  useEffect(() => {
    const show = () => { setOn(true); void full(true) }
    const size = () => seen(n => n + 1)
    window.addEventListener(SHOW_EVENT, show)
    window.addEventListener('resize', size)
    return () => { window.removeEventListener(SHOW_EVENT, show); window.removeEventListener('resize', size) }
  }, [])
  useEffect(() => {
    if (!on) return
    const key = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation()
      const p = currentTab()?.page ?? 0
      if (e.key === 'Escape' || e.key === 'F5') { setOn(false); void full(false) }
      else if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) goTo(p + 1)
      else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) goTo(p - 1)
      else if (e.key === 'Home') goTo(0)
      else if (e.key === 'End') goTo(1e9)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [on])
  if (!on || !tab) return null
  const { w, h } = tab.info.pages[page]
  const s = Math.min(window.innerWidth / w, window.innerHeight / h)
  return (
    <div className='show' onClick={() => goTo(page + 1)} onContextMenu={e => { e.preventDefault(); goTo(page - 1) }}>
      <div style={{ width: w * s, height: h * s }}><PageCanvas doc={tab.info.id} rev={tab.info.rev} page={page} scale={s * (window.devicePixelRatio || 1)} /></div>
      <span>{page + 1} / {tab.info.pages.length}</span>
    </div>
  )
}
