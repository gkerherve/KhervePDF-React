// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! Copying pages with what is on them. MuPDF's own page copy leaves out
//! annotations, web links and form fields; this brings them along.

use super::forms::inherited;
use super::{Res, e};
use mupdf::pdf::{InsertPdfOptions, InsertPosition, PageSelection, PdfDocument, PdfGraftMap, PdfObject};
use std::collections::{HashMap, HashSet};

/// What a field's widget may take from the fields above it.
const FIELD_KEYS: [&str; 8] = ["FT", "V", "DV", "Ff", "DA", "Opt", "MaxLen", "Q"];

fn get(o: &PdfObject, key: &str) -> Option<PdfObject> {
    o.get_dict(key).ok().flatten()
}

fn name_of(o: &PdfObject, key: &str) -> String {
    get(o, key).and_then(|v| v.as_name().ok()).and_then(|v| String::from_utf8(v).ok()).unwrap_or_default()
}

fn array(pdf: &PdfDocument, owner: &mut PdfObject, key: &str) -> Res<PdfObject> {
    if get(owner, key).is_none_or(|a| !a.is_array().unwrap_or(false)) {
        owner.dict_put(key, pdf.new_array().map_err(e)?).map_err(e)?;
    }
    get(owner, key).ok_or_else(|| "The PDF could not be changed.".into())
}

struct Copier<'a> {
    dst: &'a mut PdfDocument,
    src: &'a PdfDocument,
    map: PdfGraftMap,
    names: HashSet<String>,
    /// Fields with several widgets (radio buttons): theirs, then ours.
    groups: HashMap<i32, PdfObject>,
}

