// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The window: title bar, ribbon, document tabs, side panel, the document
// and the status bar. The reading view keeps only the title bar and the
// document.
import { useEffect, useState } from 'react'
import { runAction } from './app/actions.ts'
import { closeTab } from './app/file.ts'
import { commandForKey, editorOwns } from './app/shortcuts.ts'
import { currentTab, NO_FIND, patchTab, setSettings, setState, tabName, useStore, getState } from './app/store.ts'
import { goTo, turned, turnPage } from './app/view.ts'
import { stopReading } from './app/speech.ts'
import { useCommandState } from './ui/commands.ts'
import { Compare } from './ui/Compare.tsx'
import { History } from './ui/History.tsx'
import { DialogHost } from './ui/Dialogs.tsx'
import { FindBar } from './ui/FindBar.tsx'
import { Icon } from './ui/icons.tsx'
import { RecentButton } from './ui/RecentButton.tsx'
import { Ribbon } from './ui/Ribbon.tsx'
import { SidePanel } from './ui/SidePanel.tsx'
import { Slideshow } from './ui/Slideshow.tsx'
import { StartPage } from './ui/StartPage.tsx'
import { ThemeSwitch } from './ui/ThemeSwitch.tsx'
import { TitleBar, titleBarKind } from './ui/TitleBar.tsx'
import { COMMANDS, shortText } from './ui/ribbonModel.ts'
import { Viewer } from './viewer/Viewer.tsx'

function DocTabs() {
  const tabs = useStore(s => s.tabs)
  const current = useStore(s => s.current)
  if (tabs.length < 2) return null
  return (
    <div className='doctabs' role='tablist' aria-label='Open documents'>
      {tabs.map((t, i) => (
        <div key={t.info.id} className={'doctab' + (i === current ? ' on' : '')}>
          <button type='button' role='tab' aria-selected={i === current} title={t.info.path ?? tabName(t)} onClick={() => { stopReading(); setState({ current: i, find: NO_FIND }) }}
            onAuxClick={e => { if (e.button === 1) void closeTab(t) }}>{tabName(t)}{t.info.dirty ? ' •' : ''}</button>
          <button type='button' className='row-x' aria-label={`Close ${tabName(t)}`} title='Close' onClick={() => { void closeTab(t) }}>×</button>
        </div>
      ))}
    </div>
  )
}

// One page or two across, and whether the pages join up.
function ViewButtons() {
  const layout = useStore(s => s.settings.layout)
  const seamless = useStore(s => s.settings.seamless)
  const button = (icon: string, label: string, on: boolean, go: () => void) => (
    <button type='button' title={label} aria-label={label} aria-pressed={on} onClick={go}><Icon name={icon} size={16} /></button>
  )
  return (
    <span className='sb-view'>
      {button('one_page', 'One page across', layout === 'single', () => setSettings({ layout: 'single' }))}
      {button('two_pages', 'Two pages across', layout === 'double', () => setSettings({ layout: 'double' }))}
      <i />
      {button('seamless', 'No page breaks: one continuous sheet', seamless, () => setSettings({ seamless: !seamless }))}
    </span>
  )
}

function PageBox() {
  const tab = useStore(currentTab)!
  const [typed, setTyped] = useState<string | null>(null)
  const n = tab.info.pages.length
  const cols = useStore(s => (s.settings.layout === 'double' ? 2 : 1))
  return (
    <span className='sb-page'>
      <button type='button' title='The page before' aria-label='Previous page' disabled={turned(tab.page, -1, cols) < 0} onClick={() => turnPage(-1)}>‹</button>
      Page <input value={typed ?? tab.page + 1} aria-label='Page' style={{ width: `${String(n).length + 2}ch` }} onFocus={e => e.target.select()} onChange={e => setTyped(e.target.value)} onBlur={() => setTyped(null)}
        onKeyDown={e => { if (e.key === 'Enter') { const p = parseInt(typed ?? '', 10); if (p) goTo(p - 1); e.currentTarget.blur() } }} /> of {n}
      <button type='button' title='The next page' aria-label='Next page' disabled={turned(tab.page, 1, cols) >= n} onClick={() => turnPage(1)}>›</button>
    </span>
  )
}

