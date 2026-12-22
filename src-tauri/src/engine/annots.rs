// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! Annotations: real PDF annotations, so every other reader shows them and
//! they stay editable after a save.

use super::text::{quad_rect, rect4};
use super::{Doc, Res, e};
use mupdf::color::AnnotationColor;
use mupdf::pdf::{AnnotationTextAlign, LineEndingStyle, PdfAnnotation, PdfAnnotationType as T, PdfPage, PdfRedactOptions};
use mupdf::{Point, Quad, Rect};
use serde::{Deserialize, Serialize};

pub type Rgb = [f32; 3];

#[derive(Serialize, Clone, Debug)]
pub struct Annot {
    pub id: i32,
    pub kind: String,
    pub rect: [f32; 4],
    pub color: Option<Rgb>,
    pub fill: Option<Rgb>,
    pub width: f32,
    pub opacity: f32,
    pub text: String,
    pub author: String,
    pub size: f32,
}

/// What a drawing tool makes. Points and boxes are page points.
#[derive(Deserialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NewAnnot {
    Highlight { rects: Vec<[f32; 4]> },
    Underline { rects: Vec<[f32; 4]> },
    Strikeout { rects: Vec<[f32; 4]> },
    Squiggly { rects: Vec<[f32; 4]> },
    Ink { strokes: Vec<Vec<[f32; 2]>> },
    Line { from: [f32; 2], to: [f32; 2] },
    Arrow { from: [f32; 2], to: [f32; 2] },
    Rect { rect: [f32; 4] },
    Ellipse { rect: [f32; 4] },
    Polygon { points: Vec<[f32; 2]> },
    Text { rect: [f32; 4], text: String },
    Note { at: [f32; 2], text: String },
    Stamp { rect: [f32; 4], name: String },
    Redact { rects: Vec<[f32; 4]> },
}

#[derive(Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Style {
    pub color: Rgb,
    pub fill: Option<Rgb>,
    pub width: f32,
    pub opacity: f32,
    pub size: f32,
    pub font: String,
    pub align: String,
    pub author: String,
}

impl Default for Style {
    fn default() -> Self {
        Style { color: [0.0; 3], fill: None, width: 1.5, opacity: 1.0, size: 12.0, font: "Helv".into(), align: "left".into(), author: String::new() }
    }
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Patch {
    /// Moves (and, for boxes, resizes) to this rectangle.
    pub rect: Option<[f32; 4]>,
    pub color: Option<Rgb>,
    pub fill: Option<Rgb>,
    pub no_fill: bool,
    pub width: Option<f32>,
    pub opacity: Option<f32>,
    pub text: Option<String>,
    pub size: Option<f32>,
}

pub fn rgb(c: Rgb) -> AnnotationColor {
    AnnotationColor::Rgb { red: c[0], green: c[1], blue: c[2] }
}

fn to_rgb(c: AnnotationColor) -> Rgb {
    match c {
        AnnotationColor::Gray(g) => [g, g, g],
        AnnotationColor::Rgb { red, green, blue } => [red, green, blue],
        AnnotationColor::Cmyk { cyan, magenta, yellow, key } => [(1.0 - cyan) * (1.0 - key), (1.0 - magenta) * (1.0 - key), (1.0 - yellow) * (1.0 - key)],
    }
}

pub fn norm(r: [f32; 4]) -> Rect {
    Rect::new(r[0].min(r[2]), r[1].min(r[3]), r[0].max(r[2]), r[1].max(r[3]))
}

fn quads(rects: &[[f32; 4]]) -> Vec<Quad> {
    rects.iter().map(|r| norm(*r).quad()).collect()
}

fn pt(p: &[f32; 2]) -> Point {
    Point::new(p[0], p[1])
}

fn kind_name(t: T) -> &'static str {
    match t {
        T::Text => "note",
        T::FreeText => "text",
        T::Line => "line",
        T::Square => "rect",
        T::Circle => "ellipse",
        T::Polygon => "polygon",
        T::PolyLine => "polyline",
        T::Highlight => "highlight",
        T::Underline => "underline",
        T::Squiggly => "squiggly",
        T::StrikeOut => "strikeout",
        T::Redact => "redact",
        T::Stamp => "stamp",
        T::Ink => "ink",
        T::Caret => "caret",
        T::FileAttachment => "file",
        _ => "other",
    }
}

fn find(page: &PdfPage, id: i32) -> Res<PdfAnnotation> {
    page.annotations()
        .find(|a| a.xref().ok() == Some(id))
        .ok_or_else(|| "That annotation is no longer there.".into())
}

