// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! The engine on real documents: each change is checked in the file it
//! leaves behind, reopened.

use khervepdf_lib::engine::annots::{NewAnnot, Patch, Style};
use khervepdf_lib::engine::edit::Restyle;
use khervepdf_lib::engine::pages::Mark;
use khervepdf_lib::engine::{Engine, Meta, OutlineItem, SaveOptions};
use std::path::PathBuf;

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn engine() -> Engine {
    let mut g = Engine::default();
    g.fonts = root().join("resources/fonts");
    g
}

fn open(g: &mut Engine, name: &str) -> u32 {
    g.open(root().join("tests/files").join(name).to_str().unwrap(), "").unwrap().id
}

/// A folder for each test: they run side by side.
fn tmp(name: &str) -> String {
    let dir = std::env::temp_dir().join(format!("kpdf-test-{}-{}", std::process::id(), std::thread::current().name().unwrap_or("")));
    std::fs::create_dir_all(&dir).unwrap();
    dir.join(name).to_str().unwrap().into()
}

/// Saves, reopens and returns the copy's id.
fn again(g: &mut Engine, id: u32, name: &str) -> u32 {
    let p = tmp(name);
    g.doc(id).unwrap().save(&p, &SaveOptions::default()).unwrap();
    g.open(&p, "").unwrap().id
}

#[test]
fn opens_renders_and_reads() {
    let mut g = engine();
    let id = open(&mut g, "07-academic-article.pdf");
    let info = g.info(id).unwrap();
    assert!(!info.dirty && !info.pages.is_empty());
    let d = g.doc(id).unwrap();
    let (w, h, px) = d.render(0, 1.0).unwrap();
    assert_eq!(px.len(), (w * h * 4) as usize);
    assert!(px.chunks(4).any(|p| p[0] < 80), "the page has ink");
    let lines = d.text(0).unwrap();
    assert!(lines.len() > 10);
    assert!(lines.iter().all(|l| l.xs.len() == l.text.chars().count() + 1));
    let word = lines.iter().flat_map(|l| l.text.split(' ')).find(|w| w.len() > 6 && w.chars().all(char::is_alphabetic)).unwrap().to_string();
    assert!(!d.search(0, &word).unwrap().is_empty());
}

#[test]
fn annotations_survive_a_save_and_undo() {
    let mut g = engine();
    let id = open(&mut g, "13-invoice.pdf");
    let s = Style { color: [1.0, 0.0, 0.0], width: 2.0, opacity: 0.8, ..Default::default() };
    let all = [
        NewAnnot::Highlight { rects: vec![[100.0, 100.0, 200.0, 112.0]] },
        NewAnnot::Underline { rects: vec![[100.0, 120.0, 200.0, 132.0]] },
        NewAnnot::Strikeout { rects: vec![[100.0, 140.0, 200.0, 152.0]] },
        NewAnnot::Ink { strokes: vec![vec![[50.0, 50.0], [80.0, 90.0], [120.0, 60.0]]] },
        NewAnnot::Line { from: [50.0, 300.0], to: [150.0, 350.0] },
        NewAnnot::Arrow { from: [50.0, 320.0], to: [150.0, 370.0] },
        NewAnnot::Rect { rect: [200.0, 300.0, 300.0, 380.0] },
        NewAnnot::Ellipse { rect: [310.0, 300.0, 400.0, 380.0] },
        NewAnnot::Text { rect: [200.0, 400.0, 400.0, 430.0], text: "Hello".into() },
        NewAnnot::Note { at: [30.0, 30.0], text: "A note".into() },
        NewAnnot::Stamp { rect: [300.0, 500.0, 450.0, 550.0], name: "Approved".into() },
    ];
    let had = g.doc(id).unwrap().annots(0).unwrap().len();
    for a in &all {
        g.doc(id).unwrap().change("Annotate", |d| d.add_annot(0, a, &s)).unwrap();
    }
    let copy = again(&mut g, id, "annots.pdf");
    let got = g.doc(copy).unwrap().annots(0).unwrap();
    assert_eq!(got.len(), had + all.len());
    let r = got.iter().find(|a| a.kind == "rect").unwrap();
    assert_eq!(r.color, Some([1.0, 0.0, 0.0]));

    // Each kind moves by what it is asked to.
    for a in got.iter().filter(|a| a.kind != "note") {
        let to = [a.rect[0] + 20.0, a.rect[1] + 30.0, a.rect[2] + 20.0, a.rect[3] + 30.0];
        let d = g.doc(copy).unwrap();
        d.change("Move", |d| d.patch_annot(0, a.id, &Patch { rect: Some(to), ..Default::default() })).unwrap();
        let now = d.annots(0).unwrap().into_iter().find(|b| b.id == a.id).unwrap();
        assert!((now.rect[0] - to[0]).abs() < 2.5 && (now.rect[1] - to[1]).abs() < 2.5, "{}: {:?} -> {:?}, not {to:?}", a.kind, a.rect, now.rect);
    }

    for _ in 0..all.len() {
        g.undo(id, true).unwrap();
    }
    assert_eq!(g.doc(id).unwrap().annots(0).unwrap().len(), had);
    g.undo(id, false).unwrap();
    assert_eq!(g.doc(id).unwrap().annots(0).unwrap().len(), had + 1);
}

