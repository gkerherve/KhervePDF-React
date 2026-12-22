// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! Changing what a page itself holds: its text and its pictures.
//!
//! A paragraph is edited line by line. Lines left alone are not touched at
//! all; in a changed line the words before the change stay as they were,
//! and only the rest is taken out (a redaction that removes text alone,
//! never the pictures or lines behind it) and set again in the closest
//! bundled font. When it no longer fits, the paragraph is wrapped from
//! there on.

use super::annots::norm;
use super::fonts::{self, Shaped};
use super::text::{quad_rect, rect4};
use super::{Doc, Res, e};
use mupdf::pdf::{InsertFontOptions, PdfPage, PdfRedactImageMethod, PdfRedactLineArtMethod, PdfRedactOptions, PdfRedactTextMethod};
use mupdf::{Image, Matrix, TextPageFlags};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Clone, Debug)]
pub struct TextRun {
    pub text: String,
    /// Where the baseline starts.
    pub x: f32,
    pub y: f32,
    pub size: f32,
    pub color: [f32; 3],
    pub opacity: f32,
    pub angle: f32,
    pub family: String,
    pub bold: bool,
    pub italic: bool,
    /// Added to every space (justified lines), in points.
    pub space: f32,
    /// Selectable but not drawn (recognised text).
    pub hidden: bool,
    /// Widens the letters to fill a given length.
    pub stretch: f32,
}

impl Default for TextRun {
    fn default() -> Self {
        TextRun {
            text: String::new(), x: 0.0, y: 0.0, size: 12.0, color: [0.0; 3], opacity: 1.0, angle: 0.0,
            family: "Sans".into(), bold: false, italic: false, space: 0.0,
            hidden: false, stretch: 1.0,
        }
    }
}

impl TextRun {
    fn shape(&self, dir: &Path) -> Res<Shaped> {
        fonts::shape(dir, &self.family, self.bold, self.italic, &self.text)
    }

