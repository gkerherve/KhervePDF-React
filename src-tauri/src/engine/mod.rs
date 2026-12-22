// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! The PDF engine: every open document lives here, on one thread of its
//! own (MuPDF's documents may not cross threads). `run` sends it a job and
//! waits for the answer. Coordinates are page points from the top-left
//! corner of the page as it is shown (rotation and crop applied).

pub mod annots;
pub mod compare;
mod copy;
pub mod crypto;
pub mod edit;
pub mod fonts;
pub mod forms;
pub mod ocr;
pub mod pages;
pub mod sign;
pub mod text;

use mupdf::pdf::{Encryption, PdfDocument, PdfPage, PdfWriteOptions};
use mupdf::{Colorspace, Document, Matrix, MetadataName, Outline};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, OnceLock};

pub type Res<T> = Result<T, String>;

pub fn e<E: std::fmt::Display>(err: E) -> String {
    err.to_string()
}

/// The undo history keeps at most this many bytes of old copies.
const UNDO_BYTES: usize = 600 * 1024 * 1024;
const UNDO_STEPS: usize = 100;

struct Snap {
    label: String,
    bytes: Arc<Vec<u8>>,
}

pub struct Doc {
    pub pdf: PdfDocument,
    pub path: Option<String>,
    password: String,
    undo: Vec<Snap>,
    redo: Vec<Snap>,
    /// Counts the changes; `saved` is the count at the last save.
    pub rev: u64,
    saved: u64,
    /// The file as it is, for a signed one, and the `rev` it belongs to:
    /// its signatures hold only for these very bytes.
    signed: Option<(u64, Arc<Vec<u8>>)>,
    /// Every one of them held when it was opened.
    all_hold: bool,
}

#[derive(Default)]
pub struct Engine {
    docs: HashMap<u32, Doc>,
    next: u32,
    pub fonts: PathBuf,
}

