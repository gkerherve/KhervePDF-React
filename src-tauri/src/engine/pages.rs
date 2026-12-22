// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! Whole pages: add, delete, turn, move, copy, crop, merge, extract; and
//! what is printed on many pages at once (page numbers, watermarks).

use super::edit::TextRun;
use super::{Doc, Res, e, load_any, write_atomic};
use super::copy::copy_pages;
use mupdf::pdf::{PageSelection, PdfDocument};
use mupdf::{Colorspace, ImageFormat, Matrix, Rect};
use serde::Deserialize;
use std::path::Path;

#[derive(Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Mark {
    /// `{n}` is the page's number, `{N}` how many there are.
    pub text: String,
    /// top-left … bottom-right, or "center" (a watermark, turned by `angle`).
    pub place: String,
    pub size: f32,
    pub color: [f32; 3],
    pub opacity: f32,
    pub angle: f32,
    pub family: String,
    pub bold: bool,
    pub first: i64,
    pub digits: usize,
    pub pages: Option<Vec<usize>>,
}

impl Default for Mark {
    fn default() -> Self {
        Mark {
            text: "{n}".into(), place: "bottom-center".into(), size: 10.0, color: [0.0; 3], opacity: 1.0, angle: 0.0,
            family: "Sans".into(), bold: false, first: 1, digits: 0, pages: None,
        }
    }
}

impl Doc {
    pub fn insert_blank(&mut self, before: usize) -> Res<()> {
        let count = self.count()?;
        let near = self.page(before.saturating_sub(1).min(count.saturating_sub(1)))?.bounds().map_err(e)?;
        let n = if before >= count { -1 } else { before as i32 };
        self.pdf.new_page_at(n, mupdf::Size::new(near.width(), near.height())).map_err(e)?;
        Ok(())
    }

    pub fn delete_pages(&mut self, pages: Vec<usize>) -> Res<()> {
        if pages.len() >= self.count()? {
            return Err("A PDF needs at least one page.".into());
        }
        self.pdf.delete_pages(PageSelection::Pages(pages)).map_err(e)
    }

    pub fn rotate_pages(&mut self, pages: &[usize], by: i32) -> Res<()> {
        for &n in pages {
            let mut p = self.page(n)?;
            let r = p.rotation().map_err(e)?;
            p.set_rotation((r + by).rem_euclid(360)).map_err(e)?;
        }
        Ok(())
    }

    pub fn move_page(&mut self, from: usize, to: usize) -> Res<()> {
        self.pdf.move_page(from, to).map_err(e)
    }

    pub fn duplicate_page(&mut self, n: usize) -> Res<()> {
        // From a second reading of the file, so that the copy shares nothing.
        let src = super::open_bytes(&self.bytes()?, &self.password)?;
        copy_pages(&mut self.pdf, &src, vec![n], n + 1).map(|_| ())
    }

    pub fn insert_file(&mut self, path: &str, before: usize) -> Res<usize> {
        let bytes = std::fs::read(path).map_err(|x| format!("Could not open {path}: {x}"))?;
        let src = load_any(path, &bytes, "").map_err(|m| {
            if m == "PASSWORD" { "That PDF has a password: open it and save a copy without one first.".into() } else { m }
        })?;
        let pages = (0..src.page_count().map_err(e)? as usize).collect();
        copy_pages(&mut self.pdf, &src, pages, before)
    }

    pub fn extract(&self, pages: Vec<usize>, path: &str) -> Res<()> {
        let mut out = PdfDocument::new();
        copy_pages(&mut out, &self.pdf, pages, 0)?;
        let mut w = super::read_options();
        w.set_encryption(mupdf::pdf::Encryption::None).set_garbage_level(3).set_compress(true);
        let mut bytes = Vec::new();
        out.write_to_with_options(&mut bytes, w).map_err(e)?;
        write_atomic(Path::new(path), &bytes)
    }

    /// One file per `every` pages, "name-1.pdf", "name-2.pdf"… in `dir`.
    /// Files already there are never replaced.
    pub fn split(&self, every: usize, dir: &str, stem: &str) -> Res<usize> {
        let count = self.count()?;
        let every = every.max(1);
        let parts = count.div_ceil(every);
        let name = |k: usize| Path::new(dir).join(format!("{stem}-{}.pdf", k + 1));
        if let Some(k) = (0..parts).find(|k| name(*k).exists()) {
            return Err(format!("{} is already there. Choose an empty folder.", name(k).display()));
        }
        for k in 0..parts {
            let pages = (k * every..((k + 1) * every).min(count)).collect();
            self.extract(pages, name(k).to_str().ok_or("The folder's name cannot be used")?)?;
        }
        Ok(parts)
    }

