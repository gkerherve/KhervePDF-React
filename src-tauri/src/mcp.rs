// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! The window's half of the assistant connection (MCP). mcp_server.rs, the
//! process an assistant starts, sends each tool call here over a socket;
//! src/mcp/tools.ts does it on the open documents.
//!
//! Off until the user turns it on (Tools > Connect to Claude). The socket
//! is on 127.0.0.1 only, and a call must carry the random word in a file
//! that only this user can read. What a tool may do is checked here.

use crate::engine::{Res, e, write_atomic};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub const STATE_DIR_VAR: &str = "KPDF_STATE_DIR";
/// Recognising a long scan takes minutes.
pub const ANSWER_WAIT: Duration = Duration::from_secs(900);
const MAX_LINE: u64 = 8 * 1024 * 1024;
const LEVELS: [&str; 3] = ["read", "edit", "full"];

/// Tauri's app data folder, found without Tauri: the server has none.
fn state_dir() -> PathBuf {
    let var = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
    if let Some(d) = var(STATE_DIR_VAR) {
        return d;
    }
    let base = if cfg!(windows) {
        var("APPDATA")
    } else if cfg!(target_os = "macos") {
        var("HOME").map(|h| h.join("Library/Application Support"))
    } else {
        var("XDG_DATA_HOME").or_else(|| var("HOME").map(|h| h.join(".local/share")))
    };
    base.unwrap_or_default().join("com.kerherve.khervepdf")
}

/// For this user's eyes only, from the moment it exists.
fn write_private(path: &Path, text: &str) -> Res<()> {
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d).map_err(e)?;
    }
    let _ = std::fs::remove_file(path);
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    o.open(path).and_then(|mut f| f.write_all(text.as_bytes())).map_err(e)
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Settings {
    pub enabled: bool,
    pub access: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { enabled: false, access: "full".into() }
    }
}

impl Settings {
    fn file() -> PathBuf {
        state_dir().join("mcp.json")
    }
    pub fn load() -> Settings {
        std::fs::read_to_string(Self::file()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }
    fn save(&self) -> Res<()> {
        write_private(&Self::file(), &serde_json::to_string(self).map_err(e)?)
    }
}

/// Where the open kPDF listens.
#[derive(Serialize, Deserialize, Clone)]
pub struct Endpoint {
    pub port: u16,
    pub token: String,
    pid: u32,
}

impl Endpoint {
    fn file() -> PathBuf {
        state_dir().join("mcp-bridge.json")
    }
    pub fn read() -> Option<Endpoint> {
        serde_json::from_str(&std::fs::read_to_string(Self::file()).ok()?).ok()
    }
}

static TOOLS: LazyLock<Vec<Value>> = LazyLock::new(|| serde_json::from_str(include_str!("../../src/mcp/tools.json")).expect("tools.json"));

fn rank(level: &str) -> usize {
    LEVELS.iter().position(|l| *l == level).unwrap_or(0)
}

/// The tools an assistant may use, as MCP lists them.
pub fn tools(access: &str) -> Vec<Value> {
    let mine = TOOLS.iter().filter(|t| rank(t["level"].as_str().unwrap_or("full")) <= rank(access));
    mine.map(|t| json!({ "name": t["name"], "description": t["description"], "inputSchema": t["inputSchema"], "annotations": { "readOnlyHint": t["level"] == "read" } })).collect()
}

fn allowed(tool: &str, access: &str) -> Res<()> {
    let t = TOOLS.iter().find(|t| t["name"] == tool).ok_or_else(|| format!("kPDF has no tool {tool}."))?;
    let needs = t["level"].as_str().unwrap_or("full");
    if rank(needs) <= rank(access) {
        return Ok(());
    }
    Err(format!("The user lets assistants only {} in kPDF (Tools > Connect to Claude).", if access == "edit" { "change open documents" } else { "read" }))
}

type Dispatch = Arc<dyn Fn(&str, Value) -> Value + Send + Sync>;

struct Listening {
    at: Endpoint,
    on: Arc<std::sync::atomic::AtomicBool>,
}

impl Listening {
    fn start(dispatch: Dispatch) -> Res<Listening> {
        let l = TcpListener::bind(("127.0.0.1", 0)).map_err(e)?;
        let mut word = [0u8; 32];
        getrandom::fill(&mut word).map_err(e)?;
        let token: String = word.iter().map(|b| format!("{b:02x}")).collect();
        let at = Endpoint { port: l.local_addr().map_err(e)?.port(), token: token.clone(), pid: std::process::id() };
        write_private(&Endpoint::file(), &serde_json::to_string(&at).map_err(e)?)?;
        let on = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let live = on.clone();
        std::thread::spawn(move || {
            for s in l.incoming() {
                if !live.load(Ordering::SeqCst) {
                    break;
                }
                let (Ok(s), token, dispatch) = (s, token.clone(), dispatch.clone()) else { continue };
                std::thread::spawn(move || serve(s, &token, &dispatch));
            }
        });
        Ok(Listening { at, on })
    }

