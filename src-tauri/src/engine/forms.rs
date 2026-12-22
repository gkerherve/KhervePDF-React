// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! Form fields: read them, fill them.

use super::text::rect4;
use super::{Doc, Res, e};
use mupdf::pdf::{FieldFlags, PdfObject, PdfWidget, WidgetType};
use serde::Serialize;

#[derive(Serialize, Clone, Debug)]
pub struct Field {
    pub id: i32,
    pub page: usize,
    pub kind: String,
    pub name: String,
    pub label: String,
    pub value: String,
    pub rect: [f32; 4],
    pub readonly: bool,
    pub multiline: bool,
    pub options: Vec<String>,
    /// The value that ticks this box or radio button.
    pub on: String,
}

pub fn inherited(o: &PdfObject, key: &str) -> Option<PdfObject> {
    let mut at = Some(o.clone());
    for _ in 0..16 {
        let cur = at?;
        if let Ok(Some(v)) = cur.get_dict(key) {
            return Some(v);
        }
        at = cur.get_dict("Parent").ok().flatten();
    }
    None
}

fn options(o: &PdfObject) -> Vec<String> {
    let Some(opt) = inherited(o, "Opt") else { return vec![] };
    (0..opt.len().unwrap_or(0))
        .filter_map(|i| {
            let it = opt.get_array(i as i32).ok().flatten()?;
            // [export value, shown text] or just the text.
            let it = if it.is_array().unwrap_or(false) { it.get_array(1).ok().flatten()? } else { it };
            it.as_string().ok()
        })
        .collect()
}

fn on_state(o: &PdfObject) -> String {
    let states = o.get_dict("AP").ok().flatten().and_then(|ap| ap.get_dict("N").ok().flatten());
    if let Some(n) = states {
        for i in 0..n.dict_len().unwrap_or(0) {
            let key = n.get_dict_key(i as i32).ok().flatten().and_then(|k| k.as_name().ok());
            if let Some(k) = key.and_then(|k| String::from_utf8(k).ok()) {
                if k != "Off" {
                    return k;
                }
            }
        }
    }
    "Yes".into()
}

fn field(w: &PdfWidget, page: usize) -> Option<Field> {
    let t = w.r#type().ok()?;
    let kind = match t {
        WidgetType::Text => "text",
        WidgetType::Checkbox => "checkbox",
        WidgetType::RadioButton => "radio",
        WidgetType::Combobox => "combo",
        WidgetType::Listbox => "list",
        WidgetType::Signature => "signature",
        WidgetType::Button => "button",
        WidgetType::Unknown => return None,
    };
    let obj = w.annotation().object();
    let tick = matches!(t, WidgetType::Checkbox | WidgetType::RadioButton);
    let mut value = w.value().ok().flatten().unwrap_or_default();
    if tick {
        // Each button's own state, not its group's value.
        value = obj.get_dict("AS").ok().flatten().and_then(|v| v.as_name().ok()).and_then(|v| String::from_utf8(v).ok()).unwrap_or("Off".into());
    }
    if t == WidgetType::Signature {
        // Only whether it is taken.
        value = if obj.get_dict("V").ok().flatten().is_some_and(|v| v.is_dict().unwrap_or(false)) { "signed".into() } else { String::new() };
    }
    Some(Field {
        id: w.xref().ok()?,
        page,
        kind: kind.into(),
        name: w.name().ok().flatten().unwrap_or_default(),
        label: w.label().ok().flatten().unwrap_or_default(),
        value,
        rect: rect4(w.annotation().bounds().ok()?),
        readonly: w.is_readonly().unwrap_or(false),
        multiline: w.field_flags().is_ok_and(|f| f.contains(FieldFlags::MULTILINE)),
        options: options(&obj),
        on: if tick { on_state(&obj) } else { String::new() },
    })
}

impl Doc {
    pub fn fields(&self, n: usize) -> Res<Vec<Field>> {
        Ok(self.page(n)?.widgets().filter_map(|w| field(&w, n)).collect())
    }

    pub fn set_field(&mut self, n: usize, id: i32, value: &str) -> Res<()> {
        let mut page = self.page(n)?;
        let mut w = page.load_widget(id).map_err(e)?.ok_or("That form field is no longer there.")?;
        if w.is_readonly().map_err(e)? {
            return Err("This field is read-only.".into());
        }
        if !w.set_value(&mut self.pdf, value, false).map_err(e)? {
            return Err("The form did not accept that value.".into());
        }
        w.update().map_err(e)?;
        page.update().map_err(e)?;
        Ok(())
    }
}
