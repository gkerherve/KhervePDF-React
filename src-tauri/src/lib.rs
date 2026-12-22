// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! kPDF's desktop shell: the window, plain file access and the commands
//! the window (src/platform/tauri.ts) sends the PDF engine.

pub mod commands;
pub mod engine;
mod mcp;
pub mod mcp_server;
pub mod oldapp;
#[cfg(target_os = "macos")]
mod quit;
pub mod versions;
mod windowdrag;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let fonts = app.path().resource_dir()?.join("resources").join("fonts");
            engine::start(fonts);
            #[cfg(target_os = "macos")]
            if let Ok(exe) = std::env::current_exe() {
                let _ = engine::ocr::APP.set(exe);
            }
            versions::start(app.path().app_data_dir()?.join("versions"));
            #[cfg(target_os = "macos")]
            quit::install(app.handle());
            // Windows: kPDF draws its own title bar (src/ui/TitleBar.tsx).
            #[cfg(windows)]
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_decorations(false);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::pdf,
            commands::pdf_render,
            commands::launch_files,
            commands::file_info,
            oldapp::old_recent,
            mcp::mcp_ready,
            mcp::mcp_respond,
            mcp::mcp_status,
            mcp::mcp_set,
            mcp::mcp_connect,
            commands::write_text,
            commands::print_window,
            windowdrag::start_window_drag,
        ])
        .build(tauri::generate_context!())
        .expect("error while starting kPDF");
    app.run(|_app, _event| {
        if let tauri::RunEvent::Exit = _event {
            mcp::stop();
        }
        // Finder hands files over as an event, at start and while running.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            use tauri::Emitter;
            let files: Vec<String> = urls.iter().filter_map(|u| u.to_file_path().ok()).filter_map(|p| p.to_str().map(String::from)).collect();
            commands::keep_files(&files);
            let _ = _app.emit("open-files", ());
        }
    });
}
