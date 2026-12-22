// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.
// (From KherveTeX-React's windowdrag.rs.)
//
// The title bar moves the window (src/ui/TitleBar.tsx). Tauri's own
// start_dragging hands macOS [NSApp currentEvent], but by the time the
// press has gone through the webview and the IPC that is often no longer
// the mouse-down, so the drag started only now and then (on some spots of
// the bar, never on others). Here a mouse-down is made at the cursor and
// given to [NSWindow performWindowDragWithEvent:], while the left button
// is still held: the system then moves the window, smoothly, with its
// snapping and Spaces, as a real title bar does. Other systems use
// Tauri's start_dragging.

#[tauri::command]
pub fn start_window_drag(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let ns = window.ns_window().map_err(|e| e.to_string())? as usize;
        window
            .run_on_main_thread(move || unsafe { mac::drag(ns as *mut objc2::runtime::AnyObject) })
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        window.start_dragging().map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::encode::{Encode, Encoding};
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Point {
        x: f64,
        y: f64,
    }

    unsafe impl Encode for Point {
        const ENCODING: Encoding = Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]);
    }

    pub unsafe fn drag(window: *mut AnyObject) {
        if window.is_null() {
            return;
        }
        let Some(event_cls) = AnyClass::get(c"NSEvent") else { return };
        let Some(info_cls) = AnyClass::get(c"NSProcessInfo") else { return };
        // Only while the left button is down: a press already let go
        // must not start a drag that follows the bare pointer.
        let buttons: usize = msg_send![event_cls, pressedMouseButtons];
        if buttons & 1 == 0 {
            return;
        }
        let loc: Point = msg_send![window, mouseLocationOutsideOfEventStream];
        let number: isize = msg_send![window, windowNumber];
        let info: *mut AnyObject = msg_send![info_cls, processInfo];
        let now: f64 = msg_send![info, systemUptime];
        // NSEventTypeLeftMouseDown = 1
        let event: *mut AnyObject = msg_send![event_cls,
            mouseEventWithType: 1usize,
            location: loc,
            modifierFlags: 0usize,
            timestamp: now,
            windowNumber: number,
            context: std::ptr::null_mut::<AnyObject>(),
            eventNumber: 0isize,
            clickCount: 1isize,
            pressure: 1.0f32];
        if event.is_null() {
            return;
        }
        let _: () = msg_send![window, performWindowDragWithEvent: event];
    }
}
