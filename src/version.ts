// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The version is the commit count (package.json "<N>.0.0"), shown "vN".
import pkg from '../package.json' with { type: 'json' }

export const APP_NAME = 'KhervePDF'
export const SHORT_NAME = 'kPDF'
export const VERSION_NUMBER = Number(pkg.version.split('.')[0])
export const VERSION = `v${VERSION_NUMBER}`
