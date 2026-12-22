// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! Development only: the PDF engine over HTTP on this computer, so that
//! `npm run dev` in a browser works on real PDFs (see CLAUDE.md). It
//! listens on 127.0.0.1 and wants a header that another web site cannot
//! send. It is never part of the app.

use khervepdf_lib::{commands, engine, oldapp, versions};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};

fn answer(mut s: TcpStream) -> std::io::Result<()> {
    let mut r = BufReader::new(s.try_clone()?);
    let mut line = String::new();
    r.read_line(&mut line)?;
    let path = line.split_whitespace().nth(1).unwrap_or("").to_string();
    let (mut len, mut ours) = (0usize, false);
    loop {
        let mut h = String::new();
        if r.read_line(&mut h)? == 0 || h.trim().is_empty() {
            break;
        }
        let h = h.to_ascii_lowercase();
        if let Some(v) = h.strip_prefix("content-length:") {
            len = v.trim().parse().unwrap_or(0);
        }
        ours |= h.starts_with("x-kpdf:");
    }
    let mut body = vec![0; len];
    r.read_exact(&mut body)?;
    let arg: serde_json::Value = serde_json::from_slice(&body).unwrap_or_default();
    let text = |x: serde_json::Value| x.to_string().into_bytes();
    let got: Result<Vec<u8>, String> = if !ours {
        Err("not for you".into())
    } else {
        match path.rsplit('/').next().unwrap_or("") {
            "pdf" => serde_json::from_value(arg["op"].clone()).map_err(|e| e.to_string()).and_then(commands::pdf).map(text),
            "pdf_render" => commands::render_bytes(arg["doc"].as_u64().unwrap_or(0) as u32, arg["page"].as_u64().unwrap_or(0) as usize, arg["scale"].as_f64().unwrap_or(1.0) as f32),
            "launch_files" => Ok(text(serde_json::json!(commands::launch_files()))),
            "file_info" => Ok(text(serde_json::json!(commands::file_info(arg["path"].as_str().unwrap_or("").into())))),
            "old_recent" => Ok(text(serde_json::json!(oldapp::old_recent()))),
            other => Err(format!("no {other} here")),
        }
    };
    let (code, out) = match got {
        Ok(b) => ("200 OK", b),
        Err(e) => ("500 Error", e.into_bytes()),
    };
    write!(s, "HTTP/1.1 {code}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", out.len())?;
    s.write_all(&out)
}

fn main() {
    engine::start(concat!(env!("CARGO_MANIFEST_DIR"), "/resources/fonts").into());
    // Its own history, apart from the app's.
    versions::start(std::env::temp_dir().join("kpdf-bridge-versions"));
    let l = TcpListener::bind("127.0.0.1:5179").expect("port 5179 is taken");
    println!("bridge ready");
    for s in l.incoming().flatten() {
        std::thread::spawn(move || answer(s));
    }
}