#[test]
fn editing_a_word_leaves_the_other_lines_alone() {
    let mut g = engine();
    let fonts = g.fonts.clone();
    let id = open(&mut g, "07-academic-article.pdf");
    let d = g.doc(id).unwrap();
    // A paragraph of several lines.
    let lines = d.text(0).unwrap();
    let mut best = None;
    for l in &lines {
        let b = d.text_block_at(0, l.rect[0] + 5.0, (l.rect[1] + l.rect[3]) / 2.0).unwrap();
        if let Some(b) = b {
            if b.lines.len() >= 4 {
                best = Some(b);
                break;
            }
        }
    }
    let b = best.expect("a paragraph");
    let mut new = b.lines.clone();
    let words: Vec<&str> = b.lines[1].split(' ').collect();
    let k = words.iter().rposition(|w| w.len() > 5).unwrap();
    let gone = words[k].to_string();
    new[1] = words.iter().enumerate().map(|(i, w)| if i == k { "Zebra" } else { *w }).collect::<Vec<_>>().join(" ");
    d.change("Edit", |d| d.replace_block(0, b.block, &new.join("\n"), &Restyle::default(), &fonts)).unwrap();
    let copy = again(&mut g, id, "edit.pdf");
    let after: Vec<String> = g.doc(copy).unwrap().text(0).unwrap().into_iter().map(|l| l.text.trim().to_string()).collect();
    let all = after.join("\n");
    assert!(all.contains("Zebra"), "the new word is there:\n{all}");
    for (i, l) in b.lines.iter().enumerate().filter(|(i, _)| *i != 1) {
        // MuPDF may give one line in two pieces.
        assert!(all.replace('\n', " ").contains(l.trim()), "line {i} changed: {l}\n{all}");
    }
    let before = lines.iter().filter(|l| l.text.contains(&gone)).count();
    assert!(after.iter().filter(|l| l.contains(&gone)).count() < before, "{gone} is still there");
}

#[test]
fn a_longer_text_wraps_inside_its_paragraph() {
    let mut g = engine();
    let fonts = g.fonts.clone();
    let id = open(&mut g, "07-academic-article.pdf");
    let d = g.doc(id).unwrap();
    let l = d.text(0).unwrap();
    let b = l.iter().filter_map(|l| d.text_block_at(0, l.rect[0] + 5.0, (l.rect[1] + l.rect[3]) / 2.0).unwrap()).find(|b| b.lines.len() >= 4).unwrap();
    let mut new = b.lines.clone();
    new[0] = format!("{} and a good many more words than this line can hold", new[0]);
    d.change("Edit", |d| d.replace_block(0, b.block, &new.join("\n"), &Restyle::default(), &fonts)).unwrap();
    for l in d.text(0).unwrap().iter().filter(|l| l.rect[1] > b.rect[1] - 1.0 && l.rect[3] < b.rect[3] + b.pitch + 2.0) {
        assert!(l.rect[2] <= b.rect[2] + 3.0, "{} runs out of its paragraph", l.text);
    }
    assert!(d.plain_text(0).unwrap().replace(['\n', ' '], "").contains("goodmanymorewordsthanthislinecanhold"));
}

