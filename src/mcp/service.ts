// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// Answers the tool calls that src-tauri/src/mcp.rs passes on.
import { invoke } from '../platform/tauri.ts'
import { runTool } from './tools.ts'

export async function serveAssistants(): Promise<void> {
  const { listen } = await import('@tauri-apps/api/event')
  await listen<{ id: number, tool: string, args: Record<string, unknown> | null }>('mcp-request', async ({ payload: { id, tool, args } }) => {
    const reply = await runTool(tool, args).then(result => ({ result }), e => ({ error: e instanceof Error ? e.message : String(e) }))
    await invoke('mcp_respond', { id, reply })
  })
  await invoke('mcp_ready')
}
