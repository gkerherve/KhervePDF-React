// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! Two PDFs compared word by word: what was taken out of the first, what
//! came into the second, and where each change sits in both.

use super::text::Line;
use super::{Doc, Res};
use serde::Serialize;
use similar::{Algorithm, DiffOp, capture_diff_slices_deadline};
use std::time::{Duration, Instant};

#[derive(Clone, Debug)]
pub struct Word {
    pub page: usize,
    pub rect: [f32; 4],
    pub text: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct Spot {
    pub page: usize,
    pub rect: [f32; 4],
    /// Which of the changes it belongs to.
    pub change: usize,
}

#[derive(Serialize, Clone, Debug)]
pub struct Change {
    /// Page and height, in the first and in the second document.
    pub a: (usize, f32),
    pub b: (usize, f32),
    pub before: String,
    pub after: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Compared {
    pub removed: Vec<Spot>,
    pub added: Vec<Spot>,
    pub changes: Vec<Change>,
    pub removed_words: usize,
    pub added_words: usize,
    /// Neither document has any text to compare.
    pub no_text: bool,
}

impl Doc {
    pub fn words(&self) -> Res<Vec<Word>> {
        let mut out = Vec::new();
        for page in 0..self.count()? {
            // A page that cannot be read must not keep the rest from being compared.
            for l in reading_order(self.text(page).unwrap_or_default()) {
                let mut word = String::new();
                let mut from = 0.0;
                for (i, c) in l.text.chars().chain([' ']).enumerate() {
                    if !c.is_whitespace() {
                        if word.is_empty() {
                            from = l.xs[i];
                        }
                        word.push(c);
                    } else if !word.is_empty() {
                        let rect = [from, l.rect[1], l.xs[i.min(l.xs.len() - 1)], l.rect[3]];
                        out.push(Word { page, rect, text: std::mem::take(&mut word) });
                    }
                }
            }
        }
        Ok(out)
    }
}

/// Edited text is stored after everything else on its page. Such lines go
/// back to where they are read: after the one left of them, or above.
fn reading_order(lines: Vec<Line>) -> Vec<Line> {
    let mut out: Vec<Line> = Vec::with_capacity(lines.len());
    let mut at = 0usize; // where the next line goes, if it follows on
    for l in lines {
        let [x0, y0, x1, y1] = l.rect;
        let h = (y1 - y0).max(1.0);
        let follows = at.checked_sub(1).is_none_or(|p| {
            let r = out[p].rect;
            let on = y0 > r[1] - h * 0.8 || x0 > r[2] - 2.0;
            // Among older lines only the very next one follows.
            on && (at == out.len() || (y0 < r[3] + h && x0 < r[2] + 3.0 * h))
        });
        if !follows {
            let row = |r: &[f32; 4]| (r[1] + r[3] - y0 - y1).abs() < h.max(r[3] - r[1]) && r[0] < x0;
            let above = |r: &[f32; 4]| r[1] < y0 && r[0] < x1 && r[2] > x0;
            let best = |f: &dyn Fn(&[f32; 4]) -> bool, key: usize| {
                (0..out.len()).filter(|&i| f(&out[i].rect)).max_by(|&a, &b| out[a].rect[key].total_cmp(&out[b].rect[key]))
            };
            at = best(&row, 0).or_else(|| best(&above, 1)).map_or(0, |i| i + 1);
        }
        out.insert(at, l);
        at += 1;
    }
    out
}

pub fn compare(a: &[Word], b: &[Word]) -> Compared {
    let mut out = Compared { no_text: a.is_empty() && b.is_empty(), ..Default::default() };
    let texts = |w: &[Word]| w.iter().map(|w| w.text.clone()).collect::<Vec<_>>();
    // Two books that share nothing get a rougher answer, not a long wait.
    let until = Instant::now() + Duration::from_secs(8);
    let at = |w: &[Word], i: usize| w.get(i).or(w.last()).map_or((0, 0.0), |w| (w.page, w.rect[1]));
    let join = |w: &[Word]| w.iter().map(|w| w.text.as_str()).collect::<Vec<_>>().join(" ");
    for op in capture_diff_slices_deadline(Algorithm::Myers, &texts(a), &texts(b), Some(until)) {
        if matches!(op, DiffOp::Equal { .. }) {
            continue;
        }
        let (ra, rb) = (op.old_range(), op.new_range());
        let change = out.changes.len();
        let spots = |w: &[Word]| w.iter().map(|w| Spot { page: w.page, rect: w.rect, change }).collect::<Vec<_>>();
        out.changes.push(Change { a: at(a, ra.start), b: at(b, rb.start), before: join(&a[ra.clone()]), after: join(&b[rb.clone()]) });
        out.removed_words += ra.len();
        out.added_words += rb.len();
        out.removed.extend(spots(&a[ra]));
        out.added.extend(spots(&b[rb]));
    }
    out
}
