// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! Text recognition for scanned pages (ocr.py in the Python app). A Mac
//! reads them itself (the Vision framework); elsewhere the free Tesseract
//! does, if it is installed (and on a Mac whose reader is stuck). The words go back on the page unseen, over
//! the printed ones, so the page looks the same and can be searched.

use super::edit::TextRun;
use super::fonts::covered;
use super::{Doc, Res, e};
use mupdf::{Colorspace, ImageFormat, Matrix};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// A word and its box: shares (0 to 1) of the page, from its top-left.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Seen {
    pub text: String,
    pub rect: [f32; 4],
}

#[derive(Deserialize, Clone, Debug)]
pub struct SeenPage {
    pub page: usize,
    pub words: Vec<Seen>,
}

impl Doc {
    /// The page as a picture to read: 300 dpi, less for a poster.
    pub fn scan(&self, n: usize) -> Res<Vec<u8>> {
        let page = self.page(n)?;
        let b = page.bounds().map_err(e)?;
        self.png(n, (300.0 / 72.0_f32).min(6000.0 / b.width().max(b.height()).max(1.0)))
    }

    pub fn png(&self, n: usize, s: f32) -> Res<Vec<u8>> {
        let page = self.page(n)?;
        let px = page.to_pixmap(&Matrix::new_scale(s, s), &Colorspace::device_rgb(), false, true).map_err(e)?;
        let mut out = Vec::new();
        px.write_to(&mut out, ImageFormat::PNG).map_err(e)?;
        Ok(out)
    }

    pub fn add_seen(&mut self, pages: &[SeenPage], fonts: &Path) -> Res<()> {
        for p in pages.iter().filter(|p| !p.words.is_empty()) {
            let mut page = self.page(p.page)?;
            let b = page.bounds().map_err(e)?;
            let mut runs = Vec::new();
            // A page in, say, Chinese takes the big font it needs; a few
            // misread signs on another page are not worth its 20 MB.
            let all: String = p.words.iter().map(|w| plain(&w.text)).collect();
            let (own, count) = covered(fonts, "Sans", &all)?;
            let foreign = own * 10 < count * 9;
            for w in &p.words {
                let mut text = plain(&w.text);
                if !foreign {
                    text.retain(|c| covered(fonts, "Sans", c.encode_utf8(&mut [0; 4])).is_ok_and(|n| n.0 == n.1));
                }
                let [x0, y0, x1, y1] = w.rect;
                let (x0, x1, y0, y1) = (x0 * b.width(), x1 * b.width(), y0 * b.height(), y1 * b.height());
                if text.is_empty() || x1 <= x0 || y1 <= y0 {
                    continue;
                }
                let h = y1 - y0;
                let mut run = TextRun { text, x: x0, y: y1 - h * 0.2, size: (h * 0.9).max(2.0), hidden: true, ..Default::default() };
                // A sign no font here has is left out, not the whole page.
                let Ok(wide) = run.width(fonts) else { continue };
                if wide > 0.0 {
                    run.stretch = (x1 - x0) / wide;
                }
                // The readers' boxes touch: the space has to be there.
                run.text.push(' ');
                runs.push(run);
            }
            self.draw_text(&mut page, &runs, fonts)?;
        }
        Ok(())
    }
}

/// Full-width signs, which the readers mix in, as plain ones.
fn plain(t: &str) -> String {
    t.trim().chars().map(|c| if ('\u{ff01}'..='\u{ff5e}').contains(&c) { char::from_u32(c as u32 - 0xfee0).unwrap_or(c) } else { c }).collect()
}

/// The words in a PNG picture.
#[cfg(target_os = "macos")]
pub fn read(png: &[u8]) -> Res<Vec<Seen>> {
    use std::sync::atomic::{AtomicBool, Ordering};
    // The Mac's careful reader can hang for every app until a restart. It
    // gets one chance and a time limit; then Tesseract reads, or the Mac's
    // quick reader, which does not share the trouble.
    static STUCK: AtomicBool = AtomicBool::new(false);
    if !STUCK.load(Ordering::Relaxed) {
        if let Ok(words) = apart(png, false) {
            return Ok(words);
        }
        STUCK.store(true, Ordering::Relaxed);
    }
    tesseract(png).or_else(|_| apart(png, true))
}

/// The Mac's reader in a process of its own (`kPDF --read-page`), ended
/// when it takes too long: whatever happens in it, the documents are safe.
/// Outside the app (tests) it runs here.
#[cfg(target_os = "macos")]
fn apart(png: &[u8], quick: bool) -> Res<Vec<Seen>> {
    use std::process::{Command, Stdio};
    let Some(app) = APP.get() else { return vision::read(png, quick) };
    let mut c = Command::new(app);
    c.arg(READ_PAGE).args(quick.then_some("quick")).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    let mut child = c.spawn().map_err(e)?;
    let (mut to, mut from) = (child.stdin.take().ok_or("no stdin")?, child.stdout.take().ok_or("no stdout")?);
    let png = png.to_vec();
    std::thread::spawn(move || std::io::Write::write_all(&mut to, &png));
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut out = String::new();
        let _ = std::io::Read::read_to_string(&mut from, &mut out);
        let _ = tx.send(out);
    });
    let out = rx.recv_timeout(std::time::Duration::from_secs(15));
    let _ = child.kill();
    // One stuck in the system may never end: it is not waited for here.
    std::thread::spawn(move || child.wait());
    serde_json::from_str(&out.map_err(|_| "The Mac's text reader does not answer.")?).map_err(|_| "The Mac's text reader could not read this page.".into())
}

pub const READ_PAGE: &str = "--read-page";
/// The program that knows `--read-page`; set by the app.
pub static APP: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();