#[derive(Serialize, Clone, Debug)]
pub struct PageSize {
    pub w: f32,
    pub h: f32,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct OutlineItem {
    pub title: String,
    #[serde(default)]
    pub page: Option<u32>,
    #[serde(default)]
    pub uri: Option<String>,
    #[serde(default)]
    pub children: Vec<OutlineItem>,
}

#[derive(Serialize, Clone, Debug)]
pub struct DocInfo {
    pub id: u32,
    pub path: Option<String>,
    pub pages: Vec<PageSize>,
    pub outline: Vec<OutlineItem>,
    pub has_form: bool,
    pub encrypted: bool,
    /// Saving a change now breaks a signature that holds.
    pub signed: bool,
    /// All its signatures were checked and hold.
    pub all_hold: bool,
    /// How many signatures it has.
    pub signatures: usize,
    pub dirty: bool,
    pub undo: Option<String>,
    pub redo: Option<String>,
    pub rev: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Meta {
    pub title: String,
    pub author: String,
    pub subject: String,
    pub keywords: String,
    #[serde(default)]
    pub creator: String,
    #[serde(default)]
    pub producer: String,
    #[serde(default)]
    pub format: String,
    #[serde(default)]
    pub encryption: String,
    #[serde(default)]
    pub created: String,
    #[serde(default)]
    pub modified: String,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct SaveOptions {
    /// Drop unused objects and recompress everything.
    pub compress: bool,
    /// Some("") takes the password off, Some(p) sets it, None keeps it.
    pub password: Option<String>,
    /// Save a changed document although its signatures then no longer hold.
    pub break_signatures: bool,
}

fn read_options() -> PdfWriteOptions {
    let mut o = PdfWriteOptions::default();
    o.set_encryption(Encryption::Keep);
    o
}

fn open_bytes(bytes: &[u8], password: &str) -> Res<PdfDocument> {
    let mut pdf = PdfDocument::from_bytes(bytes).map_err(e)?;
    if pdf.needs_password().map_err(e)? && !pdf.authenticate(password).map_err(e)? {
        // The window looks for this word and asks for the password.
        return Err("PASSWORD".into());
    }
    Ok(pdf)
}

fn outline_out(items: &[Outline]) -> Vec<OutlineItem> {
    items
        .iter()
        .map(|o| OutlineItem {
            title: o.title.clone(),
            page: o.dest.as_ref().map(|d| d.loc.page_number),
            uri: if o.dest.is_none() { o.uri.clone() } else { None },
            children: outline_out(&o.down),
        })
        .collect()
}

impl Doc {
    fn new(pdf: PdfDocument, path: Option<String>, password: String) -> Self {
        Doc { pdf, path, password, undo: vec![], redo: vec![], rev: 0, saved: 0, signed: None, all_hold: false }
    }

    /// Keeps the file's bytes when it has signatures that hold.
    fn keep_signed(&mut self, file: &[u8]) {
        let all = sign::judge_all(&self.pdf, file);
        let holds = all.iter().any(|s| s.state != "changed");
        self.all_hold = all.iter().all(|s| matches!(s.state, "good" | "added"));
        self.signed = holds.then(|| (self.rev, Arc::new(file.to_vec())));
    }

    /// The signed file, while nothing was changed in it.
    pub fn as_signed(&self) -> Option<Arc<Vec<u8>>> {
        self.signed.as_ref().filter(|s| s.0 == self.rev).map(|s| s.1.clone())
    }

    pub fn count(&self) -> Res<usize> {
        Ok(self.pdf.page_count().map_err(e)?.max(0) as usize)
    }

    pub fn page(&self, n: usize) -> Res<PdfPage> {
        if n >= self.count()? {
            return Err(format!("There is no page {}", n + 1));
        }
        self.pdf.load_pdf_page(n as i32).map_err(e)
    }

    fn bytes(&self) -> Res<Arc<Vec<u8>>> {
        let mut out = Vec::new();
        self.pdf.write_to_with_options(&mut out, read_options()).map_err(e)?;
        Ok(Arc::new(out))
    }

    /// Whether it takes a password to open it. MuPDF must not be asked with
    /// `needs_password` once the document is open: it tries the empty
    /// password and loses the key, and every page after that reads as noise.
    fn locked(&self) -> bool {
        !self.password.is_empty() && self.pdf.metadata(MetadataName::Encryption).is_ok_and(|m| !m.is_empty() && m != "None")
    }

    pub fn dirty(&self) -> bool {
        self.rev != self.saved
    }

    /// Runs a change as one undo step; a change that fails is rolled back.
    pub fn change<T>(&mut self, label: &str, f: impl FnOnce(&mut Doc) -> Res<T>) -> Res<T> {
        let before = self.bytes()?;
        match f(self) {
            Ok(v) => {
                self.undo.push(Snap { label: label.into(), bytes: before });
                self.redo.clear();
                self.rev += 1;
                let mut total = 0;
                let mut keep = 0;
                for s in self.undo.iter().rev() {
                    total += s.bytes.len();
                    if keep > 0 && (total > UNDO_BYTES || keep >= UNDO_STEPS) {
                        break;
                    }
                    keep += 1;
                }
                let drop = self.undo.len() - keep;
                self.undo.drain(..drop);
                Ok(v)
            }
            Err(err) => {
                self.pdf = open_bytes(&before, &self.password)?;
                Err(err)
            }
        }
    }

    fn step(&mut self, back: bool) -> Res<()> {
        let from = if back { &mut self.undo } else { &mut self.redo };
        let Some(snap) = from.pop() else { return Ok(()) };
        let now = Snap { label: snap.label.clone(), bytes: self.bytes()? };
        self.pdf = open_bytes(&snap.bytes, &self.password)?;
        if back {
            self.redo.push(now);
        } else {
            self.undo.push(now);
        }
        // Never equal to `saved` again by accident: undoing past a save is a change.
        self.rev += 1;
        Ok(())
    }

    fn info(&self, id: u32) -> Res<DocInfo> {
        let mut pages = Vec::new();
        for n in 0..self.count()? {
            // One broken page must not keep the others from opening.
            let b = self.pdf.load_page(n as i32).and_then(|p| p.bounds());
            pages.push(match b {
                Ok(b) => PageSize { w: b.width().max(1.0), h: b.height().max(1.0) },
                Err(_) => PageSize { w: 595.0, h: 842.0 },
            });
        }
        Ok(DocInfo {
            id,
            path: self.path.clone(),
            pages,
            outline: self.pdf.outlines().map(|o| outline_out(&o)).unwrap_or_default(),
            has_form: self.pdf.has_acro_form().unwrap_or(false),
            encrypted: self.locked(),
            signed: self.signed.is_some(),
            all_hold: self.as_signed().is_some() && self.all_hold,
            signatures: sign::count(&self.pdf),
            dirty: self.dirty(),
            undo: self.undo.last().map(|s| s.label.clone()),
            redo: self.redo.last().map(|s| s.label.clone()),
            rev: self.rev,
        })
    }

    pub fn meta(&self) -> Res<Meta> {
        let g = |n| self.pdf.metadata(n).unwrap_or_default();
        Ok(Meta {
            title: g(MetadataName::Title),
            author: g(MetadataName::Author),
            subject: g(MetadataName::Subject),
            keywords: g(MetadataName::Keywords),
            creator: g(MetadataName::Creator),
            producer: g(MetadataName::Producer),
            format: g(MetadataName::Format),
            encryption: g(MetadataName::Encryption),
            created: g(MetadataName::CreationDate),
            modified: g(MetadataName::ModDate),
        })
    }

    pub fn set_meta(&mut self, m: &Meta) -> Res<()> {
        let mut trailer = self.pdf.trailer().map_err(e)?;
        let mut info = match trailer.get_dict("Info").map_err(e)? {
            Some(i) if i.is_dict().unwrap_or(false) => i,
            _ => {
                let d = self.pdf.new_dict().map_err(e)?;
                let d = self.pdf.add_object(&d).map_err(e)?;
                trailer.dict_put("Info", d.clone()).map_err(e)?;
                d
            }
        };
        for (key, v) in [("Title", &m.title), ("Author", &m.author), ("Subject", &m.subject), ("Keywords", &m.keywords)] {
            let s = self.pdf.new_string(v).map_err(e)?;
            info.dict_put(key, s).map_err(e)?;
        }
        Ok(())
    }

    pub fn save(&mut self, path: &str, o: &SaveOptions) -> Res<()> {
        if self.signed.is_some() && !o.break_signatures {
            let same = self.as_signed().filter(|_| !o.compress && o.password.is_none());
            // The window looks for this word and asks.
            let bytes = same.ok_or("SIGNED")?;
            write_atomic(Path::new(path), &bytes)?;
            self.path = Some(path.into());
            self.saved = self.rev;
            return Ok(());
        }
        let mut w = read_options();
        if o.compress {
            w.set_garbage_level(4).set_compress(true).set_compress_images(true).set_compress_fonts(true);
        }
        match o.password.as_deref() {
            None => {}
            Some("") => {
                w.set_encryption(Encryption::None);
            }
            Some(p) => {
                if p.len() > 120 {
                    return Err("The password is too long (120 characters at most).".into());
                }
                w.set_encryption(Encryption::Aes256).set_user_password(p).set_owner_password(p);
                w.set_permissions(mupdf::pdf::Permission::all());
            }
        }
        let mut out = Vec::new();
        self.pdf.write_to_with_options(&mut out, w).map_err(e)?;
        // What was written must open again before it replaces anything.
        let password = o.password.clone().unwrap_or_else(|| self.password.clone());
        let again = open_bytes(&out, &password)?;
        if again.page_count().map_err(e)? != self.pdf.page_count().map_err(e)? {
            return Err("The saved copy does not match the document; nothing was written.".into());
        }
        write_atomic(Path::new(path), &out)?;
        if o.password.is_some() || o.compress {
            // Compressing renumbers the objects: go on from the file as it
            // is now. The older copies carry the older password.
            self.pdf = again;
            if o.password.is_some() {
                self.undo.clear();
                self.redo.clear();
            }
            self.password = password;
        }
        self.path = Some(path.into());
        self.saved = self.rev;
        self.signed = None;
        Ok(())
    }

    /// The page as RGBA pixels.
    pub fn render(&self, n: usize, scale: f32) -> Res<(u32, u32, Vec<u8>)> {
        let mut page = self.page(n)?;
        let _ = page.update();
        let b = page.bounds().map_err(e)?;
        // A poster at 800 % must not ask for gigabytes.
        let biggest = 9000.0 / b.width().max(b.height()).max(1.0);
        let s = scale.clamp(0.02, biggest.max(0.02));
        let px = page.to_pixmap(&Matrix::new_scale(s, s), &Colorspace::device_rgb(), false, true).map_err(e)?;
        let (w, h, n, stride) = (px.width() as usize, px.height() as usize, px.n() as usize, px.stride() as usize);
        let src = px.samples();
        let mut out = vec![255u8; w * h * 4];
        for y in 0..h {
            let row = &src[y * stride..y * stride + w * n];
            for (d, s) in out[y * w * 4..].chunks_exact_mut(4).zip(row.chunks_exact(n)) {
                d[..3].copy_from_slice(&s[..3]);
            }
        }
        Ok((w as u32, h as u32, out))
    }
}

/// Written next to the target, then moved over it, so a crash or a full
/// disk never leaves half a file in the original's place.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Res<()> {
    // A link is followed, so the file it points at is the one replaced.
    let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let dir = real.parent().ok_or("No folder to save in")?;
    let name = real.file_name().and_then(|n| n.to_str()).unwrap_or("document.pdf");
    let tmp = dir.join(format!(".{name}.{}.tmp", std::process::id()));
    let perms = std::fs::metadata(&real).ok().map(|m| m.permissions());
    let done = std::fs::write(&tmp, bytes)
        .and_then(|_| perms.map_or(Ok(()), |p| std::fs::set_permissions(&tmp, p)))
        .and_then(|_| std::fs::rename(&tmp, &real));
    if let Err(err) = done {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("Could not save {}: {err}", real.display()));
    }
    Ok(())
}

/// A file only this user may read (a private key).
pub fn write_private(path: &Path, bytes: &[u8]) -> Res<()> {
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    let done = o.open(&tmp).and_then(|mut f| std::io::Write::write_all(&mut f, bytes)).and_then(|_| std::fs::rename(&tmp, path));
    done.map_err(|x| {
        let _ = std::fs::remove_file(&tmp);
        format!("Could not save {}: {x}", path.display())
    })
}

impl Engine {
    pub fn doc(&mut self, id: u32) -> Res<&mut Doc> {
        self.docs.get_mut(&id).ok_or_else(|| "That document is closed.".into())
    }

