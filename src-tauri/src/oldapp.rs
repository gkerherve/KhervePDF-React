// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! What kPDF takes over from the Python KhervePDF: the recent files. Its
//! settings (Qt's QSettings) are only read, never written, and nothing
//! else in them is looked at.

/// The recent files as KhervePDF kept them, newest first, those still there.
#[tauri::command(async)]
pub fn old_recent() -> Vec<String> {
    read().into_iter().filter(|p| std::path::Path::new(p).is_file()).collect()
}

/// Qt keeps a list of one as plain text.
#[cfg(target_os = "macos")]
pub fn from_plist(v: &plist::Value) -> Vec<String> {
    match v.as_dictionary().and_then(|d| d.get("recent_files")) {
        Some(plist::Value::Array(a)) => a.iter().filter_map(|p| p.as_string().map(String::from)).collect(),
        Some(plist::Value::String(s)) => vec![s.clone()],
        _ => vec![],
    }
}

#[cfg(target_os = "macos")]
fn read() -> Vec<String> {
    let Some(home) = std::env::var_os("HOME") else { return vec![] };
    let file = std::path::Path::new(&home).join("Library/Preferences/com.kherve.KhervePDF.plist");
    plist::Value::from_file(file).map(|v| from_plist(&v)).unwrap_or_default()
}

#[cfg(windows)]
fn read() -> Vec<String> {
    let Ok(key) = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey("Software\\kherve\\KhervePDF") else { return vec![] };
    key.get_value::<Vec<String>, _>("recent_files").or_else(|_| key.get_value::<String, _>("recent_files").map(|s| vec![s])).unwrap_or_default()
}

#[cfg(not(any(target_os = "macos", windows)))]
fn read() -> Vec<String> {
    vec![]
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    #[test]
    fn reads_a_list_one_file_and_nothing() {
        let of = |x: &str| {
            let xml = format!("<?xml version=\"1.0\"?><plist version=\"1.0\"><dict><key>other</key><string>x</string>{x}</dict></plist>");
            from_plist(&plist::Value::from_reader_xml(xml.as_bytes()).unwrap())
        };
        assert_eq!(of("<key>recent_files</key><array><string>/a.pdf</string><string>/b.pdf</string></array>"), ["/a.pdf", "/b.pdf"]);
        assert_eq!(of("<key>recent_files</key><string>/a.pdf</string>"), ["/a.pdf"]);
        assert!(of("").is_empty());
    }
}
