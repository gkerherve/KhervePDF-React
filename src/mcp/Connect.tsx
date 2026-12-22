// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Tools > Connect to Claude: which assistants may work in kPDF, and how far.
import { useEffect, useState } from 'react'
import { say } from '../app/file.ts'
import { toast } from '../app/store.ts'
import { invoke } from '../platform/tauri.ts'
import { showInfo } from '../ui/Dialogs.tsx'

interface Status { enabled: boolean, running: boolean, access: string, command: string, hosts: { id: string, name: string, installed: boolean, connected: boolean }[] }
const LEVELS: [string, string][] = [
  ['read', 'Only read open documents'],
  ['edit', 'Also change them and save them in place'],
  ['full', 'Also open files and write new ones'],
]

function Connect() {
  const [s, setS] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [restart, setRestart] = useState('')
  const [failed, setFailed] = useState('')
  const ask = async (cmd: string, args: Record<string, unknown> = {}) => {
    setBusy(true)
    try { setS(await invoke<Status>(cmd, args)); setFailed(''); return true } catch (e) { setFailed(e instanceof Error ? e.message : String(e)); return false } finally { setBusy(false) }
  }
  useEffect(() => { void ask('mcp_status') }, [])
  if (!s) return <p>{failed}</p>
  const connect = async (id: string, name: string, on: boolean) => {
    // Connecting is of no use while kPDF does not listen.
    if (on && !s.enabled && !(await ask('mcp_set', { enabled: true, access: s.access }))) return
    if (await ask('mcp_connect', { host: id, on })) setRestart(name)
  }
  const manual = JSON.stringify({ mcpServers: { kpdf: { command: s.command, args: ['--mcp-server'] } } }, null, 2)
  return (
    <div className='connect'>
      <p>Claude, or another assistant, can then read, search, edit, mark up and fill in the PDFs you have open here. You see each change, and Undo takes it back.</p>
      <label><input type='checkbox' checked={s.enabled} disabled={busy} onChange={e => void ask('mcp_set', { enabled: e.target.checked, access: s.access })} /><b>Let assistants work in kPDF</b><i className={s.running ? 'on' : ''}>{s.running ? 'On' : 'Off'}</i></label>
      <label>They may <select value={s.access} disabled={busy} onChange={e => void ask('mcp_set', { enabled: s.enabled, access: e.target.value })}>{LEVELS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <ul>
        {s.hosts.map(h => (
          <li key={h.id}><b>{h.name}</b><span>{h.connected ? 'Connected' : h.installed ? 'Not connected' : 'Not on this computer'}</span>
            <button type='button' disabled={busy || (!h.installed && !h.connected)} onClick={() => void connect(h.id, h.name, !h.connected)}>{h.connected ? 'Disconnect' : 'Connect'}</button></li>
        ))}
      </ul>
      {restart && <p className='next'>Quit {restart} and open it again. Then ask, for example: “In kPDF, summarise the open document and highlight its conclusions.”</p>}
      {failed && <p className='bad'>{failed}</p>}
      <details><summary>Another app</summary><p>Add this to its MCP settings:</p><pre>{manual}</pre>
        <button type='button' onClick={() => { navigator.clipboard.writeText(manual).then(() => toast('Copied', 1500), say) }}>Copy</button></details>
      <small>What an assistant reads here is sent to the company that runs it.</small>
    </div>
  )
}
export const showConnect = () => showInfo('Connect to Claude', <Connect />, true)