impl Doc {
    pub fn annots(&self, n: usize) -> Res<Vec<Annot>> {
        let page = self.page(n)?;
        let mut out = Vec::new();
        for a in page.annotations() {
            let Ok(t) = a.r#type() else { continue };
            if matches!(t, T::Link | T::Popup | T::Widget) {
                continue;
            }
            let Ok(b) = a.bounds() else { continue };
            let da = a.default_appearance().ok().flatten();
            let mut color = a.color().ok().flatten().map(to_rgb);
            if t == T::FreeText {
                color = da.as_ref().and_then(|d| d.color).map(to_rgb).or(Some([0.0; 3]));
            }
            out.push(Annot {
                id: a.xref().map_err(e)?,
                kind: kind_name(t).into(),
                rect: rect4(b),
                color,
                fill: a.interior_color().ok().flatten().map(to_rgb),
                width: a.border_width().unwrap_or(1.0),
                opacity: a.opacity().unwrap_or(1.0),
                text: a.contents().ok().flatten().unwrap_or("").into(),
                author: a.author().ok().flatten().unwrap_or("").into(),
                size: da.map_or(12.0, |d| d.size),
            });
        }
        Ok(out)
    }

    pub fn add_annot(&mut self, n: usize, new: &NewAnnot, s: &Style) -> Res<i32> {
        let mut page = self.page(n)?;
        let mut a = match new {
            NewAnnot::Highlight { rects } => page.add_highlight_annotation(quads(rects)),
            NewAnnot::Underline { rects } => page.add_underline_annotation(quads(rects)),
            NewAnnot::Strikeout { rects } => page.add_strikeout_annotation(quads(rects)),
            NewAnnot::Squiggly { rects } => page.add_squiggly_annotation(quads(rects)),
            NewAnnot::Ink { strokes } => page.add_ink_annotation(strokes.iter().map(|k| k.iter().map(pt).collect::<Vec<_>>())),
            NewAnnot::Line { from, to } | NewAnnot::Arrow { from, to } => page.add_line_annotation(pt(from), pt(to)),
            NewAnnot::Rect { rect } => page.add_rect_annotation(norm(*rect)),
            NewAnnot::Ellipse { rect } => page.add_circle_annotation(norm(*rect)),
            NewAnnot::Polygon { points } => page.add_polygon_annotation(points.iter().map(pt)),
            NewAnnot::Text { rect, text } => page.add_free_text_annotation(norm(*rect), text),
            NewAnnot::Note { at, text } => page.add_text_annotation(Rect::new(at[0], at[1], at[0] + 20.0, at[1] + 20.0), text),
            NewAnnot::Stamp { rect, name } => page.add_stamp_annotation(norm(*rect), name),
            NewAnnot::Redact { rects } => page.add_redact_annotation(quads(rects)),
        }
        .map_err(e)?;
        match new {
            NewAnnot::Text { .. } => {
                a.set_default_appearance(&s.font, s.size, Some(rgb(s.color))).map_err(e)?;
                a.set_border_width(0.0).map_err(e)?;
                if let Some(f) = s.fill {
                    a.set_color(rgb(f)).map_err(e)?;
                }
                let q = match s.align.as_str() {
                    "center" => AnnotationTextAlign::Center,
                    "right" => AnnotationTextAlign::Right,
                    _ => AnnotationTextAlign::Left,
                };
                a.set_quadding(q).map_err(e)?;
            }
            NewAnnot::Redact { .. } => {}
            _ => a.set_color(rgb(s.color)).map_err(e)?,
        }
        match new {
            NewAnnot::Ink { .. } | NewAnnot::Line { .. } => a.set_border_width(s.width).map_err(e)?,
            NewAnnot::Arrow { .. } => {
                a.set_border_width(s.width).map_err(e)?;
                a.set_interior_color(rgb(s.color)).map_err(e)?;
                a.set_line_ending_styles(LineEndingStyle::None, LineEndingStyle::ClosedArrow).map_err(e)?;
            }
            NewAnnot::Rect { .. } | NewAnnot::Ellipse { .. } | NewAnnot::Polygon { .. } => {
                a.set_border_width(s.width).map_err(e)?;
                if let Some(f) = s.fill {
                    a.set_interior_color(rgb(f)).map_err(e)?;
                }
            }
            _ => {}
        }
        if s.opacity < 1.0 && !matches!(new, NewAnnot::Redact { .. }) {
            a.set_opacity(s.opacity.max(0.05)).map_err(e)?;
        }
        if !s.author.is_empty() {
            a.set_author(&s.author).map_err(e)?;
        }
        a.update().map_err(e)?;
        a.xref().map_err(e)
    }

