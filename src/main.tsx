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
import { ErrorBoundary } from './ui/ErrorBoundary.tsx'
import { useEffect } from 'react'

// The saved theme before the first paint, so nothing flashes light.
document.documentElement.dataset.theme = getState().settings.theme

function Title() {
  const tab = useStore(currentTab)
  const title = tab ? `${tabName(tab)}${tab.info.dirty ? ' •' : ''} — kPDF` : 'kPDF'
  useEffect(() => { void setWindowTitle(title) }, [title])
  return null
}
createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><Title /><App /></ErrorBoundary></StrictMode>)

async function openAsked() { for (const f of await launchFiles()) await openFile(f) }

void takeOldRecent()

if (isTauri) {
  void (async () => {
    const [{ listen }, { getCurrentWindow }, { getCurrentWebview }] = await Promise.all([
      import('@tauri-apps/api/event'), import('@tauri-apps/api/window'), import('@tauri-apps/api/webview')])
    await listen('open-files', () => { void openAsked() })
    await getCurrentWebview().onDragDropEvent(async e => { if (e.payload.type === 'drop') for (const p of e.payload.paths) await openFile(p) })
    const win = getCurrentWindow()
    await win.onCloseRequested(async e => { if (!(await mayQuit())) e.preventDefault() })
    await openAsked()
  })()
  setTimeout(() => { void checkUpdate(false) }, 4000)
} else if (import.meta.env.DEV) void openAsked()
