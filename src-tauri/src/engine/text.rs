// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! A page's text for selecting, its links and its search hits.

use super::{Doc, Res, e};
use mupdf::TextPageFlags;
use serde::Serialize;

#[derive(Serialize, Clone, Debug)]
pub struct Line {
    pub block: usize,
    pub rect: [f32; 4],
    pub text: String,
    /// The left edge of each character, then the right edge of the last.
    pub xs: Vec<f32>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Link {
    pub rect: [f32; 4],
    pub page: Option<u32>,
    pub y: Option<f32>,
    pub uri: Option<String>,
}

pub fn rect4(r: mupdf::Rect) -> [f32; 4] {
    [r.x0, r.y0, r.x1, r.y1]
}

pub fn quad_rect(q: &mupdf::Quad) -> [f32; 4] {
    let xs = [q.ul.x, q.ur.x, q.ll.x, q.lr.x];
    let ys = [q.ul.y, q.ur.y, q.ll.y, q.lr.y];
    let min = |v: &[f32]| v.iter().copied().fold(f32::INFINITY, f32::min);
    let max = |v: &[f32]| v.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    [min(&xs), min(&ys), max(&xs), max(&ys)]
}

impl Doc {
    pub fn text(&self, n: usize) -> Res<Vec<Line>> {
        let page = self.page(n)?;
        let tp = page.to_text_page(TextPageFlags::PRESERVE_WHITESPACE).map_err(e)?;
        let mut out = Vec::new();
        for (b, block) in tp.blocks().enumerate() {
            for line in block.lines() {
                let mut text = String::new();
                let mut xs = Vec::new();
                let mut end = 0.0;
                for c in line.chars() {
                    let Some(ch) = c.char() else { continue };
                    let q = quad_rect(&c.quad());
                    text.push(ch);
                    xs.push(q[0]);
                    end = q[2];
                }
                if text.is_empty() {
                    continue;
                }
                xs.push(end);
                out.push(Line { block: b, rect: rect4(line.bounds()), text, xs });
            }
        }
        Ok(out)
    }

    pub fn plain_text(&self, n: usize) -> Res<String> {
        let tp = self.page(n)?.to_text_page(TextPageFlags::PRESERVE_WHITESPACE | TextPageFlags::DEHYPHENATE).map_err(e)?;
        tp.to_text().map_err(e)
    }

    pub fn links(&self, n: usize) -> Res<Vec<Link>> {
        let mut out = Vec::new();
        for l in self.page(n)?.links().map_err(e)? {
            let y = l.dest.as_ref().and_then(|d| match d.kind {
                mupdf::DestinationKind::XYZ { top, .. } | mupdf::DestinationKind::FitH { top } => top,
                _ => None,
            });
            out.push(Link {
                rect: rect4(l.bounds),
                page: l.dest.as_ref().map(|d| d.loc.page_number),
                y,
                uri: if l.dest.is_none() { Some(l.uri) } else { None },
            });
        }
        Ok(out)
    }

    pub fn search(&self, n: usize, needle: &str) -> Res<Vec<[f32; 4]>> {
        if needle.trim().is_empty() {
            return Ok(vec![]);
        }
        let hits = self.page(n)?.search(needle, 1000).map_err(e)?;
        Ok(hits.iter().map(quad_rect).collect())
    }
}
