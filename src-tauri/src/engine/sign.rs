// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! Certificate signatures in a PDF: signing it, and checking those it has.
//! A signature covers the bytes of the file, so it is added after them
//! (incrementally) and signs everything but the place it is kept in.

use super::annots::norm;
use super::crypto::{self, Identity};
use super::edit::TextRun;
use super::text::rect4;
use super::{Doc, Res, e, open_bytes};
use mupdf::pdf::{PdfDocument, PdfObject, PdfWriteOptions};
use mupdf::{Buffer, Size};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Arc;

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Signing {
    pub certificate: String,
    pub password: String,
    pub reason: String,
    pub location: String,
    pub contact: String,
    /// The day and time as the person reads them, for the page.
    pub when: String,
    /// An empty signature field of the document to sign in.
    pub field: Option<i32>,
    pub page: usize,
    /// Where it shows on the page; none for a signature that does not.
    pub rect: Option<[f32; 4]>,
    /// The drawn signature: strokes in a box 1 wide.
    pub strokes: Vec<Vec<[f32; 2]>>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Signature {
    pub name: String,
    pub issuer: String,
    /// The certificate vouches for itself.
    pub self_made: bool,
    /// The certificate was out of its dates when it signed.
    pub out_of_date: bool,
    /// Seconds since 1970.
    pub when: Option<u64>,
    pub reason: String,
    pub location: String,
    /// good; added (good, but the file grew after it); changed; unknown.
    pub state: &'static str,
}

const LENGTHS: [&str; 3] = ["2000000001", "2000000002", "2000000003"];

fn get(o: &PdfObject, key: &str) -> Option<PdfObject> {
    o.get_dict(key).ok().flatten().filter(|v| !v.is_null().unwrap_or(true))
}

fn string(o: &PdfObject, key: &str) -> String {
    get(o, key).and_then(|v| v.as_string().ok()).unwrap_or_default()
}

fn named(o: &PdfObject, key: &str) -> String {
    get(o, key).and_then(|v| v.as_name().ok()).map(|v| String::from_utf8_lossy(&v).into()).unwrap_or_default()
}

/// Every field with a name of its own, down the tree.
fn fields(pdf: &PdfDocument) -> Vec<PdfObject> {
    fn walk(list: &PdfObject, deep: usize, out: &mut Vec<PdfObject>) {
        for i in 0..list.len().unwrap_or(0).min(20_000) {
            let Ok(Some(f)) = list.get_array(i as i32) else { continue };
            if let Some(kids) = get(&f, "Kids").filter(|_| deep < 16) {
                walk(&kids, deep + 1, out);
            }
            out.push(f);
        }
    }
    let mut out = Vec::new();
    let form = pdf.trailer().ok().and_then(|t| get(&t, "Root")).and_then(|r| get(&r, "AcroForm"));
    if let Some(list) = form.and_then(|f| get(&f, "Fields")) {
        walk(&list, 0, &mut out);
    }
    out
}

fn find(all: &[u8], what: &[u8], from: usize) -> Option<usize> {
    all.get(from..)?.windows(what.len()).position(|w| w == what).map(|i| i + from)
}

fn unhex(s: &[u8]) -> Option<Vec<u8>> {
    let d: Vec<u8> = s.iter().filter(|c| !c.is_ascii_whitespace()).map(|c| (*c as char).to_digit(16).map(|v| v as u8)).collect::<Option<_>>()?;
    Some(d.chunks(2).map(|p| p[0] << 4 | p.get(1).unwrap_or(&0)).collect())
}

fn judge(v: &PdfObject, file: &[u8]) -> Signature {
    let mut s = Signature {
        name: string(v, "Name"),
        issuer: String::new(),
        self_made: false,
        out_of_date: false,
        when: None,
        reason: string(v, "Reason"),
        location: string(v, "Location"),
        state: "changed",
    };
    let range: Vec<usize> = get(v, "ByteRange")
        .map(|r| (0..r.len().unwrap_or(0)).filter_map(|i| r.get_array(i as i32).ok()??.as_int().ok()?.try_into().ok()).collect())
        .unwrap_or_default();
    let kept = get(v, "Contents").and_then(|c| c.as_bytes().ok()).unwrap_or_default();
    // The bytes signed, and between them the signature and nothing else:
    // otherwise something could hide in the gap.
    let parts = match range[..] {
        [0, a, b, n] if a < b && b.checked_add(n).is_some_and(|end| end <= file.len()) => {
            let gap = &file[a..b];
            let whole = gap.len() > 2 && gap[0] == b'<' && gap[gap.len() - 1] == b'>' && unhex(&gap[1..gap.len() - 1]).as_deref() == Some(&kept[..]);
            whole.then(|| ([&file[..a], &file[b..b + n]], b + n))
        }
        _ => None,
    };
    let filter = named(v, "SubFilter");
    let inside = filter == "adbe.pkcs7.sha1";
    let known = inside || filter == "adbe.pkcs7.detached" || filter == "ETSI.CAdES.detached";
    let c = crypto::check(&kept, parts.as_ref().map_or(&[], |p| &p.0), inside);
    if !c.name.is_empty() {
        s.name = c.name;
    }
    s.issuer = c.issuer;
    s.self_made = c.self_made;
    s.when = c.when.or_else(|| seconds(&string(v, "M")));
    s.out_of_date = c.until > 0 && s.when.is_some_and(|w| w < c.from || w > c.until);
    if let Some((_, end)) = parts {
        let rest = file[end..].iter().any(|b| !b.is_ascii_whitespace());
        s.state = match c.holds {
            _ if !known => "unknown",
            None => "unknown",
            Some(false) => "changed",
            Some(true) if rest => "added",
            Some(true) => "good",
        };
    }
    s
}

/// How many signatures it has, whether they hold or not.
pub fn count(pdf: &PdfDocument) -> usize {
    fields(pdf).iter().filter(|f| named(f, "FT") == "Sig" && get(f, "V").is_some_and(|v| get(&v, "ByteRange").is_some())).count()
}

/// The signatures of a document whose file is these bytes.
pub fn judge_all(pdf: &PdfDocument, file: &[u8]) -> Vec<Signature> {
    let mut all: Vec<(i32, Signature)> = Vec::new();
    for f in fields(pdf) {
        if named(&f, "FT") != "Sig" {
            continue;
        }
        let Some(v) = get(&f, "V").filter(|v| get(v, "ByteRange").is_some()) else { continue };
        let end = get(&v, "ByteRange").and_then(|r| r.get_array(2).ok().flatten()).and_then(|n| n.as_int().ok()).unwrap_or(0);
        all.push((end, judge(&v, file)));
    }
    // In the order they were made.
    all.sort_by_key(|s| s.0);
    all.into_iter().map(|s| s.1).collect()
}

impl Doc {
    pub fn signatures(&self) -> Res<Vec<Signature>> {
        match self.as_signed() {
            Some(b) => Ok(judge_all(&self.pdf, &b)),
            // Changed since it was signed, whatever a new file would say.
            None => Ok(judge_all(&self.pdf, &[])),
        }
    }

    /// The document as a new file with a signature in it.
    pub fn sign(&self, s: &Signing, who: &Identity, fonts: &Path) -> Res<Vec<u8>> {
        // A signed file goes on as it is: written anew, the signatures in
        // it would no longer hold.
        let base: Arc<Vec<u8>> = match self.as_signed() {
            Some(b) => b,
            None => self.bytes()?,
        };
        let mut pdf = open_bytes(&base, &self.password)?;
        if !pdf.can_be_saved_incrementally() {
            return Err("This PDF is damaged, so it cannot take another signature. Save it under a new name first.".into());
        }
        let mut root = get(&pdf.trailer().map_err(e)?, "Root").ok_or("This PDF has no contents to sign")?;
        let certified = get(&root, "Perms").and_then(|p| get(&p, "DocMDP")).and_then(|d| get(&d, "Reference")).and_then(|r| r.get_array(0).ok().flatten());
        if certified.and_then(|r| get(&r, "TransformParams")).and_then(|p| get(&p, "P")).and_then(|p| p.as_int().ok()) == Some(1) && self.as_signed().is_some() {
            return Err("Whoever certified this PDF allows no changes to it, not even another signature.".into());
        }

        let mut v = pdf.new_object_from_str(&format!(
            "<</Type/Sig/Filter/Adobe.PPKLite/SubFilter/adbe.pkcs7.detached/ByteRange[0 {} {} {}]/Contents<{}>/Prop_Build<</App<</Name/kPDF>>>>>>",
            LENGTHS[0], LENGTHS[1], LENGTHS[2], "AA".repeat(who.room())
        )).map_err(e)?;
        v.dict_put("M", pdf.new_string(&pdf_date()?).map_err(e)?).map_err(e)?;
        for (key, text) in [("Name", &who.name()), ("Reason", &s.reason), ("Location", &s.location), ("ContactInfo", &s.contact)] {
            if !text.trim().is_empty() {
                v.dict_put(key, pdf.new_string(text.trim()).map_err(e)?).map_err(e)?;
            }
        }
        let v = pdf.add_object(&v).map_err(e)?;

        let all = fields(&pdf);
        let (mut field, page, rect) = match s.field {
            Some(id) => {
                let f = all.iter().find(|f| f.as_indirect().ok() == Some(id)).ok_or("That signature field is no longer there.")?.clone();
                if get(&f, "V").is_some() {
                    return Err("That field is signed already.".into());
                }
                let rect = self.fields(s.page)?.into_iter().find(|x| x.id == id).map(|x| x.rect);
                (f, s.page, rect)
            }
            None => {
                let taken: Vec<String> = all.iter().map(|f| string(f, "T")).collect();
                let name = (1..).map(|n| format!("Signature{n}")).find(|n| !taken.contains(n)).unwrap_or_default();
                let page = pdf.load_pdf_page(s.page as i32).map_err(e)?;
                let mut on = page.object();
                let mut f = pdf.new_object_from_str("<</Type/Annot/Subtype/Widget/FT/Sig/F 132>>").map_err(e)?;
                f.dict_put("T", pdf.new_string(&name).map_err(e)?).map_err(e)?;
                f.dict_put("P", on.clone()).map_err(e)?;
                let r = match s.rect {
                    Some(r) => rect4(norm(r).transform(&page.ctm().map_err(e)?.invert().ok_or("This page's layout cannot be written to")?)),
                    None => [0.0; 4],
                };
                f.dict_put("Rect", pdf.new_object_from_str(&format!("[{:.3} {:.3} {:.3} {:.3}]", r[0], r[1], r[2], r[3])).map_err(e)?).map_err(e)?;
                let f = pdf.add_object(&f).map_err(e)?;
                push(&pdf, &mut on, "Annots", &f)?;
                let mut form = match get(&root, "AcroForm") {
                    Some(a) => a,
                    None => {
                        let a = pdf.new_dict().map_err(e)?;
                        let a = pdf.add_object(&a).map_err(e)?;
                        root.dict_put("AcroForm", a.clone()).map_err(e)?;
                        a
                    }
                };
                push(&pdf, &mut form, "Fields", &f)?;
                (f, s.page, s.rect)
            }
        };
        field.dict_put("V", v).map_err(e)?;
        // Tells other apps that this file must only be added to.
        let mut form = get(&root, "AcroForm").ok_or("This PDF's form is damaged")?;
        form.dict_put("SigFlags", pdf.new_int(3).map_err(e)?).map_err(e)?;
        if let Some(r) = rect.map(|r| rect4(norm(r))).filter(|r| r[2] - r[0] > 1.0 && r[3] - r[1] > 1.0) {
            let look = self.face(&mut pdf, page, [r[2] - r[0], r[3] - r[1]], s, who, fonts)?;
            let mut ap = pdf.new_dict().map_err(e)?;
            ap.dict_put("N", look).map_err(e)?;
            field.dict_put("AP", ap).map_err(e)?;
        }

        let mut out = Vec::new();
        let mut o = PdfWriteOptions::default();
        o.set_incremental(true).set_encryption(mupdf::pdf::Encryption::Keep);
        pdf.write_to_with_options(&mut out, o).map_err(e)?;
        if !out.starts_with(&base) {
            return Err("This PDF could not be signed without changing it.".into());
        }
        // Which bytes are signed is known only now.
        let lost = "The signature could not be put in this PDF.";
        let range = find(&out, LENGTHS[0].as_bytes(), base.len()).ok_or(lost)?;
        let a = find(&out, format!("<{}", "AA".repeat(64)).as_bytes(), base.len()).or_else(|| find(&out, format!("<{}", "aa".repeat(64)).as_bytes(), base.len())).ok_or(lost)?;
        let b = find(&out, b">", a).ok_or(lost)? + 1;
        if b - a != who.room() * 2 + 2 || out.len() > 2_000_000_000 {
            return Err(lost.into());
        }
        let total = out.len();
        let mut at = range;
        for (mark, n) in LENGTHS.iter().zip([a, b, total - b]) {
            at = find(&out, mark.as_bytes(), at).filter(|p| *p < range + 60).ok_or(lost)?;
            out[at..at + 10].copy_from_slice(format!("{n:<10}").as_bytes());
        }
        let signed = who.sign(&who.hash().of(&[&out[..a], &out[b..]]))?;
        if signed.len() > who.room() {
            return Err(lost.into());
        }
        let hex: String = signed.iter().map(|b| format!("{b:02x}")).collect();
        out[a + 1..b - 1].fill(b'0');
        out[a + 1..a + 1 + hex.len()].copy_from_slice(hex.as_bytes());

        // Nothing is written that does not check out.
        let again = open_bytes(&out, &self.password)?;
        let good = judge_all(&again, &out);
        if good.last().map(|g| g.state) != Some("good") || again.page_count().map_err(e)? != self.pdf.page_count().map_err(e)? {
            return Err("The signature did not pass kPDF's own check, so nothing was written.".into());
        }
        Ok(out)
    }

    /// What the signature looks like: the drawn one, the name and the rest.
    fn face(&self, pdf: &mut PdfDocument, page: usize, [w, h]: [f32; 2], s: &Signing, who: &Identity, fonts: &Path) -> Res<PdfObject> {
        let pad = (h * 0.08).clamp(1.0, 5.0);
        let drawn = if s.strokes.is_empty() { 0.0 } else { (w - 2.0 * pad) * 0.42 };
        let mut lines = vec![(who.name(), true), (if s.when.is_empty() { "Digitally signed".into() } else { format!("Digitally signed {}", s.when) }, false)];
        lines.extend([&s.reason, &s.location].into_iter().filter(|t| !t.trim().is_empty()).map(|t| (t.trim().to_string(), false)));
        let room = w - 2.0 * pad - if drawn > 0.0 { drawn + pad } else { 0.0 };
        let size = ((h - 2.0 * pad) / (lines.len() as f32 * 1.25 + 0.3)).min(12.0);
        let mut y = (h - size * 1.25 * lines.len() as f32) / 2.0 + size * 0.95;
        let mut runs = Vec::new();
        for (text, bold) in lines {
            let mut r = TextRun { text, bold, size: if bold { size * 1.1 } else { size * 0.9 }, x: w - pad - room, y, color: [0.1, 0.12, 0.2], ..TextRun::default() };
            let wide = r.width(fonts)?;
            if wide > room {
                r.size *= room / wide;
            }
            y += size * 1.25;
            runs.push(r);
        }
        let mut ink = format!("q 0.55 0.6 0.72 RG 0.6 w 0.3 0.3 {:.3} {:.3} re S Q\n", w - 0.6, h - 0.6);
        if drawn > 0.0 {
            let high = s.strokes.iter().flatten().map(|p| p[1]).fold(0.05, f32::max);
            let k = drawn.min((h - 2.0 * pad) / high);
            let top = (h + high * k) / 2.0;
            ink.push_str("q 0.05 0.1 0.45 RG 1.3 w 1 J 1 j\n");
            for line in s.strokes.iter().filter(|l| l.len() > 1) {
                for (i, p) in line.iter().enumerate() {
                    ink.push_str(&format!("{:.2} {:.2} {} ", pad + p[0] * k, top - p[1] * k, if i == 0 { "m" } else { "l" }));
                }
                ink.push_str("S\n");
            }
            ink.push_str("Q\n");
        }
        // Helvetica is in every PDF reader, and as wide as the bundled Sans it
        // was measured with. Other alphabets bring their font along.
        let plain = runs.iter().all(|r| r.text.chars().all(|c| matches!(c, ' '..='~' | '\u{a1}'..='\u{ff}')));
        let resources = if plain {
            for r in &runs {
                let hex: String = r.text.chars().map(|c| format!("{:02X}", c as u32)).collect();
                ink.push_str(&format!("BT 0.1 0.12 0.2 rg /{} {:.3} Tf {:.3} {:.3} Td <{hex}> Tj ET\n", if r.bold { "HeBo" } else { "Helv" }, r.size, r.x, h - r.y));
            }
            let font = |n: &str| format!("<</Type/Font/Subtype/Type1/BaseFont/{n}/Encoding/WinAnsiEncoding>>");
            Some(pdf.new_object_from_str(&format!("<</Font<</Helv {}/HeBo {}>>>>", font("Helvetica"), font("Helvetica-Bold"))).map_err(e)?)
        } else {
            // Set on a page of its own, whose contents are then taken.
            let mut own = Doc::new(PdfDocument::new(), None, String::new());
            let mut sheet = own.pdf.new_page(Size::new(w, h)).map_err(e)?;
            own.draw_text(&mut sheet, &runs, fonts)?;
            drop(sheet);
            let mut small = Vec::new();
            let mut o = PdfWriteOptions::default();
            o.set_compress(true).set_compress_fonts(true);
            own.pdf.write_to_with_options(&mut small, o).map_err(e)?;
            let own = open_bytes(&small, "")?;
            let sheet = own.load_pdf_page(0).map_err(e)?.object();
            if let Some(c) = get(&sheet, "Contents") {
                let list = c.is_array().unwrap_or(false);
                for i in 0..if list { c.len().map_err(e)? } else { 1 } {
                    let part = if list { c.get_array(i as i32).map_err(e)?.ok_or("The signature could not be drawn")?.read_stream() } else { c.read_stream() };
                    ink.push_str(&String::from_utf8_lossy(&part.map_err(e)?));
                    ink.push('\n');
                }
            }
            get(&sheet, "Resources").map(|r| pdf.graft_object(&r)).transpose().map_err(e)?
        };
        // Upright on a turned page too.
        let turn = super::forms::inherited(&pdf.load_pdf_page(page as i32).map_err(e)?.object(), "Rotate").and_then(|r| r.as_int().ok()).unwrap_or(0).rem_euclid(360);
        let m = match turn {
            90 => "0 1 -1 0 0 0",
            180 => "-1 0 0 -1 0 0",
            270 => "0 -1 1 0 0 0",
            _ => "1 0 0 1 0 0",
        };
        let mut form = pdf.new_object_from_str(&format!("<</Type/XObject/Subtype/Form/BBox[0 0 {w:.3} {h:.3}]/Matrix[{m}]>>")).map_err(e)?;
        if let Some(r) = resources {
            form.dict_put("Resources", r).map_err(e)?;
        }
        pdf.add_stream(&Buffer::from_bytes(ink.as_bytes()).map_err(e)?, Some(&form), false).map_err(e)
    }
}

/// Adds to a list in `o`, which may not have it yet.
fn push(pdf: &PdfDocument, o: &mut PdfObject, key: &str, item: &PdfObject) -> Res<()> {
    match get(o, key).filter(|l| l.is_array().unwrap_or(false)) {
        Some(mut l) => l.array_push(item.clone()).map_err(e),
        None => {
            let mut l = pdf.new_array().map_err(e)?;
            l.array_push(item.clone()).map_err(e)?;
            o.dict_put(key, l).map_err(e)
        }
    }
}

/// A PDF date (D:20261222143000+01'00') as seconds since 1970.
fn seconds(d: &str) -> Option<u64> {
    let d = d.strip_prefix("D:").unwrap_or(d);
    let n = |at: usize, len: usize, or: i64| d.get(at..at + len).map_or(Some(or), |t| t.parse::<i64>().ok());
    let day = cms::der::DateTime::new(n(0, 4, 0)? as u16, n(4, 2, 1)? as u8, n(6, 2, 1)? as u8, n(8, 2, 0)? as u8, n(10, 2, 0)? as u8, n(12, 2, 0)? as u8).ok()?;
    let zone = match d.as_bytes().get(14) {
        Some(b'+') => 1,
        Some(b'-') => -1,
        _ => 0,
    } * if d.len() >= 17 && zoned(d) { n(15, 2, 0)? * 3600 + n(18, 2, 0).unwrap_or(0) * 60 } else { 0 };
    u64::try_from(day.unix_duration().as_secs() as i64 - zone).ok()
}

fn zoned(d: &str) -> bool {
    matches!(d.as_bytes().get(14), Some(b'+' | b'-'))
}

fn pdf_date() -> Res<String> {
    let t = cms::der::DateTime::from_system_time(std::time::SystemTime::now()).map_err(e)?;
    Ok(format!("D:{:04}{:02}{:02}{:02}{:02}{:02}Z", t.year(), t.month(), t.day(), t.hour(), t.minutes(), t.seconds()))
}
