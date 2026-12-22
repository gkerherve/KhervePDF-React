// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The desktop calls: the PDF engine (src-tauri/src/commands.rs), the
// system's file dialogs and the window.
export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

// `npm run dev` in a browser with src-tauri/examples/bridge.rs running:
// the engine over HTTP. A build has none of this.
const bridge = import.meta.env.DEV && !isTauri && typeof window !== 'undefined'
async function viaBridge<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(`/engine/${cmd}`, { method: 'POST', headers: { 'x-kpdf': '1' }, body: JSON.stringify(args) })
  if (!r.ok) throw new Error(await r.text())
  return (cmd === 'pdf_render' ? r.arrayBuffer() : r.json()) as Promise<T>
}

export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (bridge) return viaBridge<T>(cmd, args)
  if (!isTauri) throw new Error('kPDF opens PDFs in its desktop app; this browser preview only shows the window.')
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args)
}

export type Rect = [number, number, number, number]
export type Rgb = [number, number, number]

export interface OutlineItem { title: string, page?: number | null, uri?: string | null, children: OutlineItem[] }
export interface DocInfo {
  id: number, path: string | null, pages: { w: number, h: number }[], outline: OutlineItem[], has_form: boolean,
  encrypted: boolean, signed: boolean, all_hold: boolean, signatures: number, dirty: boolean, undo: string | null, redo: string | null, rev: number,
}
export interface TextLine { block: number, rect: Rect, text: string, xs: number[] }
export interface PageLink { rect: Rect, page: number | null, y: number | null, uri: string | null }
export interface Annot {
  id: number, kind: string, rect: Rect, color: Rgb | null, fill: Rgb | null, width: number, opacity: number,
  text: string, author: string, size: number,
}
export interface Field {
  id: number, page: number, kind: string, name: string, label: string, value: string, rect: Rect, readonly: boolean,
  multiline: boolean, options: string[], on: string,
}
export interface Picture { index: number, rect: Rect, width: number, height: number }
export interface EditBlock {
  block: number, rect: Rect, lines: string[], family: string, font: string, size: number, color: Rgb, bold: boolean,
  italic: boolean, pitch: number,
}
// Two documents compared: `change` says which change a spot belongs to.
export interface Spot { page: number, rect: Rect, change: number }
export interface Compared {
  removed: Spot[], added: Spot[], changes: { a: [number, number], b: [number, number], before: string, after: string }[],
  removed_words: number, added_words: number, no_text: boolean,
}
// A kept version of a file; `note` is a commit's subject, for those in git.
export interface Version { id: string, when: number, size: number, note: string | null, current: boolean }
// A certificate signature: good, added (the file grew after it), changed or unknown.
export interface Signature {
  name: string, issuer: string, self_made: boolean, out_of_date: boolean, when: number | null, reason: string, location: string,
  state: 'good' | 'added' | 'changed' | 'unknown',
}
export interface Meta {
  title: string, author: string, subject: string, keywords: string, creator?: string, producer?: string, format?: string,
  encryption?: string, created?: string, modified?: string,
}

export function pdf<T = DocInfo>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  return invoke<T>('pdf', { op: { op, ...args } })
}

export async function renderPage(doc: number, page: number, scale: number): Promise<ImageData> {
  const buf = await invoke<ArrayBuffer>('pdf_render', { doc, page, scale })
  const v = new DataView(buf)
  return new ImageData(new Uint8ClampedArray(buf, 8), v.getUint32(0, true), v.getUint32(4, true))
}

const PDF = { name: 'PDF', extensions: ['pdf'] }
const PICTURES = { name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'jp2', 'webp', 'svg'] }
const ANY = ['pdf', ...PICTURES.extensions, 'epub', 'xps', 'cbz']

// In a browser there are no file dialogs: a test leaves the answers here.
const answer = () => (bridge ? (window as { picks?: string[] }).picks?.shift() : undefined) ?? null

export async function pickOpen(kind: 'pdf' | 'any' | 'picture' | 'certificate', multiple = false): Promise<string[]> {
  if (!isTauri) return [answer()].filter(p => p !== null)
  const { open } = await import('@tauri-apps/plugin-dialog')
  const filters = kind === 'certificate' ? [{ name: 'Certificates', extensions: ['p12', 'pfx'] }] : kind === 'picture' ? [PICTURES] : kind === 'pdf' ? [PDF] : [{ name: 'PDFs, pictures and e-books', extensions: ANY }, PDF]
  const got = await open({ multiple, directory: false, filters })
  return Array.isArray(got) ? got : typeof got === 'string' ? [got] : []
}

export async function pickFolder(title: string): Promise<string | null> {
  if (!isTauri) return null
  const { open } = await import('@tauri-apps/plugin-dialog')
  const got = await open({ directory: true, multiple: false, title })
  return typeof got === 'string' ? got : null
}

export async function pickSave(suggested: string, ext = 'pdf'): Promise<string | null> {
  if (!isTauri) return answer()
  const { save } = await import('@tauri-apps/plugin-dialog')
  const path = await save({ defaultPath: suggested, filters: [ext === 'pdf' ? PDF : { name: ext === 'p12' ? 'Certificate' : 'Text', extensions: [ext] }] })
  return path ? (path.toLowerCase().endsWith('.' + ext) ? path : `${path}.${ext}`) : null
}

export async function fileInfo(path: string): Promise<{ exists: boolean, modified: number | null }> {
  return isTauri || bridge ? invoke('file_info', { path }) : { exists: false, modified: null }
}
export async function homePath(path: string): Promise<string> {
  if (!/^~(?=[\\/]|$)/.test(path)) return path
  const { homeDir } = await import('@tauri-apps/api/path')
  return (await homeDir()).replace(/[\\/]$/, '') + path.slice(1)
}
export const launchFiles = (): Promise<string[]> => (isTauri || bridge ? invoke<string[]>('launch_files').catch(() => []) : Promise.resolve([]))
// The recent files of the Python KhervePDF, which kPDF takes over from.
export const oldRecent = (): Promise<string[]> => (isTauri || bridge ? invoke<string[]>('old_recent').catch(() => []) : Promise.resolve([]))
export const printWindow = (): Promise<void> => (isTauri ? invoke('print_window') : Promise.resolve(window.print()))

export async function openUrl(url: string): Promise<void> {
  if (!isTauri) { window.open(url, '_blank', 'noopener'); return }
  const { openUrl } = await import('@tauri-apps/plugin-opener')
  await openUrl(url)
}

export async function setWindowTitle(title: string): Promise<void> {
  document.title = title
  if (!isTauri) return
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  await getCurrentWindow().setTitle(title)
}

export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path
export function dirName(path: string | null): string | null {
  if (!path) return null
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return i > 0 ? path.slice(0, i) : null
}