function StatusBar() {
  const tab = useStore(currentTab)
  const busy = useStore(s => s.busy)
  const stop = useStore(s => s.stop)
  const tool = useStore(s => s.tool)
  const c = COMMANDS[`tool_${tool}`] ?? COMMANDS[tool === 'image' ? 'insert_image' : tool]
  return (
    <div className='statusbar'>
      <RecentButton />
      <span className='sb-path' title={tab?.info.path ?? ''}>{busy || (tab ? tab.info.path ?? 'Not saved yet' : '')}</span>
      {stop && <button type='button' className='sb-stop' onClick={stop}>Stop</button>}
      {tab && tab.info.signatures > 0 && <button type='button' className={'sb-stop' + (tab.info.all_hold ? ' sb-good' : '')} title='See the signatures' onClick={() => { void runAction('digital_sign') }}>{!tab.info.signed ? 'Signature no longer holds' : tab.info.dirty ? 'Changed since signed' : tab.info.all_hold ? 'Signed' : 'Check the signatures'}</button>}
      {tab && <><span className='sb-tool' title={c?.tooltip}>{c ? c.ribbon ?? shortText(c.text) : ''}</span><PageBox />
        <ViewButtons />
        <span className='sb-zoom'>
          <button type='button' title='Zoom out' aria-label='Zoom out' onClick={() => { void runAction('zoom_out') }}>−</button>
          <input type='range' min={-1} max={1} step={0.01} aria-label='Zoom' value={Math.log(tab.zoom) / Math.log(8)} onChange={e => patchTab(tab.info.id, { zoom: 8 ** +e.target.value, fit: null })} />
          <button type='button' title='Zoom in' aria-label='Zoom in' onClick={() => { void runAction('zoom_in') }}>+</button>
          <button type='button' className='sb-pct' title='Back to 100%' onClick={() => { void runAction('zoom_100') }}>{Math.round(tab.zoom * 100)}%</button>
        </span></>}
      <ThemeSwitch />
    </div>
  )
}

const bar = titleBarKind()
export default function App() {
  const cmd = useCommandState()
  const tab = useStore(currentTab)
  const theme = useStore(s => s.settings.theme)
  const reading = useStore(s => s.reading) && !!tab
  const find = useStore(s => s.find.open)
  const toast = useStore(s => s.toast)
  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  const { trigger } = cmd
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector('.dlg-backdrop')) return
      const id = commandForKey(e)
      if (id && !editorOwns(e, id)) { e.preventDefault(); e.stopPropagation(); trigger(id); return }
      if (id || (e.target as Element).closest?.('input, textarea, select, .qmenu')) return
      const t = currentTab()
      if (!t || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'Escape') {
        if (getState().reading) setState({ reading: false })
        else { setState({ tool: 'select', payload: '' }); patchTab(t.info.id, { selection: [], annot: null, picture: null }) }
        return
      }
      const desk = document.querySelector('.desk')
      const by: Record<string, () => void> = {
        ArrowRight: () => turnPage(1), ArrowLeft: () => turnPage(-1), Home: () => goTo(0), End: () => goTo(1e9),
        PageDown: () => desk?.scrollBy(0, desk.clientHeight * 0.9), PageUp: () => desk?.scrollBy(0, -desk.clientHeight * 0.9),
        ' ': () => desk?.scrollBy(0, desk.clientHeight * (e.shiftKey ? -0.9 : 0.9)), ArrowDown: () => desk?.scrollBy(0, 60), ArrowUp: () => desk?.scrollBy(0, -60),
      }
      if (by[e.key] && !(e.target as Element).closest?.('button')) { e.preventDefault(); by[e.key]() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [trigger])
  return (
    <div className={'window' + (reading ? ' reading' : '')}>
      {bar && <TitleBar kind={bar} />}
      {!reading && <><Ribbon cmd={cmd} titleBar={!!bar} /><DocTabs /></>}
      <div className='middle'>
        {tab ? <>{!reading && <SidePanel tab={tab} />}<div className='doc'>{find && <FindBar />}<Viewer key={tab.info.id} tab={tab} /></div></> : <StartPage />}
      </div>
      {reading ? <button type='button' className='leave-reading' onClick={() => setState({ reading: false })}>Leave the reading view (Esc)</button> : <StatusBar />}
      <Slideshow />
      <Compare />
      <History />
      <DialogHost />
      {toast && <div className='toast' role='status'>{toast}</div>}
    </div>
  )
}