    fn stop(&self) {
        self.on.store(false, Ordering::SeqCst);
        let _ = TcpStream::connect(("127.0.0.1", self.at.port)); // wakes it to end
        // Another kPDF may have put its own there since.
        if Endpoint::read().is_some_and(|x| x.token == self.at.token) {
            let _ = std::fs::remove_file(Endpoint::file());
        }
    }
}

/// One call, one connection.
fn serve(mut s: TcpStream, token: &str, dispatch: &Dispatch) {
    let _ = s.set_read_timeout(Some(Duration::from_secs(10)));
    let mut line = String::new();
    let Ok(copy) = s.try_clone() else { return };
    if BufReader::new(copy.take(MAX_LINE)).read_line(&mut line).is_err() {
        return;
    }
    let _ = writeln!(s, "{}", answer(&line, token, dispatch));
}

fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

fn answer(line: &str, token: &str, dispatch: &Dispatch) -> Value {
    let Ok(mut v) = serde_json::from_str::<Value>(line) else { return json!({ "error": "Not a request." }) };
    if !same(v["token"].as_str().unwrap_or(""), token) {
        return json!({ "error": "Not allowed." });
    }
    let args = v["args"].take();
    let tool = v["tool"].as_str().unwrap_or("");
    match allowed(tool, &Settings::load().access) {
        Ok(()) => dispatch(tool, args),
        Err(e) => json!({ "error": e }),
    }
}

static LISTENING: Mutex<Option<Listening>> = Mutex::new(None);
static WAITING: LazyLock<Mutex<HashMap<u64, Sender<Value>>>> = LazyLock::new(Default::default);

fn ask_window(app: &AppHandle, tool: &str, args: Value) -> Value {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = NEXT.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = channel();
    WAITING.lock().unwrap().insert(id, tx);
    let sent = app.emit_to("main", "mcp-request", json!({ "id": id, "tool": tool, "args": args }));
    let got = sent.ok().and_then(|_| rx.recv_timeout(ANSWER_WAIT).ok());
    WAITING.lock().unwrap().remove(&id);
    got.unwrap_or_else(|| json!({ "error": "kPDF did not answer in time." }))
}

fn start(app: &AppHandle) -> Res<()> {
    let mut l = LISTENING.lock().map_err(e)?;
    if l.is_none() {
        let app = app.clone();
        *l = Some(Listening::start(Arc::new(move |tool, args| ask_window(&app, tool, args)))?);
    }
    Ok(())
}

pub fn stop() {
    if let Some(l) = LISTENING.lock().ok().and_then(|mut l| l.take()) {
        l.stop();
    }
}

/// The window can take calls now.
#[tauri::command(async)]
pub fn mcp_ready(app: AppHandle) -> Res<()> {
    if Settings::load().enabled { start(&app) } else { Ok(()) }
}

#[tauri::command]
pub fn mcp_respond(id: u64, reply: Value) {
    if let Some(tx) = WAITING.lock().unwrap().remove(&id) {
        let _ = tx.send(reply);
    }
}

#[derive(Serialize)]
pub struct Status {
    enabled: bool,
    running: bool,
    access: String,
    hosts: Vec<HostState>,
    /// What an assistant has to run.
    command: String,
}

#[tauri::command(async)]
pub fn mcp_status() -> Status {
    let s = Settings::load();
    let hosts = hosts().iter().map(Host::state).collect();
    Status { enabled: s.enabled, running: LISTENING.lock().is_ok_and(|l| l.is_some()), access: s.access, hosts, command: exe() }
}

#[tauri::command(async)]
pub fn mcp_set(app: AppHandle, enabled: bool, access: String) -> Res<Status> {
    if !LEVELS.contains(&access.as_str()) {
        return Err("No such level.".into());
    }
    Settings { enabled, access }.save()?;
    if enabled { start(&app)? } else { stop() }
    Ok(mcp_status())
}

/// Adds kPDF to an assistant's own settings, or takes it out.
#[tauri::command(async)]
pub fn mcp_connect(host: String, on: bool) -> Res<Status> {
    hosts().iter().find(|h| h.id == host).ok_or("No such app.")?.set(on)?;
    Ok(mcp_status())
}

fn exe() -> String {
    std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_else(|_| "kPDF".into())
}

pub struct Host {
    id: &'static str,
    name: &'static str,
    file: PathBuf,
    /// The app is there if this is.
    sign: PathBuf,
    toml: bool,
}

#[derive(Serialize)]
pub struct HostState {
    id: &'static str,
    name: &'static str,
    installed: bool,
    connected: bool,
}

fn hosts() -> Vec<Host> {
    let var = |k: &str| std::env::var_os(k).map(PathBuf::from).unwrap_or_default();
    let home = var(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
    let mut desktop = if cfg!(windows) {
        var("APPDATA").join("Claude")
    } else if cfg!(target_os = "macos") {
        home.join("Library/Application Support/Claude")
    } else {
        home.join(".config/Claude")
    };
    if cfg!(windows) && !desktop.is_dir() {
        // Claude from the Microsoft Store has a folder of its own.
        let packages = std::fs::read_dir(var("LOCALAPPDATA").join("Packages")).into_iter().flatten().flatten();
        if let Some(p) = packages.map(|p| p.path()).find(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("Claude_"))) {
            desktop = p.join("LocalCache").join("Roaming").join("Claude");
        }
    }
    let code = home.join(".claude.json");
    vec![
        Host { id: "desktop", name: "Claude app", file: desktop.join("claude_desktop_config.json"), sign: desktop, toml: false },
        Host { id: "code", name: "Claude Code", sign: code.clone(), file: code, toml: false },
        Host { id: "codex", name: "ChatGPT and Codex", file: home.join(".codex/config.toml"), sign: home.join(".codex"), toml: true },
    ]
}

impl Host {
    fn state(&self) -> HostState {
        let text = std::fs::read_to_string(&self.file).unwrap_or_default();
        let now = if self.toml {
            text.parse::<toml_edit::DocumentMut>().ok().and_then(|d| Some(d.get("mcp_servers")?.get("kpdf")?.get("command")?.as_str()?.to_string()))
        } else {
            serde_json::from_str::<Value>(&text).ok().and_then(|v| Some(v["mcpServers"]["kpdf"]["command"].as_str()?.to_string()))
        };
        HostState { id: self.id, name: self.name, installed: self.sign.exists(), connected: now.is_some_and(|c| c == exe()) }
    }

