// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The versions of the document at the left, the picked one at the right.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { compareVersion, copyVersion, endHistory, openVersion, restoreVersion, sizeText, versionsOf, whenText } from '../app/history.ts'
import { say } from '../app/file.ts'
import { setSettings, tabName, useStore, type Tab } from '../app/store.ts'
import { pdf, type DocInfo, type Version } from '../platform/tauri.ts'
import { PageCanvas } from '../viewer/PageView.tsx'
import { askChoice } from './Dialogs.tsx'

const GAP = 12

export function History() {
  const tab = useStore(s => s.tabs.find(t => t.info.id === s.history) ?? null)
  return tab?.info.path ? <Shown key={tab.info.id} tab={tab} path={tab.info.path} /> : null
}

function Preview({ info }: { info: DocInfo }) {
  const ref = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<[number, number, number]>([0, 0, 0])
  useLayoutEffect(() => {
    const el = ref.current!
    const see = () => setView([el.scrollTop, el.clientHeight, el.clientWidth])
    see()
    const ro = new ResizeObserver(see)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const k = Math.max(0.1, Math.min(1.6, (view[2] - 48) / Math.max(...info.pages.map(p => p.w))))
  const tops: number[] = []
  let y = GAP
  for (const p of info.pages) { tops.push(y); y += p.h * k + GAP }
  return (
    <div className='cmp-desk' ref={ref} tabIndex={0} aria-label='The pages of this version' onScroll={e => { const el = e.currentTarget; setView([el.scrollTop, el.clientHeight, el.clientWidth]) }}>
      {view[2] > 0 && info.pages.map((p, i) => (
        <div key={i} className='page' style={{ width: p.w * k, height: p.h * k, marginBottom: GAP }}>
          {tops[i] < view[0] + view[1] * 2 && tops[i] + p.h * k > view[0] - view[1] && <PageCanvas doc={info.id} rev={info.rev} page={i} scale={k * (window.devicePixelRatio || 1)} />}
        </div>
      ))}
    </div>
  )
}

function Shown({ tab, path }: { tab: Tab, path: string }) {
  const [all, setAll] = useState<Version[] | null>(null)
  const [picked, setPicked] = useState<Version | null>(null)
  const [info, setInfo] = useState<DocInfo | null>(null)
  const [working, setWorking] = useState(false)
  const keep = useStore(s => s.settings.keepVersions)
  const box = useRef<HTMLDivElement>(null)
  // Handed to the comparison, which closes it itself.
  const given = useRef(0)

  const load = () => versionsOf(path).then(l => { setAll(l); setPicked(l.find(v => !v.current) ?? l[0] ?? null) }).catch(e => { say(e); setAll([]) })
  useEffect(() => { void load() }, [path]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!picked) return
    let live = true, id = 0
    void openVersion(tab.info.id, path, picked).then(d => {
      if (!d) return
      id = d.id
      if (live) setInfo(d); else void pdf('close', { doc: id })
    })
    return () => { live = false; setInfo(null); if (id && given.current !== id) void pdf('close', { doc: id }) }
  }, [path, picked])

  const at = all && picked ? all.indexOf(picked) : -1
  useEffect(() => {
    box.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('.dlg-backdrop')) return
      // Nothing behind this view may answer, save or change anything.
      e.stopPropagation()
      const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : -1
      if (e.key === 'Escape') { e.preventDefault(); endHistory() }
      else if (all?.[to] && !(e.target as HTMLElement).closest?.('.cmp-desk')) {
        e.preventDefault(); setPicked(all[to]); box.current?.querySelectorAll('li')[to]?.scrollIntoView({ block: 'nearest' })
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [all, at])

  const act = async (f: (info: DocInfo, v: Version) => Promise<unknown>) => {
    if (!info || !picked || working) return
    setWorking(true)
    try { await f(info, picked) } catch (e) { say(e) } finally { setWorking(false) }
  }
  const forget = async () => {
    const r = await askChoice('Delete the older versions?', `Every kept version of ${tabName(tab)} but the one saved last is deleted for good. The file itself is not touched.`, ['Delete Them', 'Cancel'], 1)
    if (r === 0) { await pdf('forget_versions', { path }).catch(say); await load() }
  }
  const older = all?.some(v => !v.current && !v.id.startsWith('git:'))
  // What is on screen already is this version.
  const same = !!picked?.current && !tab.info.dirty
  return (
    <div className='cmp hist' role='dialog' aria-modal='true' aria-label='History' tabIndex={-1} ref={box}>
      <header>
        <b>History</b><span>{tabName(tab)}</span>
        <div>
          <button type='button' disabled={!info || same || working} onClick={() => void act((d, v) => { given.current = d.id; return compareVersion(tab, d, v) })}>Compare with Now</button>
          <button type='button' disabled={!info || working} onClick={() => void act((d, v) => copyVersion(tab, d, v))}>Save a Copy…</button>
          <button type='button' className='primary' disabled={!info || same || working} onClick={() => void act((d, v) => restoreVersion(tab, d, v))}>Restore This Version</button>
          <button type='button' onClick={endHistory}>Close</button>
        </div>
      </header>
      <div className='cmp-body'>
        <aside>
          <ol aria-label='Versions'>
            {all?.map(v => (
              <li key={v.id}><button type='button' className={v === picked ? 'on' : ''} aria-current={v === picked} onClick={() => setPicked(v)}>
                <b>{whenText(v.when)}</b><small>{v.current ? 'Saved last' : v.note !== null ? `From git: ${v.note || 'no message'}` : v === all[all.length - 1] ? 'The first one kept' : 'Saved'} · {sizeText(v.size)}</small></button></li>
            ))}
          </ol>
          <footer>
            <label><input type='checkbox' checked={keep} onChange={e => setSettings({ keepVersions: e.target.checked })} />Keep a version at each save</label>
            <small>Kept on this computer only.</small>
            {older && <button type='button' onClick={() => void forget()}>Delete Older Versions…</button>}
          </footer>
        </aside>
        <section className='cmp-pane'>
          {info ? <Preview key={info.id} info={info} /> : <div className='cmp-desk'><p>{all && !all.length ? 'No versions yet. From now on, each time you save this PDF, that version is kept here.' : ''}</p></div>}
        </section>
      </div>
    </div>
  )
}