/// `kPDF --read-page [quick]`: a PNG on stdin, its words as JSON on stdout.
#[cfg(target_os = "macos")]
pub fn read_page_main() -> i32 {
    let mut png = Vec::new();
    let got = std::io::Read::read_to_end(&mut std::io::stdin(), &mut png).map_err(e);
    match got.and_then(|_| vision::read(&png, std::env::args().any(|a| a == "quick"))).and_then(|w| serde_json::to_string(&w).map_err(e)) {
        Ok(t) => {
            println!("{t}");
            0
        }
        Err(_) => 1,
    }
}
#[cfg(not(target_os = "macos"))]
pub fn read(png: &[u8]) -> Res<Vec<Seen>> {
    tesseract(png)
}

pub fn tesseract(png: &[u8]) -> Res<Vec<Seen>> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    const PLACES: &[&str] = &["tesseract", "C:\\Program Files\\Tesseract-OCR\\tesseract.exe", "/opt/homebrew/bin/tesseract", "/usr/local/bin/tesseract"];
    let mut child = PLACES
        .iter()
        .find_map(|p| {
            let mut c = Command::new(p);
            c.args(["stdin", "stdout", "tsv"]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                c.creation_flags(0x0800_0000); // no console window
            }
            c.spawn().ok()
        })
        .ok_or("Recognising text needs the free Tesseract program, which is not on this computer.")?;
    let mut to = child.stdin.take().ok_or("Tesseract did not start")?;
    let png = png.to_vec();
    let feed = std::thread::spawn(move || to.write_all(&png));
    let out = child.wait_with_output().map_err(e)?;
    let _ = feed.join();
    if !out.status.success() {
        return Err("Tesseract could not read this page.".into());
    }
    Ok(from_tsv(&String::from_utf8_lossy(&out.stdout)))
}

/// Tesseract's table: level … left top width height confidence text.
fn from_tsv(t: &str) -> Vec<Seen> {
    let (mut w, mut h) = (1.0f32, 1.0f32);
    let mut out = Vec::new();
    for row in t.lines() {
        let c: Vec<&str> = row.split('\t').collect();
        if c.len() < 11 {
            continue;
        }
        let n = |i: usize| c[i].parse::<f32>().unwrap_or(0.0);
        match c[0] {
            "1" => (w, h) = (n(8).max(1.0), n(9).max(1.0)),
            "5" if c.len() > 11 && !c[11].trim().is_empty() && n(10) > 20.0 => {
                out.push(Seen { text: c[11].trim().into(), rect: [n(6) / w, n(7) / h, (n(6) + n(8)) / w, (n(7) + n(9)) / h] });
            }
            _ => {}
        }
    }
    out
}

#[cfg(target_os = "macos")]
pub mod vision {
    use super::{Res, Seen};
    use objc2::rc::{Allocated, Retained, autoreleasepool};
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send, sel};
    use objc2_foundation::{NSArray, NSData, NSDictionary, NSError, NSRange, NSRect, NSString};

    #[link(name = "Vision", kind = "framework")]
    unsafe extern "C" {}

    pub fn read(png: &[u8], quick: bool) -> Res<Vec<Seen>> {
        autoreleasepool(|_| unsafe {
            let data = NSData::with_bytes(png);
            let options: Retained<NSDictionary<NSString, AnyObject>> = NSDictionary::new();
            let a: Allocated<AnyObject> = msg_send![class!(VNImageRequestHandler), alloc];
            let handler: Retained<AnyObject> = msg_send![a, initWithData: &*data, options: &*options];
            let ask: Retained<AnyObject> = msg_send![class!(VNRecognizeTextRequest), new];
            let _: () = msg_send![&*ask, setRecognitionLevel: quick as isize]; // 0 accurate, 1 fast
            let _: () = msg_send![&*ask, setUsesLanguageCorrection: true];
            let auto: bool = msg_send![&*ask, respondsToSelector: sel!(setAutomaticallyDetectsLanguage:)];
            if auto && !quick {
                let _: () = msg_send![&*ask, setAutomaticallyDetectsLanguage: true];
            }
            let all = NSArray::from_retained_slice(&[ask.clone()]);
            let done: Result<(), Retained<NSError>> = msg_send![&*handler, performRequests: &*all, error: _];
            done.map_err(|x| format!("This page could not be read: {}", x.localizedDescription()))?;
            let lines: Option<Retained<NSArray<AnyObject>>> = msg_send![&*ask, results];
            let mut out = Vec::new();
            for line in lines.iter().flat_map(|l| l.iter()) {
                let best: Retained<NSArray<AnyObject>> = msg_send![&*line, topCandidates: 1usize];
                let Some(best) = best.iter().next() else { continue };
                let text: Retained<NSString> = msg_send![&*best, string];
                let text = text.to_string();
                let mut at = 0;
                for part in text.split_inclusive(char::is_whitespace) {
                    let len = part.encode_utf16().count();
                    let word = part.trim_end();
                    if !word.is_empty() {
                        let range = NSRange::new(at, word.encode_utf16().count());
                        let none = std::ptr::null_mut::<*mut NSError>();
                        let place: Option<Retained<AnyObject>> = msg_send![&*best, boundingBoxForRange: range, error: none];
                        if let Some(place) = place {
                            // From the bottom-left corner.
                            let r: NSRect = msg_send![&*place, boundingBox];
                            let (x, y, w, h) = (r.origin.x as f32, r.origin.y as f32, r.size.width as f32, r.size.height as f32);
                            out.push(Seen { text: word.into(), rect: [x, 1.0 - y - h, x + w, 1.0 - y] });
                        }
                    }
                    at += len;
                }
            }
            Ok(out)
        })
    }
}