#[test]
fn a_wide_space_does_not_end_a_line() {
    // "… within 3%.  The method is …": MuPDF sees two lines on one baseline.
    let mut g = engine();
    let fonts = g.fonts.clone();
    let id = open(&mut g, "07-academic-article.pdf");
    let d = g.doc(id).unwrap();
    let b = d.text_block_at(0, 300.0, 248.0).unwrap().unwrap();
    assert_eq!(b.lines.len(), 4, "{:?}", b.lines);
    assert!(b.lines[2].contains("3%. The method"), "{:?}", b.lines);
    // Written again as one long line, it wraps with no line over another.
    let whole = b.lines.join(" ").replace("3%", "2%");
    d.change("Edit", |d| d.replace_block(0, b.block, &whole, &Restyle::default(), &fonts)).unwrap();
    let c = again(&mut g, id, "wide.pdf");
    let after = g.doc(c).unwrap().text_block_at(0, 300.0, 248.0).unwrap().unwrap();
    assert_eq!(after.lines.join(" "), whole);
    assert!(after.lines.len() >= 4);
}

#[test]
fn redaction_removes_the_text() {
    let mut g = engine();
    let id = open(&mut g, "13-invoice.pdf");
    let d = g.doc(id).unwrap();
    let l = d.text(0).unwrap().into_iter().find(|l| l.text.trim().len() > 6).unwrap();
    d.change("Mark", |d| d.add_annot(0, &NewAnnot::Redact { rects: vec![l.rect] }, &Style::default())).unwrap();
    assert!(d.plain_text(0).unwrap().contains(l.text.trim()), "a mark alone removes nothing");
    assert_eq!(d.change("Apply", |d| d.apply_redactions()).unwrap(), 1);
    let copy = again(&mut g, id, "redact.pdf");
    let lines = g.doc(copy).unwrap().text(0).unwrap();
    assert!(!lines.iter().any(|x| (x.rect[1] - l.rect[1]).abs() < 1.0 && x.text.contains(l.text.trim())));
}

#[test]
fn pages_and_passwords() {
    let mut g = engine();
    let id = open(&mut g, "07-academic-article.pdf");
    let n = g.info(id).unwrap().pages.len();
    let inv = root().join("tests/files/13-invoice.pdf");
    let d = g.doc(id).unwrap();
    let added = d.change("Insert", |d| d.insert_file(inv.to_str().unwrap(), 0)).unwrap();
    assert_eq!(d.count().unwrap(), n + added);
    d.change("Blank", |d| d.insert_blank(1)).unwrap();
    assert!(d.plain_text(1).unwrap().trim().is_empty());
    let first = d.plain_text(0).unwrap();
    d.change("Move", |d| d.move_page(0, 1)).unwrap();
    assert_eq!(d.plain_text(1).unwrap(), first);
    d.change("Delete", |d| d.delete_pages(vec![0])).unwrap();
    assert_eq!(d.plain_text(0).unwrap(), first);
    let (w, h, _) = d.render(0, 1.0).unwrap();
    d.change("Rotate", |d| d.rotate_pages(&[0], 90)).unwrap();
    let (w2, h2, _) = d.render(0, 1.0).unwrap();
    assert_eq!((w, h), (h2, w2));
    // Text drawn on a turned page stands upright where it was asked for.
    let fonts = root().join("resources/fonts");
    d.change("Number", |d| d.mark_pages(&Mark { text: "Page {n} of {N}".into(), ..Default::default() }, &fonts)).unwrap();
    let line = d.text(0).unwrap().into_iter().find(|l| l.text.starts_with("Page 1 of")).expect("the page number");
    assert!(line.rect[1] > h2 as f32 - 50.0 && line.rect[2] - line.rect[0] > line.rect[3] - line.rect[1], "{:?}", line.rect);
    d.change("Crop", |d| d.crop(&[0], [50.0, 50.0, 350.0, 250.0])).unwrap();
    let (w3, h3, _) = d.render(0, 1.0).unwrap();
    assert!((w3 as i32 - 300).abs() <= 1 && (h3 as i32 - 200).abs() <= 1, "{w3} x {h3}");
    assert!(d.change("All", |d| { let n = d.count()?; d.delete_pages((0..n).collect()) }).is_err());

    let p = tmp("locked.pdf");
    d.save(&p, &SaveOptions { password: Some("secret".into()), ..Default::default() }).unwrap();
    assert_eq!(g.open(&p, "").unwrap_err(), "PASSWORD");
    let locked = g.open(&p, "secret").unwrap().id;
    // A change and an undo on a locked document keep its password.
    let d = g.doc(locked).unwrap();
    d.change("Rotate", |d| d.rotate_pages(&[0], 90)).unwrap();
    d.save(&p, &SaveOptions::default()).unwrap();
    g.undo(locked, true).unwrap();
    assert_eq!(g.open(&p, "").unwrap_err(), "PASSWORD");
    let d = g.doc(locked).unwrap();
    d.save(&p, &SaveOptions { password: Some(String::new()), ..Default::default() }).unwrap();
    assert!(g.open(&p, "").is_ok());
}