    fn set(&self, on: bool) -> Res<()> {
        let had = match std::fs::read_to_string(&self.file) {
            Ok(t) => Some(t),
            Err(x) if x.kind() == std::io::ErrorKind::NotFound => None,
            Err(x) => return Err(format!("{} could not be read: {x}", self.file.display())),
        };
        let command = on.then(exe);
        let text = had.as_deref().unwrap_or("");
        let new = if self.toml { edit_toml(text, command) } else { edit_json(text, command) }
            .ok_or_else(|| format!("{} is not written as expected, so it was left as it is.", self.file.display()))?;
        if had.is_some() {
            let mut kept = self.file.clone().into_os_string();
            kept.push(".before-kpdf");
            std::fs::copy(&self.file, kept).map_err(e)?;
        }
        write_atomic(&self.file, new.as_bytes())
    }
}

/// Only kPDF's own entry changes. None if the file is not what it should be.
fn edit_json(text: &str, command: Option<String>) -> Option<String> {
    let mut v: Value = if text.trim().is_empty() { json!({}) } else { serde_json::from_str(text).ok()? };
    let all = v.as_object_mut()?.entry("mcpServers").or_insert_with(|| json!({})).as_object_mut()?;
    match command {
        Some(c) => {
            all.insert("kpdf".into(), json!({ "command": c, "args": ["--mcp-server"] }));
        }
        None => {
            all.shift_remove("kpdf");
        }
    }
    serde_json::to_string_pretty(&v).ok().map(|s| s + "\n")
}

fn edit_toml(text: &str, command: Option<String>) -> Option<String> {
    let mut d: toml_edit::DocumentMut = text.parse().ok()?;
    let servers = d.entry("mcp_servers").or_insert_with(|| {
        let mut t = toml_edit::Table::new();
        t.set_implicit(true);
        toml_edit::Item::Table(t)
    });
    let servers = servers.as_table_mut()?;
    match command {
        Some(c) => {
            let mut t = toml_edit::Table::new();
            t["command"] = toml_edit::value(c);
            t["args"] = toml_edit::value(toml_edit::Array::from_iter(["--mcp-server"]));
            servers.insert("kpdf", toml_edit::Item::Table(t));
        }
        None => {
            servers.remove("kpdf");
        }
    }
    Some(d.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_call_needs_the_word_and_the_right_to() {
        let done: Dispatch = Arc::new(|tool, args| json!({ "result": [tool, args] }));
        let ask = |v: Value| answer(&v.to_string(), "word", &done);
        assert_eq!(ask(json!({ "token": "w0rd", "tool": "undo" })), json!({ "error": "Not allowed." }));
        assert_eq!(ask(json!({ "tool": "undo" })), json!({ "error": "Not allowed." }));
        assert_eq!(ask(json!({ "token": "word", "tool": "list_documents", "args": {} })), json!({ "result": ["list_documents", {}] }));
        assert!(ask(json!({ "token": "word", "tool": "format_disk" }))["error"].is_string());
        assert!(allowed("save_document", "read").is_err() && allowed("save_document", "edit").is_ok());
        assert!(allowed("open_document", "edit").is_err() && allowed("open_document", "full").is_ok());
        assert!(tools("read").len() < tools("edit").len() && tools("edit").len() < tools("full").len());
    }

    #[test]
    fn only_our_entry_changes_in_their_files() {
        let j = r#"{"z": 1, "mcpServers": {"other": {"command": "x"}}, "a": [1.5]}"#;
        let on = edit_json(j, Some("/k".into())).unwrap();
        let v: Value = serde_json::from_str(&on).unwrap();
        assert_eq!((&v["mcpServers"]["kpdf"]["command"], &v["mcpServers"]["other"]["command"]), (&json!("/k"), &json!("x")));
        assert!(on.find("\"z\"").unwrap() < on.find("\"a\"").unwrap());
        assert_eq!(serde_json::from_str::<Value>(&edit_json(&on, None).unwrap()).unwrap(), serde_json::from_str::<Value>(j).unwrap());
        assert!(edit_json("{broken", Some("/k".into())).is_none() && edit_json("[]", None).is_none());
        let t = "# mine\nmodel = \"m\"\n\n[mcp_servers.other]\ncommand = \"x\" # keep\n";
        let on = edit_toml(t, Some("C:\\k\\k.exe".into())).unwrap();
        assert!(on.starts_with(t) && on.contains("[mcp_servers.kpdf]"), "{on}");
        assert_eq!(edit_toml(&on, None).unwrap(), t);
        assert!(edit_toml("= broken", Some("/k".into())).is_none());
    }
}
