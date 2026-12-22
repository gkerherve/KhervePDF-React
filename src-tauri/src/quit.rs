// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! macOS: Cmd+Q, the Dock's Quit and logging out end the app at once,
//! past the window's "save the changes?". Here the app's delegate is given
//! `applicationShouldTerminate:`: with unsaved changes the window is asked
//! to close instead, which asks, and closing it ends the app.

use crate::engine;
use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{class, msg_send, sel};
use std::sync::OnceLock;
use tauri::{AppHandle, Manager};

static APP: OnceLock<AppHandle> = OnceLock::new();
const CANCEL: usize = 0;
const NOW: usize = 1;

extern "C-unwind" fn should_terminate(_: *mut AnyObject, _: Sel, _: *mut AnyObject) -> usize {
    let Some(w) = APP.get().and_then(|a| a.get_webview_window("main")) else { return NOW };
    if !engine::run(|g| Ok(g.any_dirty())).unwrap_or(false) {
        return NOW;
    }
    let _ = w.show();
    let _ = w.set_focus();
    if w.close().is_err() { NOW } else { CANCEL }
}

pub fn install(app: &AppHandle) {
    if APP.set(app.clone()).is_err() {
        return;
    }
    unsafe {
        let ns: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let delegate: *mut AnyObject = msg_send![ns, delegate];
        if delegate.is_null() {
            return;
        }
        let cls = (*delegate).class() as *const AnyClass as *mut AnyClass;
        let f: extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> usize = should_terminate;
        objc2::ffi::class_addMethod(cls, sel!(applicationShouldTerminate:), std::mem::transmute::<_, Imp>(f), c"Q@:@".as_ptr());
        // Set again: what a delegate answers to is looked up when it is set.
        let _: () = msg_send![ns, setDelegate: delegate];
    }
}