#[test]
fn properties_bookmarks_and_pictures() {
    let mut g = engine();
    let id = open(&mut g, "07-academic-article.pdf");
    let png = root().join("icons/128x128.png");
    let bytes = std::fs::read(&png).unwrap();
    let d = g.doc(id).unwrap();
    d.change("Meta", |d| d.set_meta(&Meta { title: "Été".into(), author: "Me".into(), ..Default::default() })).unwrap();
    d.change("Outline", |d| d.set_outline(&[OutlineItem { title: "One".into(), page: Some(0), children: vec![OutlineItem { title: "Two".into(), page: Some(0), ..Default::default() }], ..Default::default() }])).unwrap();
    let had = d.pictures(0).unwrap().len();
    d.change("Picture", |d| d.insert_image(0, &bytes, [100.0, 100.0, 200.0, 200.0])).unwrap();
    let copy = again(&mut g, id, "props.pdf");
    let info = g.info(copy).unwrap();
    assert_eq!((info.outline[0].title.as_str(), info.outline[0].children[0].title.as_str()), ("One", "Two"));
    let d = g.doc(copy).unwrap();
    assert_eq!(d.meta().unwrap().title, "Été");
    let pics = d.pictures(0).unwrap();
    assert_eq!(pics.len(), had + 1);
    let pic = pics.iter().find(|p| (p.rect[0] - 100.0).abs() < 1.0 && (p.rect[3] - 200.0).abs() < 1.0).expect("where it was put").index;
    d.change("Move", |d| d.move_picture(0, pic, [300.0, 300.0, 350.0, 350.0])).unwrap();
    let pics = d.pictures(0).unwrap();
    assert_eq!(pics.len(), had + 1);
    let pic = pics.iter().find(|p| (p.rect[0] - 300.0).abs() < 1.0).unwrap().index;
    d.change("Delete", |d| d.delete_picture(0, pic)).unwrap();
    assert_eq!(d.pictures(0).unwrap().len(), had);
    // A picture opens as a new PDF, still to be saved.
    let pic = g.open(png.to_str().unwrap(), "").unwrap();
    assert!(pic.dirty && pic.path.is_none() && pic.pages.len() == 1);
}

#[test]
fn copied_pages_keep_what_is_on_them() {
    let mut g = engine();
    let id = open(&mut g, "form.pdf");
    let d = g.doc(id).unwrap();
    let name = |d: &khervepdf_lib::engine::Doc, n: usize| d.fields(n).unwrap().into_iter().find(|f| f.kind == "text").unwrap();
    d.change("Note", |d| d.add_annot(0, &NewAnnot::Note { at: [300.0, 300.0], text: "keep me".into() }, &Style::default())).unwrap();
    d.change("Duplicate", |d| d.duplicate_page(0)).unwrap();
    assert_eq!(d.count().unwrap(), 2);
    assert_eq!(d.annots(1).unwrap().iter().filter(|a| a.text == "keep me").count(), 1);
    assert_eq!(d.fields(1).unwrap().len(), 3);
    // The copy has its own answers.
    let f = name(d, 1);
    assert_ne!(f.name, name(d, 0).name);
    d.change("Fill", |d| d.set_field(1, f.id, "Bea")).unwrap();
    assert_eq!((name(d, 0).value.as_str(), name(d, 1).value.as_str()), ("Ann", "Bea"));

    let out = tmp("extracted.pdf");
    d.extract(vec![1], &out).unwrap();
    let copy = g.open(&out, "").unwrap();
    assert!(copy.has_form);
    let d = g.doc(copy.id).unwrap();
    assert_eq!(name(d, 0).value, "Bea");
    assert_eq!(d.annots(0).unwrap().len(), 1);
    let f = d.fields(0).unwrap().into_iter().find(|f| f.kind == "combo").unwrap();
    d.change("Fill", |d| d.set_field(0, f.id, "green")).unwrap();

    // And into a document that had no form.
    let art = open(&mut g, "07-academic-article.pdf");
    let d = g.doc(art).unwrap();
    d.change("Insert", |d| d.insert_file(&out, 1)).unwrap();
    let art = again(&mut g, art, "merged.pdf");
    let d = g.doc(art).unwrap();
    assert_eq!((name(d, 1).value.as_str(), d.annots(1).unwrap().len()), ("Bea", 1));
}

