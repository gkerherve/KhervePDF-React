// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! History: a copy of each PDF as it was saved, in kPDF's own data folder,
//! so nothing is added next to the user's files. Versions that the Python
//! KhervePDF (or anyone) committed to a git repository around the file are
//! listed too; a repository is only ever read.

use crate::engine::{Res, e};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

/// For one document. The first version, the file as kPDF found it, stays.
const MOST: usize = 50;
const MOST_BYTES: u64 = 500 * 1024 * 1024;
const COMMITS: usize = 5000;

#[derive(Serialize, Clone, Debug)]
pub struct Version {
    /// A file name in the store, or `git:<commit>`.
    pub id: String,
    /// Milliseconds since 1970.
    pub when: u64,
    pub size: u64,
    /// The commit's subject.
    pub note: Option<String>,
    /// The file on disk is this version.
    pub current: bool,
}

static ROOT: OnceLock<PathBuf> = OnceLock::new();

/// Where versions are kept; until this is called none are.
pub fn start(root: PathBuf) {
    let _ = ROOT.set(root);
}

pub struct Store {
    dir: PathBuf,
    file: PathBuf,
}

impl Store {
    pub fn new(root: &Path, file: &str) -> Store {
        let file = fs::canonicalize(file).unwrap_or_else(|_| file.into());
        // FNV-1a: the same name in every version of kPDF.
        let hash = file.to_string_lossy().bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3));
        Store { dir: root.join(format!("{hash:016x}")), file }
    }

    fn of(file: &str) -> Option<Store> {
        ROOT.get().map(|r| Store::new(r, file))
    }

    /// Oldest first.
    fn files(&self) -> Vec<(u64, u64, String)> {
        let mut all: Vec<_> = fs::read_dir(&self.dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|f| {
                let name = f.file_name().into_string().ok()?;
                let when = name.strip_suffix(".pdf")?.parse().ok()?;
                Some((when, f.metadata().ok()?.len(), name))
            })
            .collect();
        all.sort();
        all
    }

    fn is_current(&self, name: &str, size: u64) -> bool {
        fs::metadata(&self.file).is_ok_and(|m| m.len() == size) && matches!((fs::read(self.dir.join(name)), fs::read(&self.file)), (Ok(a), Ok(b)) if a == b)
    }

    /// Keeps the file as it is on disk now, unless the last version is that.
    pub fn keep(&self) -> Res<()> {
        let Ok(meta) = fs::metadata(&self.file) else { return Ok(()) };
        let mut all = self.files();
        if all.last().is_some_and(|(_, size, name)| self.is_current(name, *size)) {
            return Ok(());
        }
        let ms = |t: SystemTime| t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
        // The time the file was written; later than the version before it.
        let when = ms(meta.modified().unwrap_or_else(|_| SystemTime::now())).max(all.last().map_or(0, |l| l.0 + 1));
        fs::create_dir_all(&self.dir).map_err(e)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&self.dir, fs::Permissions::from_mode(0o700));
        }
        // Copied under another name first: half a copy is never a version.
        let tmp = self.dir.join("copying.tmp");
        let name = format!("{when:015}.pdf");
        if let Err(x) = fs::copy(&self.file, &tmp).and_then(|_| fs::rename(&tmp, self.dir.join(&name))) {
            let _ = fs::remove_file(&tmp);
            return Err(e(x));
        }
        all.push((when, meta.len(), name));
        while all.len() > 2 && (all.len() > MOST || all.iter().map(|a| a.1).sum::<u64>() > MOST_BYTES) {
            let _ = fs::remove_file(self.dir.join(all.remove(1).2));
        }
        Ok(())
    }

    pub fn list(&self) -> Vec<Version> {
        let mut out: Vec<Version> = self.files().into_iter().map(|(when, size, id)| Version { id, when, size, note: None, current: false }).collect();
        if let Some(l) = out.last_mut() {
            l.current = self.is_current(&l.id, l.size);
        }
        out.extend(git_list(&self.file).unwrap_or_default());
        out.sort_by_key(|v| std::cmp::Reverse(v.when));
        out
    }

    pub fn read(&self, id: &str) -> Res<Vec<u8>> {
        if let Some(sha) = id.strip_prefix("git:") {
            return git_read(&self.file, sha).ok_or_else(|| "That version can no longer be read from git.".into());
        }
        // Only a name from the list, never a path.
        if !self.files().iter().any(|f| f.2 == id) {
            return Err("That version is no longer there.".into());
        }
        fs::read(self.dir.join(id)).map_err(e)
    }

    /// Deletes every kept version but the one that is the file now.
    pub fn forget(&self) -> Res<()> {
        for (_, size, name) in self.files() {
            if !self.is_current(&name, size) {
                fs::remove_file(self.dir.join(name)).map_err(e)?;
            }
        }
        Ok(())
    }
}

/// Saving must succeed even where its history cannot be kept.
pub fn keep(file: &str) {
    if let Some(Err(x)) = Store::of(file).map(|s| s.keep()) {
        eprintln!("history: {x}");
    }
}

pub fn list(file: &str) -> Vec<Version> {
    Store::of(file).map(|s| s.list()).unwrap_or_default()
}

pub fn read(file: &str, id: &str) -> Res<Vec<u8>> {
    Store::of(file).ok_or("No history is kept here.")?.read(id)
}

pub fn forget(file: &str) -> Res<()> {
    Store::of(file).map_or(Ok(()), |s| s.forget())
}

fn repo(file: &Path) -> Option<(git2::Repository, PathBuf)> {
    let r = git2::Repository::discover(file.parent()?).ok()?;
    let rel = file.strip_prefix(fs::canonicalize(r.workdir()?).ok()?).ok()?.to_path_buf();
    Some((r, rel))
}

/// The commits in which the file changed.
fn git_list(file: &Path) -> Option<Vec<Version>> {
    let (r, rel) = repo(file)?;
    let at = |c: &git2::Commit| c.tree().ok()?.get_path(&rel).ok().map(|t| t.id());
    let mut walk = r.revwalk().ok()?;
    walk.push_head().ok()?;
    let mut out = vec![];
    for c in walk.take(COMMITS).flatten().filter_map(|id| r.find_commit(id).ok()) {
        let Some(blob) = at(&c) else { continue };
        if c.parents().any(|p| at(&p) == Some(blob)) {
            continue;
        }
        out.push(Version {
            id: format!("git:{}", c.id()),
            when: c.time().seconds().max(0) as u64 * 1000,
            size: r.find_blob(blob).map_or(0, |b| b.size() as u64),
            note: Some(c.summary().ok().flatten().unwrap_or_default().to_string()),
            current: false,
        });
        if out.len() >= MOST {
            break;
        }
    }
    Some(out)
}

fn git_read(file: &Path, sha: &str) -> Option<Vec<u8>> {
    let (r, rel) = repo(file)?;
    let tree = r.find_commit(git2::Oid::from_str(sha).ok()?).ok()?.tree().ok()?;
    let blob = r.find_blob(tree.get_path(&rel).ok()?.id()).ok()?;
    Some(blob.content().to_vec())
}