    pub fn info(&self, id: u32) -> Res<DocInfo> {
        self.docs.get(&id).ok_or("That document is closed.")?.info(id)
    }

    fn add(&mut self, doc: Doc) -> Res<DocInfo> {
        self.next += 1;
        self.docs.insert(self.next, doc);
        self.info(self.next)
    }

    pub fn open(&mut self, path: &str, password: &str) -> Res<DocInfo> {
        let bytes = std::fs::read(path).map_err(|x| format!("Could not open {path}: {x}"))?;
        let pdf = load_any(path, &bytes, password)?;
        let is_pdf = is_pdf(&bytes);
        let mut doc = Doc::new(pdf, is_pdf.then(|| path.into()), password.into());
        if !is_pdf {
            // An image or e-book turned into a PDF still has to be saved.
            doc.rev = 1;
        } else {
            doc.keep_signed(&bytes);
        }
        self.add(doc)
    }

    /// A document of its own, with no file. `like` is open already: its
    /// password is tried before one is asked for.
    pub fn open_copy(&mut self, bytes: &[u8], password: &str, like: Option<u32>) -> Res<DocInfo> {
        let known = like.and_then(|id| self.docs.get(&id)).map(|d| d.password.clone()).unwrap_or_default();
        let password = if password.is_empty() { known.as_str() } else { password };
        self.add(Doc::new(open_bytes(bytes, password)?, None, password.into()))
    }