#[test]
fn comparing_finds_the_changed_words() {
    use khervepdf_lib::engine::compare::compare;
    let mut g = engine();
    let a = open(&mut g, "07-academic-article.pdf");
    let same = g.doc(a).unwrap().words().unwrap();
    assert!(compare(&same, &same).changes.is_empty());
    let mut other = same.clone();
    other[10].text = "different".into();
    other.remove(40);
    let c = compare(&same, &other);
    assert_eq!((c.changes.len(), c.removed_words, c.added_words), (2, 2, 1));
    assert_eq!((c.changes[0].before.as_str(), c.changes[0].after.as_str()), (same[10].text.as_str(), "different"));
    assert_eq!(c.removed[1].rect, same[40].rect);
}

#[test]
fn a_scanned_page_becomes_searchable() {
    use khervepdf_lib::engine::ocr::{SeenPage, read};
    let mut g = engine();
    let src = open(&mut g, "07-academic-article.pdf");
    let png = g.doc(src).unwrap().scan(0).unwrap();
    // A page that is only the picture of another.
    let scan = g.blank(595.0, 842.0).unwrap().id;
    let fonts = g.fonts.clone();
    let d = g.doc(scan).unwrap();
    d.insert_image(0, &png, [0.0, 0.0, 595.0, 842.0]).unwrap();
    assert!(d.text(0).unwrap().is_empty());
    let before = d.render(0, 1.0).unwrap();
    let png_size = { d.save(&tmp("scan.pdf"), &SaveOptions::default()).unwrap(); std::fs::metadata(tmp("scan.pdf")).unwrap().len() };
    // Where the machine has no reader there is nothing to check.
    let Ok(words) = read(&d.scan(0).unwrap()) else { return };
    d.add_seen(&[SeenPage { page: 0, words }], &fonts).unwrap();
    assert_eq!(before.2, d.render(0, 1.0).unwrap().2, "the page looks the same");
    let id = again(&mut g, scan, "ocr.pdf");
    let fonts_added = std::fs::metadata(tmp("ocr.pdf")).unwrap().len() - png_size;
    assert!(fonts_added < 3_000_000, "{fonts_added} bytes for the words");
    let want = g.doc(src).unwrap().search(0, "Introduction").unwrap()[0];
    let got = g.doc(id).unwrap().search(0, "Introduction").unwrap();
    assert!(!got.is_empty(), "{:?}", g.doc(id).unwrap().plain_text(0));
    let (sx, sy) = { let p = &g.info(src).unwrap().pages[0]; (595.0 / p.w, 842.0 / p.h) };
    assert!((got[0][0] - want[0] * sx).abs() < 6.0 && (got[0][1] - want[1] * sy).abs() < 8.0, "{got:?} {want:?}");
    assert!(!g.doc(id).unwrap().search(0, "damped pendulum").unwrap().is_empty(), "words keep their spaces");
}

#[test]
fn tesseract_reads_too_where_it_is_installed() {
    let mut g = engine();
    let id = open(&mut g, "07-academic-article.pdf");
    let png = g.doc(id).unwrap().scan(0).unwrap();
    let Ok(words) = khervepdf_lib::engine::ocr::tesseract(&png) else { return };
    assert!(words.iter().any(|w| w.text == "Introduction"));
    assert!(words.iter().all(|w| w.rect.iter().all(|v| (0.0..=1.0).contains(v))));
}

