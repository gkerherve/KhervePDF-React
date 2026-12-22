// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
//
// A drawing error shows what went wrong (as the Python app's excepthook
// logs and shows it) instead of leaving a blank window.
import { Component, type ReactNode } from 'react'

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div role='alert' style={{ padding: 24, font: '13px -apple-system, "Segoe UI", sans-serif', color: '#1f2328' }}>
        <h2 style={{ margin: '0 0 8px' }}>kPDF could not draw the window</h2>
        <pre style={{ whiteSpace: 'pre-wrap', background: '#f6f8fa', padding: 12, borderRadius: 6 }}>{`${error.name}: ${error.message}\n${error.stack ?? ''}`}</pre>
        <button type='button' onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    )
  }
}