impl Copier<'_> {
    /// The document's form, made if there is none, able to draw what is copied.
    fn form(&mut self) -> Res<PdfObject> {
        let mut root = self.dst.catalog().map_err(e)?;
        if get(&root, "AcroForm").is_none() {
            let new = self.dst.new_dict().map_err(e)?;
            let new = self.dst.add_object(&new).map_err(e)?;
            root.dict_put("AcroForm", new).map_err(e)?;
        }
        let mut form = get(&root, "AcroForm").ok_or("The PDF could not be changed.")?;
        array(self.dst, &mut form, "Fields")?;
        let theirs = self.src.catalog().ok().and_then(|r| get(&r, "AcroForm"));
        if let Some(theirs) = theirs {
            for key in ["DA", "DR"] {
                if let (None, Some(v)) = (get(&form, key), get(&theirs, key)) {
                    form.dict_put(key, self.map.graft_object(&v).map_err(e)?).map_err(e)?;
                }
            }
            // Fonts the fields name and our form does not have yet.
            let fonts = |f: &PdfObject| get(f, "DR").and_then(|d| get(&d, "Font"));
            if let (Some(mut ours), Some(more)) = (fonts(&form), fonts(&theirs)) {
                for i in 0..more.dict_len().map_err(e)? as i32 {
                    let (Some(k), Some(v)) = (more.get_dict_key(i).map_err(e)?, more.get_dict_val(i).map_err(e)?) else { continue };
                    let k = String::from_utf8(k.as_name().map_err(e)?).unwrap_or_default();
                    if !k.is_empty() && get(&ours, &k).is_none() {
                        ours.dict_put(k.as_str(), self.map.graft_object(&v).map_err(e)?).map_err(e)?;
                    }
                }
            }
        }
        Ok(form)
    }

    /// Two fields of one name would share one answer.
    fn free_name(&mut self, field: &PdfObject) -> String {
        let mut parts = vec![];
        let mut at = Some(field.clone());
        for _ in 0..16 {
            let Some(o) = at else { break };
            if let Some(t) = get(&o, "T").and_then(|t| t.as_string().ok()) {
                parts.insert(0, t);
            }
            at = get(&o, "Parent");
        }
        let base = parts.join("_").replace('.', "_");
        let mut name = base.clone();
        let mut k = 2;
        while !self.names.insert(name.clone()) {
            name = format!("{base} {k}");
            k += 1;
        }
        name
    }

    fn fill(&mut self, to: &mut PdfObject, field: &PdfObject) -> Res<()> {
        let signed = inherited(field, "FT").and_then(|t| t.as_name().ok()).is_some_and(|t| t == b"Sig");
        for key in FIELD_KEYS {
            if signed && key == "V" {
                // A signature signs one file; in another it is only wrong.
                to.dict_delete("V").map_err(e)?;
            } else if let Some(v) = inherited(field, key) {
                to.dict_put(key, self.map.graft_object(&v).map_err(e)?).map_err(e)?;
            }
        }
        let name = self.free_name(field);
        to.dict_put("T", PdfObject::new_string(&name).map_err(e)?).map_err(e)
    }

    fn widget(&mut self, old: &PdfObject, new: &mut PdfObject) -> Res<()> {
        let mut form = self.form()?;
        let mut fields = array(self.dst, &mut form, "Fields")?;
        let parent = get(old, "Parent");
        let (None, Some(parent)) = (get(old, "T"), parent) else {
            self.fill(new, old)?;
            return fields.array_push(new.clone()).map_err(e);
        };
        let id = parent.as_indirect().unwrap_or(0);
        if id == 0 || !self.groups.contains_key(&id) {
            let group = self.dst.new_dict().map_err(e)?;
            let mut group = self.dst.add_object(&group).map_err(e)?;
            self.fill(&mut group, &parent)?;
            fields.array_push(group.clone()).map_err(e)?;
            self.groups.insert(id, group);
        }
        let mut group = self.groups[&id].clone();
        array(self.dst, &mut group, "Kids")?.array_push(new.clone()).map_err(e)?;
        new.dict_put("Parent", group).map_err(e)
    }

    fn page(&mut self, from: usize, to: usize) -> Res<()> {
        let Some(annots) = get(&self.src.find_page(from as i32).map_err(e)?, "Annots") else { return Ok(()) };
        let mut page = self.dst.find_page(to as i32).map_err(e)?;
        for i in 0..annots.len().map_err(e)? as i32 {
            let Some(old) = annots.get_array(i).map_err(e)? else { continue };
            if !old.is_dict().unwrap_or(false) {
                continue;
            }
            let kind = name_of(&old, "Subtype");
            // A link or button to a page would bring that page's document along.
            let web = get(&old, "A").is_some_and(|a| name_of(&a, "S") == "URI");
            if kind == "Popup" || (kind == "Link" && !web) {
                continue;
            }
            let mut d = old.copy_dict().map_err(e)?;
            for key in ["P", "Popup", "Parent", "Kids", "IRT", "StructParent", "Dest", "AA"] {
                d.dict_delete(key).map_err(e)?;
            }
            if !web {
                d.dict_delete("A").map_err(e)?;
            }
            let d = self.map.graft_object(&d).map_err(e)?;
            let mut new = self.dst.add_object(&d).map_err(e)?;
            new.dict_put("P", page.clone()).map_err(e)?;
            if kind == "Widget" {
                self.widget(&old, &mut new)?;
            }
            array(self.dst, &mut page, "Annots")?.array_push(new).map_err(e)?;
        }
        Ok(())
    }
}

/// Puts `pages` of `src` (another document) before page `before` of `dst`.
pub fn copy_pages(dst: &mut PdfDocument, src: &PdfDocument, pages: Vec<usize>, before: usize) -> Res<usize> {
    let count = dst.page_count().map_err(e)? as usize;
    let before = before.min(count);
    let target = if before == count { InsertPosition::Append } else { InsertPosition::Before(before) };
    dst.insert_pdf(src, InsertPdfOptions { source_pages: PageSelection::Pages(pages.clone()), target, ..Default::default() }).map_err(e)?;
    let mut names = HashSet::new();
    if let Some(f) = get(&dst.catalog().map_err(e)?, "AcroForm").and_then(|f| get(&f, "Fields")) {
        for i in 0..f.len().unwrap_or(0) as i32 {
            names.extend(f.get_array(i).ok().flatten().and_then(|f| get(&f, "T")).and_then(|t| t.as_string().ok()));
        }
    }
    let map = dst.new_graft_map().map_err(e)?;
    let mut c = Copier { dst, src, map, names, groups: HashMap::new() };
    for (i, &p) in pages.iter().enumerate() {
        c.page(p, before + i)?;
    }
    Ok(pages.len())
}