    /// Makes `id` what `from` is, as a change that can be undone.
    pub fn restore(&mut self, id: u32, from: u32) -> Res<DocInfo> {
        let d = self.doc(from)?;
        let (bytes, locked, password) = (d.bytes()?, d.locked(), d.password.clone());
        let to = self.doc(id)?;
        // The undo steps are all opened with one password.
        if locked && !to.password.is_empty() && to.password != password {
            return Err("That version has another password. Use Save a Copy instead.".into());
        }
        to.change("Restore version", |t| {
            t.pdf = open_bytes(&bytes, &password)?;
            Ok(())
        })?;
        if locked {
            to.password = password;
        }
        self.info(id)
    }

    pub fn blank(&mut self, w: f32, h: f32) -> Res<DocInfo> {
        let mut pdf = PdfDocument::new();
        pdf.new_page(mupdf::Size::new(w, h)).map_err(e)?;
        // Reopened from its bytes, so it is a document like any other.
        let mut out = Vec::new();
        pdf.write_to(&mut out).map_err(e)?;
        self.add(Doc::new(open_bytes(&out, "")?, None, String::new()))
    }

    pub fn any_dirty(&self) -> bool {
        self.docs.values().any(Doc::dirty)
    }

    pub fn close(&mut self, id: u32) {
        self.docs.remove(&id);
    }