    pub fn patch_annot(&mut self, n: usize, id: i32, p: &Patch) -> Res<()> {
        let page = self.page(n)?;
        let mut a = find(&page, id)?;
        let t = a.r#type().map_err(e)?;
        if let Some(r) = p.rect {
            move_to(&mut a, t, norm(r))?;
        }
        if t == T::FreeText {
            if p.color.is_some() || p.size.is_some() {
                let da = a.default_appearance().ok().flatten();
                let font = da.as_ref().map_or("Helv".into(), |d| d.font_name.clone());
                let size = p.size.unwrap_or(da.as_ref().map_or(12.0, |d| d.size));
                let c = p.color.map(rgb).or(da.and_then(|d| d.color));
                a.set_default_appearance(&font, size, c).map_err(e)?;
            }
            if let Some(f) = p.fill {
                a.set_color(rgb(f)).map_err(e)?;
            }
        } else {
            if let Some(c) = p.color {
                a.set_color(rgb(c)).map_err(e)?;
                if t == T::Line {
                    a.set_interior_color(rgb(c)).map_err(e)?;
                }
            }
            if matches!(t, T::Square | T::Circle | T::Polygon) {
                if let Some(f) = p.fill {
                    a.set_interior_color(rgb(f)).map_err(e)?;
                }
            }
        }
        if p.no_fill {
            a.object().dict_delete(if t == T::FreeText { "C" } else { "IC" }).map_err(e)?;
        }
        if let Some(w) = p.width {
            if matches!(t, T::Ink | T::Line | T::Square | T::Circle | T::Polygon | T::PolyLine) {
                a.set_border_width(w).map_err(e)?;
            }
        }
        if let Some(o) = p.opacity {
            a.set_opacity(o.clamp(0.05, 1.0)).map_err(e)?;
        }
        if let Some(text) = &p.text {
            a.set_contents(text).map_err(e)?;
        }
        a.update().map_err(e)?;
        Ok(())
    }

    pub fn delete_annot(&mut self, n: usize, id: i32) -> Res<()> {
        let mut page = self.page(n)?;
        let a = find(&page, id)?;
        page.delete_annotation(a).map_err(e)
    }

    /// Removes for good what the redaction marks cover, on every page.
    pub fn apply_redactions(&mut self) -> Res<usize> {
        let mut done = 0;
        for n in 0..self.count()? {
            let mut page = self.page(n)?;
            let marks = page.annotations().filter(|a| matches!(a.r#type(), Ok(T::Redact))).count();
            if marks > 0 {
                let o = PdfRedactOptions { black_boxes: true, ..PdfRedactOptions::pymupdf_default() };
                page.redact_with_options(o).map_err(e)?;
                done += marks;
            }
        }
        Ok(done)
    }

    /// Makes annotations (and form fields) part of the page.
    pub fn flatten(&mut self, annots: bool, widgets: bool) -> Res<()> {
        self.pdf.bake(annots, widgets).map_err(e)
    }
}

/// Each kind keeps its geometry in its own entry: the points are carried
/// from the old box to the new one.
fn move_to(a: &mut PdfAnnotation, t: T, to: Rect) -> Res<()> {
    let from = a.bounds().map_err(e)?;
    let sx = if from.width() > 0.5 { to.width() / from.width() } else { 1.0 };
    let sy = if from.height() > 0.5 { to.height() / from.height() } else { 1.0 };
    let map = |p: Point| Point::new(to.x0 + (p.x - from.x0) * sx, to.y0 + (p.y - from.y0) * sy);
    match t {
        T::Ink => {
            let ink = a.ink_list().map_err(e)?;
            a.set_ink_list(ink.into_iter().map(|s| s.into_iter().map(map).collect::<Vec<_>>())).map_err(e)
        }
        T::Line => {
            let (p, q) = a.line().map_err(e)?;
            a.set_line(map(p), map(q)).map_err(e)
        }
        T::Polygon | T::PolyLine => {
            let v = a.vertices().map_err(e)?;
            a.set_vertices(v.into_iter().map(map)).map_err(e)
        }
        T::Highlight | T::Underline | T::Squiggly | T::StrikeOut | T::Redact => {
            let q = a.quad_points().map_err(e)?;
            if q.is_empty() {
                return a.set_rect(to).map_err(e);
            }
            let moved: Vec<Quad> = q
                .iter()
                .map(|q| {
                    let r = quad_rect(q);
                    let (p0, p1) = (map(Point::new(r[0], r[1])), map(Point::new(r[2], r[3])));
                    Rect::new(p0.x, p0.y, p1.x, p1.y).quad()
                })
                .collect();
            a.set_quad_points(moved).map_err(e)
        }
        _ => a.set_rect(to).map_err(e),
    }
}
