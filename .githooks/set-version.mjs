// KhervePDF-React — GPL-3.0-or-later. See LICENSE.
// node .githooks/set-version.mjs N [DIR] — package.json and package-lock.json
// (in DIR, else the current folder) get "version": "N.0.0", their
// formatting kept (npm's two-space JSON).
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const n = Number(process.argv[2])
if (!Number.isInteger(n) || n < 1) {
  console.error(`set-version: not a commit number: ${process.argv[2]}`)
  process.exit(1)
}
const version = `${n}.0.0`
const dir = process.argv[3] ?? '.'
for (const name of ['package.json', 'package-lock.json']) {
  const file = join(dir, name)
  if (!existsSync(file)) continue
  const text = readFileSync(file, 'utf8')
  const data = JSON.parse(text)
  data.version = version
  if (data.packages?.['']) data.packages[''].version = version
  const out = JSON.stringify(data, null, 2) + (text.endsWith('\n') ? '\n' : '')
  if (out !== text) writeFileSync(file, out)
}