#[test]
fn an_edited_word_is_one_change() {
    use khervepdf_lib::engine::compare::compare;
    let mut g = engine();
    let a = open(&mut g, "07-academic-article.pdf");
    let b = open(&mut g, "07-academic-article.pdf");
    let fonts = g.fonts.clone();
    let hit = g.doc(b).unwrap().search(0, "lightly").unwrap()[0];
    let d = g.doc(b).unwrap();
    let block = d.text_block_at(0, (hit[0] + hit[2]) / 2.0, (hit[1] + hit[3]) / 2.0).unwrap().unwrap();
    let text = block.lines.join(" ").replace("lightly", "heavily");
    d.replace_block(0, block.block, &text, &Restyle::default(), &fonts).unwrap();
    let (wa, wb) = (g.doc(a).unwrap().words().unwrap(), g.doc(b).unwrap().words().unwrap());
    let c = compare(&wa, &wb);
    assert_eq!(c.changes.len(), 1, "{:?}", c.changes);
    assert_eq!((c.changes[0].before.as_str(), c.changes[0].after.as_str()), ("lightly", "heavily"));
}

#[cfg(target_os = "macos")]
#[test]
fn the_quick_mac_reader_works_alone() {
    let mut g = engine();
    let id = open(&mut g, "07-academic-article.pdf");
    let png = g.doc(id).unwrap().scan(0).unwrap();
    let words = khervepdf_lib::engine::ocr::vision::read(&png, true).unwrap();
    assert!(words.iter().any(|w| w.text.contains("Introduction")), "{words:?}");
}

#[test]
fn history_keeps_the_original_and_each_save() {
    use khervepdf_lib::versions::Store;
    let mut g = engine();
    let dir = PathBuf::from(tmp("history"));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("a.pdf");
    std::fs::copy(root().join("tests/files/07-academic-article.pdf"), &file).unwrap();
    let path = file.to_str().unwrap();
    let store = Store::new(&dir.join("store"), path);
    let id = g.open(path, "").unwrap().id;
    let n = g.info(id).unwrap().pages.len();
    store.keep().unwrap();
    g.doc(id).unwrap().change("x", |d| d.insert_blank(0)).unwrap();
    g.doc(id).unwrap().save(path, &SaveOptions::default()).unwrap();
    store.keep().unwrap();
    store.keep().unwrap(); // Nothing new: no third version.
    let l = store.list();
    assert_eq!(l.len(), 2, "{l:?}");
    assert!(l[0].current && !l[1].current && l[0].when > l[1].when);
    // Back to the first, and undone.
    let old = g.open_copy(&store.read(&l[1].id).unwrap(), "", None).unwrap();
    assert_eq!(old.pages.len(), n);
    let now = g.restore(id, old.id).unwrap();
    assert!(now.dirty && now.pages.len() == n);
    assert_eq!(g.undo(id, true).unwrap().pages.len(), n + 1);
    assert!(store.read("../../a.pdf").is_err());
    // A locked version opens with the password of the open document.
    let lock = SaveOptions { password: Some("test-1".into()), ..Default::default() };
    g.doc(id).unwrap().save(path, &lock).unwrap();
    store.keep().unwrap();
    let locked = store.read(&store.list()[0].id).unwrap();
    assert_eq!(g.open_copy(&locked, "", None).unwrap_err(), "PASSWORD");
    g.open_copy(&locked, "", Some(id)).unwrap();
    store.forget().unwrap();
    assert_eq!(store.list().len(), 1);
    assert!(store.list()[0].current);
    // The original and the newest outlive the limit.
    for i in 0..60 {
        std::fs::write(&file, format!("%PDF-{i}")).unwrap();
        store.keep().unwrap();
    }
    let l = store.list();
    assert_eq!(l.len(), 50);
    assert!(l[0].current && l[49].size > 100);
}

#[test]
fn history_shows_what_git_kept() {
    use khervepdf_lib::versions::Store;
    let dir = PathBuf::from(tmp("gitted"));
    std::fs::create_dir_all(dir.join("sub")).unwrap();
    let r = git2::Repository::init(&dir).unwrap();
    let who = git2::Signature::now("A", "a@example.com").unwrap();
    let commit = |name: &str, text: &str, msg: &str| {
        std::fs::write(dir.join(name), text).unwrap();
        let mut i = r.index().unwrap();
        i.add_path(std::path::Path::new(name)).unwrap();
        i.write().unwrap();
        let tree = r.find_tree(i.write_tree().unwrap()).unwrap();
        let head = r.head().ok().and_then(|h| h.peel_to_commit().ok());
        r.commit(Some("HEAD"), &who, &who, msg, &tree, &head.iter().collect::<Vec<_>>()).unwrap();
    };
    commit("sub/a.pdf", "one", "Update a.pdf");
    commit("other.txt", "x", "Not about it");
    commit("sub/a.pdf", "two", "Manual commit");
    let store = Store::new(&dir.join("store"), dir.join("sub/a.pdf").to_str().unwrap());
    let l = store.list();
    let mut notes: Vec<_> = l.iter().filter_map(|v| v.note.as_deref()).collect();
    notes.sort();
    assert_eq!(notes, ["Manual commit", "Update a.pdf"]);
    let first = l.iter().find(|v| v.note.as_deref() == Some("Update a.pdf")).unwrap();
    assert_eq!(store.read(&first.id).unwrap(), b"one");
}

