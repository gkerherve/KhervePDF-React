// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Tools > Digital Signature: the signatures a PDF has, signing it with a
// certificate, and making a certificate.
import { busy, openFile, say, settled, stem } from '../app/file.ts'
import { currentTab, getState, setSettings, setState, toast, type Tab } from '../app/store.ts'
import { baseName, pdf, pickSave, type Field, type Rect, type Signature } from '../platform/tauri.ts'
import { askChoice, askForm, askMore, type FormField } from './Dialogs.tsx'

const STATES: Record<Signature['state'], [string, string]> = {
  good: ['✓', 'The document has not changed since it was signed.'],
  added: ['✓', 'What was signed has not changed. Something was added to the file afterwards, such as another signature.'],
  changed: ['✕', 'The document was changed after it was signed, or the signature is damaged.'],
  unknown: ['?', 'kPDF cannot check this kind of signature.'],
}
const date = (s: number) => new Date(s * 1000).toLocaleString([], { dateStyle: 'long', timeStyle: 'short' })

export function SignatureList({ all }: { all: Signature[] }) {
  return (
    <ul className='signatures'>
      {all.map((s, i) => (
        <li key={i} data-state={s.state}>
          <i aria-hidden='true'>{STATES[s.state][0]}</i>
          <div>
            <b>{s.name || 'Unknown signer'}</b>
            <span>{STATES[s.state][1]}</span>
            {s.when !== null && <small>Signed {date(s.when)}, by the clock of the signer’s computer</small>}
            {(s.reason || s.location) && <small>{[s.reason, s.location].filter(Boolean).join(' · ')}</small>}
            {s.issuer && <small>{s.self_made ? 'The signer made this certificate: nobody else confirms who they are.' : `Certificate from ${s.issuer}. kPDF does not check who that is.`}</small>}
            {s.out_of_date && <small className='bad'>The certificate was not valid on that day.</small>}
          </div>
        </li>
      ))}
    </ul>
  )
}

export async function digitalSignature(t: Tab): Promise<void> {
  await settled()
  const all = await pdf<Signature[]>('signatures', { doc: t.info.id })
  if (all.length && await askChoice(all.length > 1 ? 'Signatures' : 'Signature', <SignatureList all={all} />, ['Sign It Too…', 'Close'], 1) !== 0) return
  await signWith(t)
}

async function makeCertificate(): Promise<string | null> {
  let had: Record<string, string> = { name: getState().settings.author }, wrong = ''
  for (;;) {
    const r = await askForm('Make a certificate', [
      { id: 'name', label: 'Your name', value: had.name },
      { id: 'organisation', label: 'Organisation (optional)', value: had.organisation },
      { id: 'a', label: 'Password', kind: 'password', hint: 'Asked each time you sign. It cannot be recovered.' },
      { id: 'b', label: 'Again', kind: 'password' }], 'Save…',
    <>{wrong && <p className='bad'>{wrong}</p>}It shows that a document has not changed since you signed it. As you make it yourself, it does not prove who you are: for a contract, you may need one from a certificate authority. It is good for five years.</>)
    if (!r) return null
    had = r
    wrong = !r.name.trim() ? 'Write your name.' : !r.a ? 'Choose a password.' : r.a !== r.b ? 'The two passwords are not the same.' : ''
    if (wrong) continue
    const path = await pickSave(`${r.name.trim().replace(/[\\/:*?"<>|]/g, '')}.p12`, 'p12')
    if (!path) return null
    if (await busy('Making the certificate…', async () => { await pdf('make_certificate', { path, name: r.name, organisation: r.organisation, password: r.a }); return true })) {
      setSettings({ certificate: path })
      toast(`Saved ${baseName(path)}. Keep a copy of it.`, 6000)
      return path
    }
    return null
  }
}

// What is asked for once; the place on the page may still be missing. The
// password lives here only until the document is signed.
interface Signing { certificate: string, password: string, reason: string, location: string, page: number, field?: number, rect?: Rect, strokes?: [number, number][][] }
let waiting: { doc: number, signing: Signing, name: string } | null = null

