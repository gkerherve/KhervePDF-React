// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

// No extra console window on Windows in release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // What an assistant starts: no window (src/mcp_server.rs).
    if std::env::args().skip(1).any(|a| a == "--mcp-server") {
        std::process::exit(khervepdf_lib::mcp_server::main());
    }
    #[cfg(target_os = "macos")]
    if std::env::args().nth(1).as_deref() == Some(khervepdf_lib::engine::ocr::READ_PAGE) {
        std::process::exit(khervepdf_lib::engine::ocr::read_page_main());
    }
    khervepdf_lib::run();
}