#[test]
fn a_locked_document_keeps_its_text() {
    let mut g = engine();
    let id = open(&mut g, "13-invoice.pdf");
    let text = g.doc(id).unwrap().plain_text(0).unwrap();
    assert!(text.len() > 200);
    let p = tmp("kept-locked.pdf");
    g.doc(id).unwrap().save(&p, &SaveOptions { password: Some("abc".into()), ..Default::default() }).unwrap();
    assert!(g.info(id).unwrap().encrypted);
    assert_eq!(g.doc(id).unwrap().plain_text(0).unwrap(), text, "after the save");
    for round in 0..2 {
        assert_eq!(g.open(&p, "").unwrap_err(), "PASSWORD");
        let d = g.open(&p, "abc").unwrap();
        assert!(d.encrypted);
        g.info(d.id).unwrap();
        assert_eq!(g.doc(d.id).unwrap().plain_text(0).unwrap(), text, "opened, round {round}");
        g.doc(d.id).unwrap().change("Rotate", |d| d.rotate_pages(&[0], 90)).unwrap();
        g.undo(d.id, true).unwrap();
        g.info(d.id).unwrap();
        assert_eq!(g.doc(d.id).unwrap().plain_text(0).unwrap(), text, "after an undo");
        g.doc(d.id).unwrap().save(&p, &SaveOptions::default()).unwrap();
    }
    let d = g.open(&p, "abc").unwrap().id;
    g.doc(d).unwrap().save(&p, &SaveOptions { password: Some(String::new()), ..Default::default() }).unwrap();
    let free = g.open(&p, "").unwrap();
    assert!(!free.encrypted);
    assert_eq!(g.doc(free.id).unwrap().plain_text(0).unwrap(), text, "unlocked again");
}

