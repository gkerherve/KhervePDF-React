// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// "Is there a newer kPDF?": the newest release of the KhervePDF project on
// GitHub, whose tag is the commit count ("v123"), as the Python app asked.
// Nothing is installed by itself: the button opens the download page.
import { VERSION, VERSION_NUMBER } from '../version.ts'
import { getState, setSettings, setState, toast } from './store.ts'

const API = 'https://api.github.com/repos/gkerherve/KhervePDF/releases/latest'
const PAGE = 'https://github.com/gkerherve/KhervePDF/releases/latest'
const DAY = 24 * 3600 * 1000

// "v123" is 123; the Python app's "v0.80" is 0, never newer than this one.
export const tagNumber = (tag: string) => Number(/^v?(\d+)/.exec(tag)?.[1] ?? 0)

export async function checkUpdate(asked: boolean): Promise<void> {
  const { autoUpdate, lastUpdateCheck } = getState().settings
  if (!asked && (!autoUpdate || Date.now() - lastUpdateCheck < DAY)) return
  try {
    const r = await fetch(API, { headers: { Accept: 'application/vnd.github+json' } })
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`)
    const { tag_name: tag = '', html_url: url = PAGE } = await r.json() as { tag_name?: string, html_url?: string }
    setSettings({ lastUpdateCheck: Date.now() })
    if (tagNumber(tag) > VERSION_NUMBER) setState({ update: { tag, url: url.startsWith('https://github.com/') ? url : PAGE } })
    else if (asked) toast(`kPDF ${VERSION} is the newest version.`)
  } catch (e) {
    if (asked) toast(`Could not check for updates: ${e instanceof Error ? e.message : e}`)
  }
}
