// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! The bundled fonts new text is set in, and which of them stands in for
//! a font a PDF names (font_guess.py / font_library.py in the Python app).

use super::{Res, e};
use mupdf::Font;
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::path::{Path, PathBuf};

/// Family, folder, then regular / bold / italic / bold italic.
const FAMILIES: &[(&str, &str, [&str; 4])] = &[
    ("Sans", "liberation", ["LiberationSans-Regular.ttf", "LiberationSans-Bold.ttf", "LiberationSans-Italic.ttf", "LiberationSans-BoldItalic.ttf"]),
    ("Serif", "liberation", ["LiberationSerif-Regular.ttf", "LiberationSerif-Bold.ttf", "LiberationSerif-Italic.ttf", "LiberationSerif-BoldItalic.ttf"]),
    ("Mono", "liberation", ["LiberationMono-Regular.ttf", "LiberationMono-Bold.ttf", "LiberationMono-Italic.ttf", "LiberationMono-BoldItalic.ttf"]),
    ("Carlito", "carlito", ["Carlito-Regular.ttf", "Carlito-Bold.ttf", "Carlito-Italic.ttf", "Carlito-BoldItalic.ttf"]),
    ("Caladea", "caladea", ["Caladea-Regular.ttf", "Caladea-Bold.ttf", "Caladea-Italic.ttf", "Caladea-BoldItalic.ttf"]),
    ("Computer Modern", "cmu", ["cmunrm.otf", "cmunbx.otf", "cmunti.otf", "cmunbi.otf"]),
    ("Pagella", "tex-gyre", ["texgyrepagella-regular.otf", "texgyrepagella-bold.otf", "texgyrepagella-italic.otf", "texgyrepagella-bolditalic.otf"]),
    ("Bonum", "tex-gyre", ["texgyrebonum-regular.otf", "texgyrebonum-bold.otf", "texgyrebonum-italic.otf", "texgyrebonum-bolditalic.otf"]),
    ("Schola", "tex-gyre", ["texgyreschola-regular.otf", "texgyreschola-bold.otf", "texgyreschola-italic.otf", "texgyreschola-bolditalic.otf"]),
];

/// Tried for a character the chosen font lacks (CJK, Arabic, symbols).
const FALLBACKS: &[&str] = &[
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/Library/Fonts/Arial Unicode.ttf",
    "C:\\Windows\\Fonts\\seguisym.ttf",
    "C:\\Windows\\Fonts\\malgun.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
];

pub fn file(dir: &Path, family: &str, bold: bool, italic: bool) -> PathBuf {
    let f = FAMILIES.iter().find(|f| f.0 == family).unwrap_or(&FAMILIES[0]);
    dir.join(f.1).join(f.2[bold as usize + 2 * italic as usize])
}

/// The bundled family closest to a PDF font's name.
pub fn family_for(name: &str, serif: bool, mono: bool) -> &'static str {
    let n = name.split('+').next_back().unwrap_or(name).to_ascii_lowercase().replace([' ', '-', '_'], "");
    let has = |keys: &[&str]| keys.iter().any(|k| n.contains(k));
    if has(&["courier", "mono", "consol", "menlo", "typewriter"]) || n.starts_with("cmtt") {
        "Mono"
    } else if has(&["calibri", "carlito"]) {
        "Carlito"
    } else if has(&["cambria", "caladea"]) {
        "Caladea"
    } else if has(&["latinmodern", "lmroman", "cmun", "sfrm"]) || ["cmr", "cmb", "cmti", "cmsl", "cmcsc"].iter().any(|k| n.starts_with(k)) {
        "Computer Modern"
    } else if has(&["palatino", "pagella", "bookantiqua"]) {
        "Pagella"
    } else if has(&["bookman", "bonum"]) {
        "Bonum"
    } else if has(&["schoolbook", "schola"]) {
        "Schola"
    } else if has(&["arial", "helvet", "sans", "verdana", "tahoma", "segoe", "aptos", "roboto", "inter"]) {
        "Sans"
    } else if has(&["times", "serif", "georgia", "garamond", "roman", "minion", "nimbusrom", "stix", "libertin"]) {
        "Serif"
    } else if mono {
        "Mono"
    } else if serif {
        "Serif"
    } else {
        "Sans"
    }
}

pub struct Face {
    pub name: String,
    pub data: Vec<u8>,
    pub font: Font,
}

impl Face {
    /// Read once, then kept: a page of text asks for the same few again and again.
    fn load(path: &Path) -> Res<Rc<Face>> {
        thread_local!(static KEPT: RefCell<HashMap<PathBuf, Rc<Face>>> = RefCell::default());
        if let Some(f) = KEPT.with_borrow(|k| k.get(path).cloned()) {
            return Ok(f);
        }
        let data = std::fs::read(path).map_err(|x| format!("The font {} is missing: {x}", path.display()))?;
        let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or("font").replace(' ', "");
        let font = Font::from_bytes(&name, &data).map_err(e)?;
        let face = Rc::new(Face { name, data, font });
        KEPT.with_borrow_mut(|k| k.insert(path.into(), face.clone()));
        Ok(face)
    }

    fn glyph(&self, c: char) -> i32 {
        self.font.encode_character(c as i32).unwrap_or(0)
    }
}

/// A run's glyphs with the face each comes from and its advance (per em).
pub struct Shaped {
    pub faces: Vec<Rc<Face>>,
    pub glyphs: Vec<(usize, i32, f32, char)>,
}

/// How many of the letters the family has itself, without a stand-in.
pub fn covered(dir: &Path, family: &str, text: &str) -> Res<(usize, usize)> {
    let f = Face::load(&file(dir, family, false, false))?;
    let all = text.chars().filter(|c| !c.is_whitespace());
    Ok((all.clone().filter(|&c| f.glyph(c) > 0).count(), all.count()))
}

pub fn shape(dir: &Path, family: &str, bold: bool, italic: bool, text: &str) -> Res<Shaped> {
    let mut faces = vec![Face::load(&file(dir, family, bold, italic))?];
    let mut rest = std::iter::once(file(dir, "Sans", bold, italic)).chain(FALLBACKS.iter().map(PathBuf::from));
    let mut glyphs = Vec::new();
    for c in text.chars() {
        let c = if c == '\t' || c == '\u{a0}' { ' ' } else { c };
        if c.is_control() {
            continue;
        }
        let (k, g) = loop {
            if let Some(hit) = faces.iter().enumerate().map(|(k, f)| (k, f.glyph(c))).find(|h| h.1 > 0) {
                break hit;
            }
            match rest.next() {
                Some(p) if p.exists() => faces.push(Face::load(&p)?),
                Some(_) => {}
                None => return Err(format!("None of the fonts here has the character “{c}”.")),
            }
        };
        let adv = faces[k].font.advance_glyph(g).map_err(e)?;
        glyphs.push((k, g, adv, c));
    }
    Ok(Shaped { faces, glyphs })
}