    /// Shows only `rect` of the pages (what is outside stays in the file).
    pub fn crop(&mut self, pages: &[usize], rect: [f32; 4]) -> Res<()> {
        for &n in pages {
            let p = self.page(n)?;
            let r = super::annots::norm(rect).intersect(&p.bounds().map_err(e)?);
            if r.width() < 10.0 || r.height() < 10.0 {
                return Err("That area is too small to crop to.".into());
            }
            let r = r.transform(&p.ctm().map_err(e)?.invert().ok_or("This page cannot be cropped")?);
            self.set_box(&p, r)?;
        }
        Ok(())
    }

    fn set_box(&self, p: &mupdf::pdf::PdfPage, r: Rect) -> Res<()> {
        let mut a = self.pdf.new_array_with_capacity(4).map_err(e)?;
        for v in [r.x0, r.y0, r.x1, r.y1] {
            a.array_push(self.pdf.new_real(v).map_err(e)?).map_err(e)?;
        }
        p.object().dict_put("CropBox", a).map_err(e)
    }

    pub fn uncrop(&mut self, pages: &[usize]) -> Res<()> {
        for &n in pages {
            let p = self.page(n)?;
            self.set_box(&p, p.media_box().map_err(e)?)?;
        }
        Ok(())
    }

    pub fn mark_pages(&mut self, m: &Mark, fonts: &Path) -> Res<()> {
        let count = self.count()?;
        let pages = m.pages.clone().unwrap_or_else(|| (0..count).collect());
        for (k, n) in pages.into_iter().enumerate() {
            let num = format!("{:0w$}", m.first + k as i64, w = m.digits);
            let text = m.text.replace("{n}", &num).replace("{N}", &count.to_string());
            let mut page = self.page(n)?;
            let b = page.bounds().map_err(e)?;
            let mut run = TextRun { text, size: m.size, color: m.color, opacity: m.opacity, angle: m.angle, family: m.family.clone(), bold: m.bold, ..Default::default() };
            let w = run.width(fonts)?;
            let margin = 28.0_f32.min(b.width() / 12.0);
            if m.place == "center" {
                // The middle of the text on the middle of the page.
                let (s, c) = m.angle.to_radians().sin_cos();
                let (dx, dy) = (w / 2.0, -m.size * 0.33);
                run.x = b.width() / 2.0 - (dx * c + dy * s);
                run.y = b.height() / 2.0 - (-dx * s + dy * c);
            } else {
                run.x = if m.place.ends_with("left") { margin } else if m.place.ends_with("right") { b.width() - margin - w } else { (b.width() - w) / 2.0 };
                run.y = if m.place.starts_with("top") { margin + m.size * 0.7 } else { b.height() - margin };
            }
            self.draw_text(&mut page, &[run], fonts)?;
        }
        Ok(())
    }

    pub fn export_png(&self, pages: &[usize], dpi: f32, dir: &str, stem: &str) -> Res<usize> {
        let s = dpi.clamp(20.0, 1200.0) / 72.0;
        for &n in pages {
            let path = Path::new(dir).join(format!("{stem}-{}.png", n + 1));
            if path.exists() {
                return Err(format!("{} is already there. Choose an empty folder.", path.display()));
            }
            let px = self.page(n)?.to_pixmap(&Matrix::new_scale(s, s), &Colorspace::device_rgb(), false, true).map_err(e)?;
            let mut out = Vec::new();
            px.write_to(&mut out, ImageFormat::PNG).map_err(e)?;
            write_atomic(&path, &out)?;
        }
        Ok(pages.len())
    }
}

impl Doc {
    pub fn set_outline(&mut self, items: &[super::OutlineItem]) -> Res<()> {
        let count = self.count()? as u32;
        fn out(items: &[super::OutlineItem], count: u32) -> Vec<mupdf::Outline> {
            items
                .iter()
                .map(|i| mupdf::Outline {
                    title: i.title.clone(),
                    uri: i.uri.clone(),
                    dest: i.page.map(|p| mupdf::link::LinkDestination {
                        loc: mupdf::document::Location { chapter: 0, page_in_chapter: p.min(count - 1), page_number: p.min(count - 1) },
                        kind: mupdf::DestinationKind::Fit,
                    }),
                    down: out(&i.children, count),
                })
                .collect()
        }
        if items.is_empty() {
            return self.pdf.delete_outlines().map_err(e);
        }
        self.pdf.set_outlines(&out(items, count)).map_err(e)
    }
}
