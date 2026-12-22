// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Printing: the pages as pictures in a hidden sheet that only the printer
// sees (index.css @media print), then the system's print window.
import { printWindow, renderPage } from '../platform/tauri.ts'
import { busy, settled } from './file.ts'
import { setState, type Tab } from './store.ts'

export async function printTab(t: Tab): Promise<void> {
  await busy('Preparing to print…', async () => {
    await settled()
    document.getElementById('print')?.remove()
    const box = document.createElement('div')
    box.id = 'print'
    const { w, h } = t.info.pages[0]
    const css = document.createElement('style')
    css.textContent = `@page { size: ${w}pt ${h}pt; margin: 0 }`
    box.append(css)
    const urls: string[] = []
    for (let i = 0; i < t.info.pages.length; i++) {
      setState({ busy: `Preparing page ${i + 1} of ${t.info.pages.length}…` })
      const data = await renderPage(t.info.id, i, 200 / 72)
      const c = document.createElement('canvas')
      c.width = data.width; c.height = data.height
      c.getContext('2d')!.putImageData(data, 0, 0)
      const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', 0.92))
      if (!blob) throw new Error(`Page ${i + 1} could not be prepared for printing.`)
      const img = new Image()
      img.src = URL.createObjectURL(blob)
      urls.push(img.src)
      await img.decode()
      box.append(img)
    }
    document.body.append(box)
    await printWindow()
    // The print window reads the pages while it is open.
    window.addEventListener('focus', () => setTimeout(() => { box.remove(); urls.forEach(u => URL.revokeObjectURL(u)) }, 60000), { once: true })
  })
}
