// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './App.css'
import './viewer/viewer.css'
import App from './App.tsx'
import { mayQuit, openFile } from './app/file.ts'
import { currentTab, getState, tabName, useStore } from './app/store.ts'
import { takeOldRecent } from './app/recent.ts'
import { checkUpdate } from './app/update.ts'
import { isTauri, launchFiles, setWindowTitle } from './platform/tauri.ts'
import { serveAssistants } from './mcp/service.ts'
import { ErrorBoundary } from './ui/ErrorBoundary.tsx'
import { Splash, SPLASH_HASH, splashStep } from './ui/Splash.tsx'
import { useEffect } from 'react'

// The saved theme before the first paint, so nothing flashes light.
document.documentElement.dataset.theme = getState().settings.theme

function Title() {
  const tab = useStore(currentTab)
  const title = tab ? `${tabName(tab)}${tab.info.dirty ? ' •' : ''} — kPDF` : 'kPDF'
  useEffect(() => { void setWindowTitle(title) }, [title])
  return null
}
async function openAsked() { for (const f of await launchFiles()) await openFile(f) }

if (location.hash === SPLASH_HASH) {
  // The starting image's own window: the card on a clear page.
  for (const el of [document.documentElement, document.body]) el.style.background = 'transparent'
  document.body.style.overflow = 'hidden'
  createRoot(document.getElementById('root')!).render(<Splash />)
} else {
  createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><Title /><App /></ErrorBoundary></StrictMode>)

  void splashStep('Building the window')
  void takeOldRecent()

  if (isTauri) {
    void (async () => {
      const [{ listen }, { getCurrentWindow }, { getCurrentWebview }] = await Promise.all([
        import('@tauri-apps/api/event'), import('@tauri-apps/api/window'), import('@tauri-apps/api/webview')])
      await listen('open-files', () => { void openAsked() })
      await getCurrentWebview().onDragDropEvent(async e => { if (e.payload.type === 'drop') for (const p of e.payload.paths) await openFile(p) })
      const win = getCurrentWindow()
      await win.onCloseRequested(async e => { if (!(await mayQuit())) e.preventDefault() })
      serveAssistants().catch(e => console.error('assistants:', e))
      void splashStep('Opening your PDF')
      // A big PDF, or one that asks for its password, is not waited for.
      await Promise.race([openAsked(), new Promise(r => setTimeout(r, 2500))])
    })().finally(() => splashStep('Ready'))
    setTimeout(() => { void checkUpdate(false) }, 4000)
  } else if (import.meta.env.DEV) void openAsked()
}