#[test]
fn signs_and_notices_changes() {
    use khervepdf_lib::engine::crypto::{Identity, make};
    use khervepdf_lib::engine::sign::Signing;
    let mut g = engine();
    let fonts = g.fonts.clone();
    let file = make("Zoé O'Neil, Dr", "Example; Lab", "open sesame").unwrap();
    assert!(Identity::open(&file, "wrong").is_err_and(|x| x.contains("password")));
    let who = Identity::open(&file, "open sesame").unwrap();
    assert_eq!(who.name(), "Zoé O'Neil, Dr");
    assert!(who.refuse().is_none());

    let id = open(&mut g, "07-academic-article.pdf");
    let before = g.doc(id).unwrap().count().unwrap();
    let shown = Signing { reason: "Approved".into(), when: "today".into(), rect: Some([300.0, 700.0, 520.0, 760.0]), strokes: vec![vec![[0.0, 0.2], [0.5, 0.0], [1.0, 0.3]]], ..Default::default() };
    let one = tmp("signed-1.pdf");
    std::fs::write(&one, g.doc(id).unwrap().sign(&shown, &who, &fonts).unwrap()).unwrap();
    assert_eq!(g.info(id).unwrap().signatures, 0, "the document itself is left alone");

    let a = g.open(&one, "").unwrap();
    assert!(a.signed && a.all_hold && !a.dirty && a.pages.len() == before);
    let s = g.doc(a.id).unwrap().signatures().unwrap();
    assert_eq!((s.len(), s[0].state, s[0].name.as_str(), s[0].reason.as_str()), (1, "good", "Zoé O'Neil, Dr", "Approved"));
    assert!(s[0].self_made && !s[0].out_of_date && s[0].when.is_some());
    // Seen on the page.
    let (w, _, px) = g.doc(a.id).unwrap().render(0, 1.0).unwrap();
    let ink = |x: usize, y: usize| px[(y * w as usize + x) * 4..][..3].iter().any(|c| *c < 150);
    assert!((305..515).any(|x| (705..755).any(|y| ink(x, y))));

    // A second signature leaves the first one standing.
    let two = tmp("signed-2.pdf");
    let hidden = Signing::default();
    std::fs::write(&two, g.doc(a.id).unwrap().sign(&hidden, &who, &fonts).unwrap()).unwrap();
    let b = g.open(&two, "").unwrap();
    let states: Vec<_> = g.doc(b.id).unwrap().signatures().unwrap().iter().map(|s| s.state).collect();
    assert_eq!(states, ["added", "good"]);

    // Saved unchanged under another name, it is the same file.
    let copy = tmp("signed-copy.pdf");
    g.doc(b.id).unwrap().save(&copy, &SaveOptions::default()).unwrap();
    assert_eq!(std::fs::read(&copy).unwrap(), std::fs::read(&two).unwrap());

    // A change is told of before it is saved, and seen afterwards.
    g.doc(b.id).unwrap().change("Rotate", |d| d.rotate_pages(&[0], 90)).unwrap();
    assert!(g.doc(b.id).unwrap().signatures().unwrap().iter().all(|s| s.state == "changed"));
    assert_eq!(g.doc(b.id).unwrap().save(&copy, &SaveOptions::default()).unwrap_err(), "SIGNED");
    assert_eq!(std::fs::read(&copy).unwrap(), std::fs::read(&two).unwrap());
    g.doc(b.id).unwrap().save(&copy, &SaveOptions { break_signatures: true, ..Default::default() }).unwrap();
    let c = g.open(&copy, "").unwrap();
    assert!(!c.signed && !c.all_hold && c.signatures == 2);
    // Signed anew, the earlier ones still do not hold.
    std::fs::write(&two, g.doc(c.id).unwrap().sign(&hidden, &who, &fonts).unwrap()).unwrap();
    let c = g.open(&two, "").unwrap();
    assert!(c.signed && !c.all_hold && c.signatures == 3);

    // One byte changed by someone else.
    let mut bytes = std::fs::read(&one).unwrap();
    let at = bytes.windows(6).position(|w| w == b"/Title").map_or(1000, |p| p + 8);
    bytes[at] ^= 1;
    std::fs::write(&copy, bytes).unwrap();
    if let Ok(d) = g.open(&copy, "") {
        assert!(g.doc(d.id).unwrap().signatures().unwrap().iter().all(|s| s.state == "changed"));
    }
}

#[test]
fn signs_a_turned_page_in_another_alphabet() {
    use khervepdf_lib::engine::crypto::{Identity, make};
    use khervepdf_lib::engine::sign::Signing;
    let mut g = engine();
    let fonts = g.fonts.clone();
    let who = Identity::open(&make("Ελένη Παππά", "", "p").unwrap(), "p").unwrap();
    let id = open(&mut g, "13-invoice.pdf");
    g.doc(id).unwrap().change("Rotate", |d| d.rotate_pages(&[0], 90)).unwrap();
    // A password on the file must not lock the signature away.
    let locked = tmp("turned-locked.pdf");
    g.doc(id).unwrap().save(&locked, &SaveOptions { password: Some("abc".into()), ..Default::default() }).unwrap();
    let l = g.open(&locked, "abc").unwrap().id;
    let out = tmp("locked-signed.pdf");
    let s = Signing { rect: Some([400.0, 300.0, 640.0, 370.0]), location: "Αθήνα".into(), ..Default::default() };
    std::fs::write(&out, g.doc(l).unwrap().sign(&s, &who, &fonts).unwrap()).unwrap();
    let o = g.open(&out, "abc").unwrap().id;
    let got = g.doc(o).unwrap().signatures().unwrap();
    assert_eq!((got[0].state, got[0].name.as_str(), got[0].location.as_str()), ("good", "Ελένη Παππά", "Αθήνα"));
    let (w, h, px) = g.doc(o).unwrap().render(0, 1.0).unwrap();
    let dark = (402..638).filter(|&x| (302..368).any(|y| px[(y * w as usize + x) * 4] < 120)).count();
    assert!(dark > 60 && h > 300, "the name is drawn along the box: {dark}");
}