export async function signWith(t: Tab, into?: Field): Promise<void> {
  waiting = null
  const s = getState().settings
  let path = s.certificate
  if (!path) {
    const b = await askChoice('Digital signature', 'You sign with a certificate: a .p12 or .pfx file from your organisation or a certificate authority, or one you make here.', ['I Have One', 'Make One…', 'Cancel'])
    if (b > 1) return
    if (b === 1) path = await makeCertificate() ?? ''
    if (b === 1 && !path) return
  }
  const empty: Field[] = []
  if (into) empty.push(into)
  else if (t.info.has_form) {
    for (let page = 0; page < Math.min(t.info.pages.length, 500); page++) empty.push(...(await pdf<Field[]>('fields', { doc: t.info.id, page })).filter(f => f.kind === 'signature' && !f.value))
  }
  const places: [string, string][] = [...empty.map((f, i): [string, string] => [String(i), `In the field “${f.label || f.name}” on page ${f.page + 1}`]), ['drag', 'Where I drag on the page'], ['none', 'Not shown on the page']]
  let had: Record<string, string> = { password: '', reason: '', location: s.signingPlace, where: places[0][0], ink: '1' }, wrong = ''
  for (;;) {
    const fields: FormField[] = [
      { id: 'certificate', label: 'Certificate', kind: 'file', value: path },
      { id: 'password', label: 'Its password', kind: 'password' },
      { id: 'reason', label: 'Reason (optional)', value: had.reason, hint: 'Such as: Approved' },
      { id: 'location', label: 'Place (optional)', value: had.location },
      { id: 'where', label: 'The signature is', kind: 'select', value: had.where, options: places },
      ...(s.signature ? [{ id: 'ink', label: 'With my drawn signature', kind: 'check', value: had.ink } as FormField] : [])]
    const [b, r] = await askMore('Sign with a certificate', fields, ['Sign…', 'Make a Certificate…', 'Cancel'],
      <>{wrong && <p className='bad'>{wrong}</p>}The signed document is a new file; this one stays as it is.</>)
    if (b === 2) return
    had = r
    wrong = ''
    if (b === 1) { path = await makeCertificate() ?? r.certificate; continue }
    path = r.certificate.trim()
    let name = ''
    if (!path) wrong = 'Choose your certificate.'
    else try { name = await pdf<string>('check_certificate', { path, password: r.password }) } catch (e) { wrong = e instanceof Error ? e.message : String(e) }
    if (wrong) continue
    setSettings({ certificate: path, signingPlace: r.location })
    const signing: Signing = { certificate: path, password: r.password, reason: r.reason, location: r.location, page: t.page, ...(r.ink && s.signature && r.where !== 'none' && { strokes: s.signature }) }
    if (r.where === 'drag') {
      waiting = { doc: t.info.id, signing, name }
      setState({ tool: 'certify', payload: '' })
      toast('Drag where the signature goes, or click.', 6000)
      return
    }
    const f = empty[Number(r.where)]
    await sign(t, f ? { ...signing, page: f.page, field: f.id } : signing, name)
    return
  }
}

// The box dragged for it.
export async function signHere(t: Tab, page: number, rect: Rect): Promise<void> {
  const w = waiting
  waiting = null
  setState({ tool: 'select', payload: '' })
  if (w?.doc !== t.info.id) { toast('Choose Tools ▸ Digital Signature first.'); return }
  await sign(t, { ...w.signing, page, rect }, w.name)
}

async function sign(t: Tab, signing: Signing, name: string): Promise<void> {
  const path = await pickSave(`${stem(t)} - signed.pdf`)
  if (!path) return
  if (getState().tabs.some(x => x.info.path === path)) { say(`${baseName(path)} is open. Choose another name.`); return }
  const when = new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
  const ok = await busy('Signing…', async () => { await settled(); await pdf('sign', { doc: t.info.id, path, signing: { ...signing, when } }); return true })
  if (!ok) return
  await openFile(path)
  if (currentTab()?.info.path === path) toast(`Signed by ${name}: ${baseName(path)}`, 5000)
}
