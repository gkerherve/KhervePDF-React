// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
import { APP_NAME, SHORT_NAME, VERSION } from '../version.ts'

export function AboutText() {
  return (
    <div className='about'>
      <p><b>{SHORT_NAME} {VERSION}</b> — {APP_NAME}, rewritten in Rust with a React window.</p>
      <p>Copyright © 2026 Gwilherm Kerherve. Free software under the GNU General Public License, version 3 or later, with no warranty.</p>
      <p>Pages are drawn and changed by MuPDF (© Artifex Software, GNU AGPL v3). The bundled fonts are Liberation, Carlito, Caladea, CMU and TeX Gyre, under their own free licences.</p>
    </div>
  )
}