    pub fn undo(&mut self, id: u32, back: bool) -> Res<DocInfo> {
        self.doc(id)?.step(back)?;
        self.info(id)
    }
}

pub fn is_pdf(bytes: &[u8]) -> bool {
    bytes[..bytes.len().min(1024)].windows(5).any(|w| w == b"%PDF-")
}

/// A PDF, or anything MuPDF can turn into one (pictures, EPUB, XPS, CBZ).
pub fn load_any(path: &str, bytes: &[u8], password: &str) -> Res<PdfDocument> {
    if is_pdf(bytes) {
        return open_bytes(bytes, password);
    }
    let name = Path::new(path).file_name().and_then(|n| n.to_str()).unwrap_or(path);
    let doc = Document::from_bytes(bytes, name).map_err(|_| format!("{name} is not a PDF, and not a file kPDF can turn into one."))?;
    let n = doc.page_count().map_err(e)?;
    if n < 1 {
        return Err(format!("{name} has no pages."));
    }
    let pdf = doc.convert_to_pdf(0, n - 1, 0).map_err(e)?;
    let mut out = Vec::new();
    pdf.write_to(&mut out).map_err(e)?;
    open_bytes(&out, "")
}

type Job = Box<dyn FnOnce(&mut Engine) + Send>;
static QUEUE: OnceLock<Mutex<Sender<Job>>> = OnceLock::new();

/// Starts the engine's thread; `fonts` is the folder of the bundled fonts.
pub fn start(fonts: PathBuf) {
    QUEUE.get_or_init(|| {
        let (tx, rx) = channel::<Job>();
        std::thread::Builder::new()
            .name("kpdf-engine".into())
            .stack_size(16 * 1024 * 1024)
            .spawn(move || {
                let mut engine = Engine { fonts, ..Default::default() };
                for job in rx {
                    job(&mut engine);
                }
            })
            .expect("the PDF engine could not start");
        Mutex::new(tx)
    });
}

/// Runs `f` on the engine's thread. A panic in it is an error, not the end
/// of every open document.
pub fn run<T: Send + 'static>(f: impl FnOnce(&mut Engine) -> Res<T> + Send + 'static) -> Res<T> {
    let (tx, rx) = channel();
    let job: Job = Box::new(move |engine| {
        let r = catch_unwind(AssertUnwindSafe(|| f(engine))).unwrap_or_else(|_| Err("The PDF engine failed on this step.".into()));
        let _ = tx.send(r);
    });
    QUEUE.get().ok_or("The PDF engine is not running")?.lock().map_err(e)?.send(job).map_err(e)?;
    rx.recv().map_err(e)?
}
