// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// The ribbon's command state, after kTeX's commands.ts: triggering a
// command flips its checked state as a QAction (and its exclusive group)
// would, then runs it (app/actions.ts). A check that follows the
// document or the settings (liveChecked) wins over the click.
import { useCallback, useRef, useState } from 'react'
import { liveChecked, runAction } from '../app/actions.ts'
import { COMMANDS } from './ribbonModel.ts'

export interface CommandState {
  isChecked: (id: string) => boolean
  trigger: (id: string) => void
}

function initialChecks(): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  for (const c of Object.values(COMMANDS)) if (c.checkable) out[c.id] = !!c.checked
  return out
}

export function useCommandState(): CommandState {
  const [checks, setChecks] = useState(initialChecks)
  const ref = useRef(checks)
  ref.current = checks
  const trigger = useCallback((id: string) => {
    const cmd = COMMANDS[id]
    if (cmd?.checkable && !cmd.later) {
      const on = cmd.group ? true : !ref.current[id]
      const next = { ...ref.current }
      if (cmd.group && on) for (const c of Object.values(COMMANDS)) if (c.group === cmd.group) next[c.id] = false
      next[id] = on
      ref.current = next
      setChecks(next)
    }
    void runAction(id)
  }, [])
  const isChecked = useCallback((id: string) => liveChecked(id) ?? !!checks[id], [checks])
  return { isChecked, trigger }
}
