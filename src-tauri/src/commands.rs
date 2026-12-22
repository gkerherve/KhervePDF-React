// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! What the window can ask for. `pdf` takes one `Op`; every change is one
//! undo step and answers with the document's new state.

use crate::engine::annots::{NewAnnot, Patch, Style};
use crate::engine::edit::Restyle;
use crate::engine::ocr::SeenPage;
use crate::engine::crypto::{self, Identity};
use crate::engine::pages::Mark;
use crate::engine::sign::Signing;
use crate::engine::{Meta, OutlineItem, Res, SaveOptions, e, run};
use crate::versions;
use serde::{Deserialize, Serialize};
use serde_json::{Value, to_value};
use std::sync::Mutex;

type Rect = [f32; 4];

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Op {
    Open { path: String, #[serde(default)] password: String },
    Blank { w: f32, h: f32 },
    Close { doc: u32 },
    Info { doc: u32 },
    Undo { doc: u32 },
    Redo { doc: u32 },
    Save { doc: u32, path: String, #[serde(default)] options: SaveOptions, #[serde(default)] keep: bool },
    // Reading
    Text { doc: u32, page: usize },
    PlainText { doc: u32, page: usize },
    Links { doc: u32, page: usize },
    Search { doc: u32, page: usize, text: String },
    Annots { doc: u32, page: usize },
    Fields { doc: u32, page: usize },
    Pictures { doc: u32, page: usize },
    Meta { doc: u32 },
    TextBlockAt { doc: u32, page: usize, x: f32, y: f32 },
    // Annotations
    AddAnnot { doc: u32, page: usize, annot: NewAnnot, #[serde(default)] style: Style },
    PatchAnnot { doc: u32, page: usize, id: i32, patch: Patch },
    DeleteAnnot { doc: u32, page: usize, id: i32 },
    ApplyRedactions { doc: u32 },
    Flatten { doc: u32, annots: bool, widgets: bool },
    // The page's own content
    ReplaceBlock { doc: u32, page: usize, block: usize, text: String, #[serde(default)] style: Restyle },
    MoveBlock { doc: u32, page: usize, block: usize, dx: f32, dy: f32 },
    DeleteText { doc: u32, page: usize, rects: Vec<Rect> },
    InsertImage { doc: u32, page: usize, path: String, rect: Rect },
    MovePicture { doc: u32, page: usize, index: usize, rect: Rect },
    DeletePicture { doc: u32, page: usize, index: usize },
    SetField { doc: u32, page: usize, id: i32, value: String },
    SetMeta { doc: u32, meta: Meta },
    SetOutline { doc: u32, items: Vec<OutlineItem> },
    // Pages
    InsertBlank { doc: u32, before: usize },
    DeletePages { doc: u32, pages: Vec<usize> },
    RotatePages { doc: u32, pages: Vec<usize>, by: i32 },
    MovePage { doc: u32, from: usize, to: usize },
    DuplicatePage { doc: u32, page: usize },
    InsertFile { doc: u32, path: String, before: usize },
    Crop { doc: u32, pages: Vec<usize>, rect: Rect },
    Uncrop { doc: u32, pages: Vec<usize> },
    MarkPages { doc: u32, mark: Mark },
    // Out to other files
    Extract { doc: u32, pages: Vec<usize>, path: String },
    Split { doc: u32, every: usize, dir: String, stem: String },
    ExportPng { doc: u32, pages: Vec<usize>, dpi: f32, dir: String, stem: String },
    ExportText { doc: u32, path: String },
    ImageSize { path: String },
    /// A page as a PNG in base64, for an assistant.
    PagePng { doc: u32, page: usize, scale: f32 },
    /// Two documents, word by word.
    Compare { doc: u32, other: u32 },
    /// Reads a scanned page; AddSeen puts what was read on the pages.
    Recognize { doc: u32, page: usize },
    AddSeen { doc: u32, pages: Vec<SeenPage> },
    /// History: the versions kept of a file. One is opened as a document of
    /// its own; RestoreVersion puts its pages in `doc`, as one undo step.
    Versions { path: String },
    OpenVersion { doc: u32, path: String, version: String, #[serde(default)] password: String },
    RestoreVersion { doc: u32, from: u32 },
    ForgetVersions { path: String },
    /// Signs with a certificate into a new file; the document stays as it is.
    Sign { doc: u32, path: String, signing: Signing },
    /// The signatures it has, and whether they hold.
    Signatures { doc: u32 },
    /// Whose certificate it is, if the password opens it and it can sign.
    CheckCertificate { path: String, password: String },
    MakeCertificate { path: String, name: String, #[serde(default)] organisation: String, password: String },
}

fn v<T: Serialize>(x: T) -> Res<Value> {
    to_value(x).map_err(e)
}

fn identity(path: &str, password: &str) -> Res<Identity> {
    let bytes = std::fs::read(path).map_err(|x| format!("Could not open the certificate: {x}"))?;
    let who = Identity::open(&bytes, password)?;
    who.refuse().map_or(Ok(who), Err)
}

#[tauri::command(async)]
pub fn pdf(op: Op) -> Res<Value> {
    // The slow part of these is not for the engine's thread: the pages
    // must still be drawn meanwhile.
    match op {
        Op::Compare { doc, other } => {
            let a = run(move |g| g.doc(doc)?.words())?;
            let b = run(move |g| g.doc(other)?.words())?;
            v(crate::engine::compare::compare(&a, &b))
        }
        Op::Recognize { doc, page } => {
            let png = run(move |g| g.doc(doc)?.scan(page))?;
            v(crate::engine::ocr::read(&png)?)
        }
        // The file as it was, then as it is: the first save keeps the original.
        Op::Save { path, keep: true, doc, options } => {
            versions::keep(&path);
            let to = path.clone();
            let info = run(move |g| handle(g, Op::Save { doc, path: to, options, keep: false }))?;
            versions::keep(&path);
            Ok(info)
        }
        Op::Versions { path } => v(versions::list(&path)),
        Op::OpenVersion { doc, path, version, password } => {
            let bytes = versions::read(&path, &version)?;
            v(run(move |g| g.open_copy(&bytes, &password, Some(doc)))?)
        }
        Op::ForgetVersions { path } => v(versions::forget(&path)?),
        Op::CheckCertificate { path, password } => v(identity(&path, &password)?.name()),
        Op::Sign { doc, path, signing } => {
            let who = identity(&signing.certificate, &signing.password)?;
            v(run(move |g| {
                let fonts = g.fonts.clone();
                let d = g.doc(doc)?;
                if d.path.as_deref() == Some(path.as_str()) {
                    return Err("Choose another name: this would replace the open document.".into());
                }
                let out = d.sign(&signing, &who, &fonts)?;
                crate::engine::write_atomic(std::path::Path::new(&path), &out)
            })?)
        }
        // Making the key takes a moment.
        Op::MakeCertificate { path, name, organisation, password } => v(crate::engine::write_private(std::path::Path::new(&path), &crypto::make(&name, &organisation, &password)?)?),
        op => run(move |g| handle(g, op)),
    }
}

pub fn handle(g: &mut crate::engine::Engine, op: Op) -> Res<Value> {
    let fonts = g.fonts.clone();
    // One undo step, then the document's new state.
    macro_rules! change {
        ($doc:expr, $label:expr, |$d:ident| $body:expr) => {{
            g.doc($doc)?.change($label, |$d| $body)?;
            v(g.info($doc)?)
        }};
    }
    match op {
        Op::Open { path, password } => v(g.open(&path, &password)?),
        Op::Blank { w, h } => v(g.blank(w, h)?),
        Op::Close { doc } => {
            g.close(doc);
            Ok(Value::Null)
        }
        Op::Info { doc } => v(g.info(doc)?),
        Op::Undo { doc } => v(g.undo(doc, true)?),
        Op::Redo { doc } => v(g.undo(doc, false)?),
        Op::Save { doc, path, options, .. } => {
            g.doc(doc)?.save(&path, &options)?;
            v(g.info(doc)?)
        }
        Op::Text { doc, page } => v(g.doc(doc)?.text(page)?),
        Op::PlainText { doc, page } => v(g.doc(doc)?.plain_text(page)?),
        Op::Links { doc, page } => v(g.doc(doc)?.links(page)?),
        Op::Search { doc, page, text } => v(g.doc(doc)?.search(page, &text)?),
        Op::Annots { doc, page } => v(g.doc(doc)?.annots(page)?),
        Op::Fields { doc, page } => v(g.doc(doc)?.fields(page)?),
        Op::Pictures { doc, page } => v(g.doc(doc)?.pictures(page)?),
        Op::Meta { doc } => v(g.doc(doc)?.meta()?),
        Op::TextBlockAt { doc, page, x, y } => v(g.doc(doc)?.text_block_at(page, x, y)?),
        Op::AddAnnot { doc, page, annot, style } => change!(doc, "Annotate", |d| d.add_annot(page, &annot, &style)),
        Op::PatchAnnot { doc, page, id, patch } => change!(doc, "Change annotation", |d| d.patch_annot(page, id, &patch)),
        Op::DeleteAnnot { doc, page, id } => change!(doc, "Delete annotation", |d| d.delete_annot(page, id)),
        Op::ApplyRedactions { doc } => change!(doc, "Apply redactions", |d| {
            if d.apply_redactions()? == 0 { Err("Nothing is marked for redaction yet.".into()) } else { Ok(()) }
        }),
        Op::Flatten { doc, annots, widgets } => change!(doc, "Flatten", |d| d.flatten(annots, widgets)),
        Op::ReplaceBlock { doc, page, block, text, style } => change!(doc, "Edit text", |d| d.replace_block(page, block, &text, &style, &fonts)),
        Op::MoveBlock { doc, page, block, dx, dy } => change!(doc, "Move text", |d| d.move_block(page, block, dx, dy, &fonts)),
        Op::DeleteText { doc, page, rects } => change!(doc, "Delete text", |d| d.delete_text(page, &rects)),
        Op::InsertImage { doc, page, path, rect } => {
            let bytes = std::fs::read(&path).map_err(|x| format!("Could not open {path}: {x}"))?;
            change!(doc, "Insert picture", |d| d.insert_image(page, &bytes, rect))
        }
        Op::MovePicture { doc, page, index, rect } => change!(doc, "Move picture", |d| d.move_picture(page, index, rect)),
        Op::DeletePicture { doc, page, index } => change!(doc, "Delete picture", |d| d.delete_picture(page, index)),
        Op::SetField { doc, page, id, value } => change!(doc, "Fill in form", |d| d.set_field(page, id, &value)),
        Op::SetMeta { doc, meta } => change!(doc, "Properties", |d| d.set_meta(&meta)),
        Op::SetOutline { doc, items } => change!(doc, "Edit bookmarks", |d| d.set_outline(&items)),
        Op::InsertBlank { doc, before } => change!(doc, "Insert page", |d| d.insert_blank(before)),
        Op::DeletePages { doc, pages } => change!(doc, "Delete pages", |d| d.delete_pages(pages)),
        Op::RotatePages { doc, pages, by } => change!(doc, "Rotate pages", |d| d.rotate_pages(&pages, by)),
        Op::MovePage { doc, from, to } => change!(doc, "Move page", |d| d.move_page(from, to)),
        Op::DuplicatePage { doc, page } => change!(doc, "Duplicate page", |d| d.duplicate_page(page)),
        Op::InsertFile { doc, path, before } => change!(doc, "Insert file", |d| d.insert_file(&path, before)),
        Op::Crop { doc, pages, rect } => change!(doc, "Crop", |d| d.crop(&pages, rect)),
        Op::Uncrop { doc, pages } => change!(doc, "Remove crop", |d| d.uncrop(&pages)),
        Op::MarkPages { doc, mark } => change!(doc, "Mark pages", |d| d.mark_pages(&mark, &fonts)),
        Op::Extract { doc, pages, path } => {
            let d = g.doc(doc)?;
            if d.path.as_deref() == Some(path.as_str()) {
                return Err("Choose another name: this would replace the open document.".into());
            }
            v(d.extract(pages, &path)?)
        }
        Op::Split { doc, every, dir, stem } => v(g.doc(doc)?.split(every, &dir, &stem)?),
        Op::ExportPng { doc, pages, dpi, dir, stem } => v(g.doc(doc)?.export_png(&pages, dpi, &dir, &stem)?),
        Op::ExportText { doc, path } => {
            let d = g.doc(doc)?;
            let mut out = String::new();
            for n in 0..d.count()? {
                out.push_str(&d.plain_text(n)?);
                out.push('\n');
            }
            v(crate::engine::write_atomic(std::path::Path::new(&path), out.as_bytes())?)
        }
        Op::AddSeen { doc, pages } => change!(doc, "Recognise text", |d| d.add_seen(&pages, &fonts)),
        Op::Signatures { doc } => v(g.doc(doc)?.signatures()?),
        Op::RestoreVersion { doc, from } => v(g.restore(doc, from)?),
        Op::Compare { .. } | Op::Recognize { .. } | Op::Versions { .. } | Op::OpenVersion { .. } | Op::ForgetVersions { .. } | Op::Sign { .. } | Op::CheckCertificate { .. } | Op::MakeCertificate { .. } => Err("Ask `pdf` for this.".into()),
        Op::PagePng { doc, page, scale } => {
            use base64::Engine;
            v(base64::engine::general_purpose::STANDARD.encode(g.doc(doc)?.png(page, scale)?))
        }
        Op::ImageSize { path } => {
            let bytes = std::fs::read(&path).map_err(|x| format!("Could not open {path}: {x}"))?;
            let i = mupdf::Image::from_bytes(&bytes).map_err(|_| "kPDF cannot read that picture.")?;
            v([i.width(), i.height()])
        }
    }
}

/// A page's pixels: width and height (little-endian u32), then RGBA.
#[tauri::command(async)]
pub fn pdf_render(doc: u32, page: usize, scale: f32) -> Result<tauri::ipc::Response, String> {
    render_bytes(doc, page, scale).map(tauri::ipc::Response::new)
}

/// Width, height, then the pixels as RGBA.
pub fn render_bytes(doc: u32, page: usize, scale: f32) -> Res<Vec<u8>> {
    let (w, h, px) = run(move |g| g.doc(doc)?.render(page, scale))?;
    let mut out = Vec::with_capacity(px.len() + 8);
    out.extend_from_slice(&w.to_le_bytes());
    out.extend_from_slice(&h.to_le_bytes());
    out.extend_from_slice(&px);
    Ok(out)
}

static FILES: Mutex<Vec<String>> = Mutex::new(Vec::new());

pub fn keep_files(files: &[String]) {
    if let Ok(mut f) = FILES.lock() {
        f.extend_from_slice(files);
    }
}

/// The files kPDF was asked to open since the last call.
#[tauri::command]
pub fn launch_files() -> Vec<String> {
    static ARGS: std::sync::Once = std::sync::Once::new();
    ARGS.call_once(|| {
        let args: Vec<String> = std::env::args().skip(1).filter(|a| !a.starts_with('-') && std::path::Path::new(a).is_file()).collect();
        keep_files(&args);
    });
    FILES.lock().map(|mut f| std::mem::take(&mut *f)).unwrap_or_default()
}

#[derive(Serialize)]
pub struct FileInfo {
    exists: bool,
    modified: Option<u64>,
}

#[tauri::command(async)]
pub fn file_info(path: String) -> FileInfo {
    let m = std::fs::metadata(path).ok();
    let modified = m.as_ref().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64);
    FileInfo { exists: m.is_some(), modified }
}

#[tauri::command(async)]
pub fn write_text(path: String, text: String) -> Res<()> {
    crate::engine::write_atomic(std::path::Path::new(&path), text.as_bytes())
}

#[tauri::command]
pub fn print_window(window: tauri::WebviewWindow) -> Res<()> {
    window.print().map_err(e)
}