    pub fn width(&self, dir: &Path) -> Res<f32> {
        Ok(self.shape(dir)?.glyphs.iter().map(|g| g.2 * self.size + if g.3 == ' ' { self.space } else { 0.0 }).sum())
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct EditBlock {
    pub block: usize,
    pub rect: [f32; 4],
    pub lines: Vec<String>,
    pub family: String,
    pub font: String,
    pub size: f32,
    pub color: [f32; 3],
    pub bold: bool,
    pub italic: bool,
    /// Baseline to baseline.
    pub pitch: f32,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Restyle {
    pub family: Option<String>,
    pub size: Option<f32>,
    pub color: Option<[f32; 3]>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
}

impl Restyle {
    fn any(&self) -> bool {
        self.family.is_some() || self.size.is_some() || self.color.is_some() || self.bold.is_some() || self.italic.is_some()
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct Picture {
    pub index: usize,
    pub rect: [f32; 4],
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, PartialEq, Debug)]
struct Look {
    font: String,
    family: &'static str,
    size: f32,
    color: [f32; 3],
    bold: bool,
    italic: bool,
}

struct Ch {
    ch: char,
    rect: [f32; 4],
    y: f32,
    look: Look,
}

struct Ln {
    rect: [f32; 4],
    chars: Vec<Ch>,
}

impl Ln {
    fn text(&self) -> String {
        self.chars.iter().map(|c| c.ch).collect()
    }
}

struct Blk {
    index: usize,
    rect: [f32; 4],
    lines: Vec<Ln>,
}

const TEXT_ONLY: PdfRedactOptions = PdfRedactOptions {
    black_boxes: false,
    image_method: PdfRedactImageMethod::None,
    line_art: PdfRedactLineArtMethod::None,
    text: PdfRedactTextMethod::Remove,
};

fn mul(m: [f32; 6], n: &Matrix) -> [f32; 6] {
    [
        m[0] * n.a + m[1] * n.c,
        m[0] * n.b + m[1] * n.d,
        m[2] * n.a + m[3] * n.c,
        m[2] * n.b + m[3] * n.d,
        m[4] * n.a + m[5] * n.c + n.e,
        m[4] * n.b + m[5] * n.d + n.f,
    ]
}

fn nums(m: [f32; 6]) -> String {
    m.iter().map(|v| format!("{v:.5}")).collect::<Vec<_>>().join(" ")
}

fn look_of(c: &mupdf::text_page::TextChar) -> Look {
    let f = c.font();
    let font = f.as_ref().map_or(String::new(), |f| f.name().to_string());
    let low = font.to_ascii_lowercase();
    let argb = c.argb();
    let ch = |s: u32| ((argb >> s) & 255) as f32 / 255.0;
    Look {
        family: fonts::family_for(&font, f.as_ref().is_some_and(|f| f.is_serif()), f.as_ref().is_some_and(|f| f.is_monospaced())),
        bold: f.as_ref().is_some_and(|f| f.is_bold()) || low.contains("bold") || low.contains("black") || low.contains("cmbx"),
        italic: f.as_ref().is_some_and(|f| f.is_italic()) || low.contains("italic") || low.contains("oblique") || low.contains("cmti"),
        size: (c.size() * 100.0).round() / 100.0,
        color: [ch(16), ch(8), ch(0)],
        font,
    }
}

/// The look most of the characters have.
fn main_look<'a>(chars: impl Iterator<Item = &'a Ch>) -> Option<Look> {
    let mut seen: Vec<(Look, usize)> = Vec::new();
    for c in chars.filter(|c| !c.ch.is_whitespace()) {
        match seen.iter_mut().find(|s| s.0 == c.look) {
            Some(s) => s.1 += 1,
            None => seen.push((c.look.clone(), 1)),
        }
    }
    seen.into_iter().max_by_key(|s| s.1).map(|s| s.0)
}

fn blocks(page: &PdfPage) -> Res<Vec<Blk>> {
    let tp = page.to_text_page(TextPageFlags::PRESERVE_WHITESPACE).map_err(e)?;
    let mut out = Vec::new();
    for (index, b) in tp.blocks().enumerate() {
        let mut lines: Vec<Ln> = Vec::new();
        for l in b.lines() {
            let mut chars = Vec::new();
            for c in l.chars() {
                let Some(ch) = c.char() else { continue };
                let q = c.quad();
                if (q.ul.y - q.ur.y).abs() > 0.3 || q.ur.x < q.ul.x {
                    // Turned text is left to the redaction and text tools.
                    chars.clear();
                    break;
                }
                chars.push(Ch { ch, rect: quad_rect(&q), y: c.origin().y, look: look_of(&c) });
            }
            if chars.iter().any(|c| !c.ch.is_whitespace()) {
                let rect = rect4(l.bounds());
                // A wide space, as after a full stop, ends a line for MuPDF:
                // what follows on the same baseline is still the same line.
                if let Some(p) = lines.last_mut() {
                    let (last, first) = (&p.chars[p.chars.len() - 1], &chars[0]);
                    let size = last.look.size.max(first.look.size);
                    let gap = rect[0] - p.rect[2];
                    if (last.y - first.y).abs() < 0.5 && gap > -0.5 && gap < size * 1.5 {
                        if gap > size * 0.12 && !last.ch.is_whitespace() && !first.ch.is_whitespace() {
                            let space = Ch { ch: ' ', rect: [p.rect[2], last.rect[1], rect[0], last.rect[3]], y: last.y, look: last.look.clone() };
                            p.chars.push(space);
                        }
                        p.chars.append(&mut chars);
                        p.rect = [p.rect[0], p.rect[1].min(rect[1]), rect[2], p.rect[3].max(rect[3])];
                        continue;
                    }
                }
                lines.push(Ln { rect, chars });
            }
        }
        if !lines.is_empty() {
            out.push(Blk { index, rect: rect4(b.bounds()), lines });
        }
    }
    Ok(out)
}

fn pitch(b: &Blk, size: f32) -> f32 {
    let ys: Vec<f32> = b.lines.iter().map(|l| l.chars[0].y).collect();
    let mut gaps: Vec<f32> = ys.windows(2).map(|w| w[1] - w[0]).filter(|g| *g > size * 0.6 && *g < size * 4.0).collect();
    gaps.sort_by(f32::total_cmp);
    gaps.get(gaps.len() / 2).copied().unwrap_or(size * 1.2)
}

impl Doc {
    /// Sets text on the page itself.
    pub fn draw_text(&mut self, page: &mut PdfPage, runs: &[TextRun], dir: &Path) -> Res<()> {
        let inv = page.ctm().map_err(e)?.invert().ok_or("This page's layout cannot be written to")?;
        page.wrap_contents(&mut self.pdf).map_err(e)?;
        let mut out = String::new();
        for r in runs.iter().filter(|r| !r.text.trim().is_empty()) {
            let shaped = r.shape(dir)?;
            let mut names = Vec::new();
            for f in &shaped.faces {
                let o = InsertFontOptions { fontfile: Some(&f.data), ..InsertFontOptions::new(&f.name) };
                names.push(page.insert_font(&mut self.pdf, &o).map_err(e)?.0);
            }
            out.push_str("q\n");
            if r.opacity < 1.0 {
                if let Some(gs) = page.register_ext_gstate(&mut self.pdf, Some(r.opacity), Some(r.opacity)).map_err(e)? {
                    out.push_str(&format!("{gs} gs\n"));
                }
            }
            let (s, c) = r.angle.to_radians().sin_cos();
            out.push_str(&format!("BT\n{:.4} {:.4} {:.4} rg\n", r.color[0], r.color[1], r.color[2]));
            if r.hidden {
                out.push_str("3 Tr\n");
            }
            let w = r.stretch;
            let mut x = 0.0;
            let mut k = 0;
            while k < shaped.glyphs.len() {
                // One stretch of one face, ended by a widened space.
                let face = shaped.glyphs[k].0;
                let start = x;
                let mut hex = String::new();
                while k < shaped.glyphs.len() && shaped.glyphs[k].0 == face {
                    let (_, g, adv, ch) = shaped.glyphs[k];
                    hex.push_str(&format!("{g:04X}"));
                    x += adv * r.size;
                    k += 1;
                    if ch == ' ' && r.space != 0.0 {
                        x += r.space;
                        break;
                    }
                }
                let m = mul([c * w, -s * w, -s, -c, r.x + start * c * w, r.y - start * s * w], &inv);
                out.push_str(&format!("{} {:.3} Tf\n{} Tm\n<{hex}> Tj\n", names[face], r.size, nums(m)));
            }
            out.push_str("ET\nQ\n");
        }
        page.insert_contents(&mut self.pdf, out.as_bytes(), true).map_err(e)?;
        Ok(())
    }

    /// Takes out the characters whose middles lie in `rects`, nothing else.
    fn cut_text(&mut self, page: &mut PdfPage, rects: &[[f32; 4]]) -> Res<()> {
        for r in rects {
            // A band through the middle, so the lines above and below stay.
            let h = r[3] - r[1];
            let inset = ((r[2] - r[0]) * 0.1).min(0.4);
            let band = norm([r[0] + inset, r[1] + h * 0.35, r[2] - inset, r[1] + h * 0.65]);
            let a = page.add_redact_annotation(band).map_err(e)?;
            a.apply_redaction_with_options(TEXT_ONLY).map_err(e)?;
        }
        Ok(())
    }

    pub fn delete_text(&mut self, n: usize, rects: &[[f32; 4]]) -> Res<()> {
        let mut page = self.page(n)?;
        self.cut_text(&mut page, rects)
    }

    pub fn text_block_at(&self, n: usize, x: f32, y: f32) -> Res<Option<EditBlock>> {
        let page = self.page(n)?;
        let near = 3.0;
        let hit = blocks(&page)?.into_iter().find(|b| {
            b.lines.iter().any(|l| x >= l.rect[0] - near && x <= l.rect[2] + near && y >= l.rect[1] - near && y <= l.rect[3] + near)
        });
        Ok(hit.and_then(|b| {
            let look = main_look(b.lines.iter().flat_map(|l| &l.chars))?;
            Some(EditBlock {
                block: b.index,
                rect: b.rect,
                lines: b.lines.iter().map(|l| l.text().trim_end().to_string()).collect(),
                family: look.family.into(),
                pitch: pitch(&b, look.size),
                font: look.font,
                size: look.size,
                color: look.color,
                bold: look.bold,
                italic: look.italic,
            })
        }))
    }

    pub fn replace_block(&mut self, n: usize, block: usize, text: &str, style: &Restyle, dir: &Path) -> Res<()> {
        let mut page = self.page(n)?;
        let b = blocks(&page)?.into_iter().find(|b| b.index == block).ok_or("That text is no longer there.")?;
        let look = main_look(b.lines.iter().flat_map(|l| &l.chars)).ok_or("There is no text to change here.")?;
        let new: Vec<String> = text.replace('\r', "").split('\n').map(|l| l.trim_end().to_string()).collect();
        let old: Vec<String> = b.lines.iter().map(|l| l.text().trim_end().to_string()).collect();
        if new == old && !style.any() {
            return Ok(());
        }
        let run = |look: &Look, text: &str, x: f32, y: f32| TextRun {
            text: text.into(),
            x,
            y,
            size: style.size.unwrap_or(look.size),
            color: style.color.unwrap_or(look.color),
            family: style.family.clone().unwrap_or(look.family.into()),
            bold: style.bold.unwrap_or(look.bold),
            italic: style.italic.unwrap_or(look.italic),
            ..Default::default()
        };
        let right = b.rect[2];
        let left = b.rect[0];
        // Justified: every line but the last ends at the right edge.
        let justified = b.lines.len() > 2 && b.lines[..b.lines.len() - 1].iter().all(|l| (l.rect[2] - right).abs() < 1.5);
        let mut cuts: Vec<[f32; 4]> = Vec::new();
        let mut runs: Vec<TextRun> = Vec::new();
        let mut from = None;

        if new.len() == old.len() && !style.any() {
            for i in 0..new.len() {
                if new[i] == old[i] {
                    continue;
                }
                let line = &b.lines[i];
                let (keep, x, y) = kept(line, &new[i]);
                let rest: String = new[i].chars().skip(keep).collect();
                let l = main_look(line.chars[keep.min(line.chars.len())..].iter()).unwrap_or_else(|| look.clone());
                let mut r = run(&l, &rest, x, y);
                let w = r.width(dir)?;
                let limit = right.max(line.rect[2]);
                // Alone on its line, text may run on to the page's margin.
                let room = if b.lines.len() == 1 { page.bounds().map_err(e)?.width() - 18.0 } else { limit + l.size * 0.3 };
                if x + w > room {
                    from = Some(i);
                    break;
                }
                let spaces = rest.trim_end().matches(' ').count();
                if justified && i + 1 < new.len() && spaces > 0 {
                    let gap = (limit - x - w) / spaces as f32;
                    if gap < l.size * 0.6 {
                        r.space = gap;
                    }
                }
                if keep < line.chars.len() {
                    cuts.push(span(line, keep));
                }
                runs.push(r);
            }
        } else {
            from = Some(if style.any() { 0 } else { new.iter().zip(&old).take_while(|(a, b)| a == b).count() });
        }

        if let Some(i) = from {
            // Wrap again from line `i` to the end of the paragraph.
            cuts.extend(b.lines.iter().skip(i).map(|l| span(l, 0)));
            let paras = if new.len() == old.len() { vec![join(&new[i..])] } else { new[i.min(new.len())..].to_vec() };
            let size = style.size.unwrap_or(look.size);
            let step = pitch(&b, look.size) * size / look.size;
            let width = if b.lines.len() == 1 { page.bounds().map_err(e)?.width() - 18.0 - left } else { right - left };
            let grown = style.size.is_some_and(|s| (s - look.size).abs() > 0.01);
            let mut at = i;
            let mut y = b.lines.get(i).map_or_else(|| b.lines[b.lines.len() - 1].chars[0].y + step * (i + 1 - b.lines.len()) as f32, |l| l.chars[0].y);
            for para in paras {
                let mut words = para.split(' ').peekable();
                let mut line = String::new();
                loop {
                    let next = words.next();
                    let more = next.map(|w| if line.is_empty() { w.to_string() } else { format!("{line} {w}") });
                    let x = if at == i { b.lines.get(i).map_or(left, |l| l.rect[0]) } else { left };
                    if let Some(t) = &more {
                        if line.is_empty() || run(&look, t, x, y).width(dir)? <= width - (x - left) + 0.5 {
                            line = t.clone();
                            continue;
                        }
                    }
                    let mut r = run(&look, &line, x, y);
                    let spaces = line.matches(' ').count();
                    if justified && next.is_some() && spaces > 0 {
                        let gap = (right - x - r.width(dir)?) / spaces as f32;
                        if gap < size * 0.6 {
                            r.space = gap;
                        }
                    }
                    runs.push(r);
                    at += 1;
                    y = match b.lines.get(at) {
                        // Never twice on one baseline.
                        Some(l) if !grown && l.chars[0].y > y + step * 0.4 => l.chars[0].y,
                        _ => y + step,
                    };
                    match next {
                        Some(w) => line = w.to_string(),
                        None => break,
                    }
                }
            }
        }
        self.cut_text(&mut page, &cuts)?;
        if runs.iter().any(|r| !r.text.trim().is_empty()) {
            self.draw_text(&mut page, &runs, dir)?;
        }
        Ok(())
    }

    /// Moves a paragraph, each stretch of it in its own look.
    pub fn move_block(&mut self, n: usize, block: usize, dx: f32, dy: f32, dir: &Path) -> Res<()> {
        let mut page = self.page(n)?;
        let b = blocks(&page)?.into_iter().find(|b| b.index == block).ok_or("That text is no longer there.")?;
        let mut runs: Vec<TextRun> = Vec::new();
        for l in &b.lines {
            let mut prev: Option<(&Look, bool)> = None;
            for c in &l.chars {
                // Word by word, so the spacing stays the original's.
                let space = c.ch.is_whitespace();
                if space {
                    prev = Some((&c.look, true));
                    continue;
                }
                match (prev, runs.last_mut()) {
                    (Some((look, false)), Some(r)) if *look == c.look => r.text.push(c.ch),
                    _ => runs.push(TextRun {
                        text: c.ch.to_string(), x: c.rect[0] + dx, y: c.y + dy, size: c.look.size, color: c.look.color,
                        family: c.look.family.into(), bold: c.look.bold, italic: c.look.italic, ..Default::default()
                    }),
                }
                prev = Some((&c.look, false));
            }
        }
        let cuts: Vec<_> = b.lines.iter().map(|l| span(l, 0)).collect();
        self.cut_text(&mut page, &cuts)?;
        self.draw_text(&mut page, &runs, dir)
    }

    pub fn pictures(&self, n: usize) -> Res<Vec<Picture>> {
        let tp = self.page(n)?.to_text_page(TextPageFlags::PRESERVE_IMAGES).map_err(e)?;
        Ok(tp
            .blocks()
            .enumerate()
            .filter_map(|(index, b)| {
                let i = b.image()?;
                Some(Picture { index, rect: rect4(b.bounds()), width: i.width(), height: i.height() })
            })
            .collect())
    }

    fn picture(&self, page: &PdfPage, index: usize) -> Res<(Image, [f32; 4])> {
        let tp = page.to_text_page(TextPageFlags::PRESERVE_IMAGES).map_err(e)?;
        tp.blocks().nth(index).and_then(|b| Some((b.image()?, rect4(b.bounds())))).ok_or_else(|| "That picture is no longer there.".into())
    }

    fn place_image(&mut self, page: &mut PdfPage, image: &Image, r: [f32; 4]) -> Res<()> {
        let r = norm(r);
        if r.width() < 1.0 || r.height() < 1.0 {
            return Err("That area is too small for a picture.".into());
        }
        let inv = page.ctm().map_err(e)?.invert().ok_or("This page's layout cannot be written to")?;
        page.wrap_contents(&mut self.pdf).map_err(e)?;
        let obj = self.pdf.add_image(image).map_err(e)?;
        let mut res = page.resources().map_err(e)?;
        let mut xo = match res.get_dict("XObject").map_err(e)? {
            Some(x) if x.is_dict().unwrap_or(false) => x.copy_dict().map_err(e)?,
            _ => self.pdf.new_dict().map_err(e)?,
        };
        let mut k = 0;
        while xo.get_dict(format!("kPDFIm{k}").as_str()).map_err(e)?.is_some() {
            k += 1;
        }
        let name = format!("kPDFIm{k}");
        xo.dict_put(name.as_str(), obj).map_err(e)?;
        res.dict_put("XObject", xo).map_err(e)?;
        let m = mul([r.width(), 0.0, 0.0, -r.height(), r.x0, r.y1], &inv);
        let s = format!("q\n{} cm\n/{name} Do\nQ\n", nums(m));
        page.insert_contents(&mut self.pdf, s.as_bytes(), true).map_err(e)?;
        Ok(())
    }

    pub fn insert_image(&mut self, n: usize, bytes: &[u8], rect: [f32; 4]) -> Res<()> {
        let image = Image::from_bytes(bytes).map_err(|_| "kPDF cannot read that picture.")?;
        let mut page = self.page(n)?;
        self.place_image(&mut page, &image, rect)
    }

    pub fn delete_picture(&mut self, n: usize, index: usize) -> Res<()> {
        let mut page = self.page(n)?;
        let (_, r) = self.picture(&page, index)?;
        self.cut_picture(&mut page, r)
    }

    fn cut_picture(&mut self, page: &mut PdfPage, r: [f32; 4]) -> Res<()> {
        let (cx, cy) = ((r[0] + r[2]) / 2.0, (r[1] + r[3]) / 2.0);
        let a = page.add_redact_annotation(norm([cx - 0.5, cy - 0.5, cx + 0.5, cy + 0.5])).map_err(e)?;
        let o = PdfRedactOptions { image_method: PdfRedactImageMethod::Remove, text: PdfRedactTextMethod::None, ..TEXT_ONLY };
        a.apply_redaction_with_options(o).map_err(e)?;
        Ok(())
    }

    pub fn move_picture(&mut self, n: usize, index: usize, to: [f32; 4]) -> Res<()> {
        let mut page = self.page(n)?;
        let (image, r) = self.picture(&page, index)?;
        self.cut_picture(&mut page, r)?;
        self.place_image(&mut page, &image, to)
    }
}

/// How many characters of a line stay as they are, and where the new text
/// starts: after the last space before the first difference.
fn kept(line: &Ln, new: &str) -> (usize, f32, f32) {
    let same = line.chars.iter().zip(new.chars()).take_while(|(a, b)| a.ch == *b).count();
    let keep = line.chars[..same].iter().rposition(|c| c.ch == ' ').map_or(0, |k| k + 1);
    let at = line.chars.get(keep).or(line.chars.last());
    let x = line.chars.get(keep).map_or(line.rect[2], |c| c.rect[0]);
    (keep, x, at.map_or(line.rect[3], |c| c.y))
}

/// The box of a line's characters from `from` on.
fn span(line: &Ln, from: usize) -> [f32; 4] {
    let part = &line.chars[from.min(line.chars.len() - 1)..];
    part.iter().fold([f32::INFINITY, f32::INFINITY, f32::NEG_INFINITY, f32::NEG_INFINITY], |a, c| {
        [a[0].min(c.rect[0]), a[1].min(c.rect[1]), a[2].max(c.rect[2]), a[3].max(c.rect[3])]
    })
}

/// A paragraph's lines as one, words split by a hyphen put together.
fn join(lines: &[String]) -> String {
    let mut out = String::new();
    for l in lines {
        let l = l.trim_start();
        if out.ends_with('-') && l.starts_with(char::is_lowercase) && out[..out.len() - 1].ends_with(char::is_alphabetic) {
            out.pop();
        } else if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(l);
    }
    out
}
