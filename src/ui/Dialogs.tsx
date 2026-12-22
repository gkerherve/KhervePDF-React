// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The app's modal dialogs, as promises: askForm (any number of fields),
// askText, askChoice and showInfo.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { pickOpen } from '../platform/tauri.ts'

export interface FormField {
  id: string
  label: string
  kind?: 'text' | 'file' | 'area' | 'password' | 'number' | 'select' | 'check' | 'color' | 'signature'
  value?: string
  options?: [string, string][]
  hint?: string
}
interface Request {
  title: string
  message?: ReactNode
  fields: FormField[]
  buttons: string[]
  // The button Enter presses; Escape picks the last (Cancel / Close).
  primary: number
  wide?: boolean
  resolve: (r: { button: number, values: Record<string, string> }) => void
}

let queue: Request[] = []
const listeners = new Set<() => void>()
const set = (q: Request[]) => { queue = q; for (const l of listeners) l() }
const ask = (r: Omit<Request, 'resolve'>) => new Promise<{ button: number, values: Record<string, string> }>(resolve => set([...queue, { ...r, resolve }]))

export async function askForm(title: string, fields: FormField[], ok = 'OK', message?: ReactNode): Promise<Record<string, string> | null> {
  const r = await ask({ title, fields, message, buttons: [ok, 'Cancel'], primary: 0 })
  return r.button === 0 ? r.values : null
}
// The same with more buttons: the one pressed, and what was filled in.
export async function askMore(title: string, fields: FormField[], buttons: string[], message?: ReactNode): Promise<[number, Record<string, string>]> {
  const r = await ask({ title, fields, message, buttons, primary: 0 })
  return [r.button, r.values]
}
export async function askText(title: string, label: string, value = '', kind: FormField['kind'] = 'text'): Promise<string | null> {
  const r = await askForm(title, [{ id: 'v', label, value, kind }])
  return r ? r.v : null
}
// The index of the button pressed (the last one on Escape).
export async function askChoice(title: string, message: ReactNode, buttons: string[], primary = 0): Promise<number> {
  return (await ask({ title, message, fields: [], buttons, primary })).button
}
export async function showInfo(title: string, message: ReactNode, wide = false): Promise<void> {
  await ask({ title, message, fields: [], buttons: ['Close'], primary: 0, wide })
}

type Stroke = [number, number][]
function SignaturePad({ onChange }: { onChange: (v: string) => void }) {
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const live = useRef<Stroke[]>([])
  const at = (e: React.PointerEvent): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }
  const put = (s: Stroke[]) => { live.current = s; setStrokes(s); onChange(s.length ? JSON.stringify(s) : '') }
  return (
    <div className='sign-pad'>
      <svg width={460} height={170}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); put([...live.current, [at(e)]]) }}
        onPointerMove={e => { if (e.buttons & 1 && live.current.length) put([...live.current.slice(0, -1), [...live.current[live.current.length - 1], at(e)]]) }}>
        <line x1={30} y1={130} x2={430} y2={130} stroke='#c4c4c4' strokeDasharray='4 4' />
        {strokes.map((s, i) => <polyline key={i} points={s.map(p => p.join(',')).join(' ')} fill='none' stroke='#0d1a73' strokeWidth={2.4} strokeLinecap='round' strokeLinejoin='round' />)}
      </svg>
      <button type='button' onClick={() => put([])}>Clear</button>
    </div>
  )
}

function FieldRow({ f, value, onChange, first }: { f: FormField, value: string, onChange: (v: string) => void, first: boolean }) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  useEffect(() => { if (first) requestAnimationFrame(() => { ref.current?.focus(); ref.current?.select?.() }) }, [first])
  if (f.kind === 'signature') return <SignaturePad onChange={onChange} />
  if (f.kind === 'check') {
    return <label className='dlg-check'><input type='checkbox' checked={value === '1'} onChange={e => onChange(e.target.checked ? '1' : '')} />{f.label}</label>
  }
  if (f.kind === 'file') {
    return (
      <div className='dlg-field'>
        <span>{f.label}</span>
        <div className='dlg-file'>
          <input ref={ref} type='text' aria-label={f.label} value={value} onChange={e => onChange(e.target.value)} />
          <button type='button' onClick={() => { void pickOpen('certificate').then(([p]) => { if (p) onChange(p) }) }}>Browse…</button>
        </div>
      </div>
    )
  }
  return (
    <label className='dlg-field'>
      <span>{f.label}</span>
      {f.kind === 'area' ? <textarea ref={ref} rows={5} value={value} onChange={e => onChange(e.target.value)} />
        : f.kind === 'select' ? <select value={value} onChange={e => onChange(e.target.value)}>{f.options!.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
          : <input ref={ref} type={f.kind ?? 'text'} value={value} step='any' onChange={e => onChange(e.target.value)} />}
      {f.hint && <small>{f.hint}</small>}
    </label>
  )
}

function Dialog({ req }: { req: Request }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(req.fields.map(f => [f.id, f.value ?? ''])))
  const done = (button: number) => { set(queue.filter(q => q !== req)); req.resolve({ button, values }) }
  const last = req.buttons.length - 1
  return (
    <div className='dlg-backdrop'>
      <div className={'dlg' + (req.wide ? ' dlg-wide' : '')} role='dialog' aria-modal='true' aria-label={req.title}
        onKeyDown={e => {
          e.stopPropagation()
          if (e.key === 'Escape') { e.preventDefault(); done(last) }
          else if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); done(req.primary) }
        }}>
        <div className='dlg-title'>{req.title}</div>
        <div className='dlg-scroll'>
          {req.message && <div className='dlg-message'>{req.message}</div>}
          {req.fields.map((f, i) => <FieldRow key={f.id} f={f} first={i === 0} value={values[f.id]} onChange={v => setValues(o => ({ ...o, [f.id]: v }))} />)}
        </div>
        <div className='dlg-buttons'>
          {req.buttons.map((b, i) => (
            <button type='button' key={b} className={i === req.primary ? 'primary' : ''} autoFocus={!req.fields.length && i === req.primary} onClick={() => done(i)}>{b}</button>
          ))}
        </div>
      </div>
    </div>
  )
}

export function DialogHost() {
  const req = useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l) } }, () => queue[0])
  const n = useRef(new WeakMap<Request, number>()), next = useRef(0)
  if (!req) return null
  if (!n.current.has(req)) n.current.set(req, ++next.current)
  return <Dialog key={n.current.get(req)} req={req} />
}
