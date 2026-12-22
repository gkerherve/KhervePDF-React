// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The recent PDFs, as the start page, the status bar's Recent button
// and Home ▸ Open ▾ show them: one list, kept in the settings (newest
// first), each with its name, folder, date and whether it is still there.
import { baseName, dirName, fileInfo } from '../platform/tauri.ts'
import { getState } from './store.ts'

export interface RecentEntry {
  path: string
  name: string
  folder: string
  modified: number | null
  exists: boolean
}

export async function recentEntries(paths: string[] = getState().settings.recent): Promise<RecentEntry[]> {
  return Promise.all(paths.map(async path => {
    const info = await fileInfo(path)
    return { path, name: baseName(path), folder: dirName(path) ?? '', modified: info.modified, exists: info.exists }
  }))
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const two = (n: number) => String(n).padStart(2, '0')

// "Today 14:05", "Yesterday 09:30", "12 Dec", "3 Mar 2025" (another year).
export function whenText(ms: number | null, now = new Date()): string {
  if (ms === null) return ''
  const d = new Date(ms)
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day(now) - day(d)) / 86400000)
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`
  if (days === 0) return `Today ${time}`
  if (days === 1) return `Yesterday ${time}`
  const date = `${d.getDate()} ${MONTHS[d.getMonth()]}`
  return d.getFullYear() === now.getFullYear() ? date : `${date} ${d.getFullYear()}`
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// The start page's "Last opened", worded as kSlide's (and PowerPoint's):
// "Today at 14:05", "Yesterday at 09:30", a weekday within the week
// ("Mon at 11:20"), else the date, "03/12/2026".
export function openedText(ms: number | null, now = new Date()): string {
  if (ms === null) return ''
  const d = new Date(ms)
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day(now) - day(d)) / 86400000)
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`
  if (days <= 0) return `Today at ${time}`
  if (days === 1) return `Yesterday at ${time}`
  if (days < 7) return `${WEEKDAYS[d.getDay()]} at ${time}`
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()}`
}
