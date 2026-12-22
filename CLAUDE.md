# kPDF (KhervePDF-React)

A PDF viewer and editor: Rust engine (MuPDF, through the `mupdf` crate) in a Tauri 2 window, React 19 interface. It succeeds the Python KhervePDF, which stays in `../KhervePDF` as the reference for behaviour. Shown name: **kPDF**.

## Commands
- `npm run tauri dev` runs it; `npm run tauri build` packages it.
- `npx tsc -b`, `npx vitest run`, `cd src-tauri && cargo test --test engine` must all pass before a commit.
- In a browser on real PDFs: `cd src-tauri && cargo run --example bridge -- file.pdf`, then `npm run dev` and http://localhost:5184. No file dialogs there.
- `node scripts/icon/make.mjs` draws the app icon and the starting image (public/splash.png, shown by src/ui/Splash.tsx); `npx tauri icon public/icon.png` makes its sizes.
- To try a build without touching the settings of the installed app, give it its own identifier: `npm run tauri build -- --debug --bundles app --config '{"identifier":"com.kerherve.kpdf-test","productName":"kPDF Test"}'`.

## Shape
- `src-tauri/src/engine/`: every PDF operation. MuPDF objects never leave one thread (`engine::run`). Undo is a snapshot of the file's bytes. Coordinates are points from the top left of the page as shown.
- `src-tauri/src/commands.rs`: the `pdf` command, one `Op` per operation. An operation that changes the document returns the new `DocInfo`, whose `rev` tells the interface to draw again.
- `engine/compare.rs`, `engine/ocr.rs`: Compare and Recognise Text. The Mac reader (Vision) can hang system-wide: it runs in a process of its own (`--read-page`) with a time limit, then Tesseract or the quick reader.
- `engine/crypto.rs` (certificates, CMS), `engine/sign.rs` (in the PDF), `src/ui/Sign.tsx`: certificate signatures. A signature is added after the file's bytes; `Doc.signed` keeps a signed file's bytes so that an unchanged save writes them back. Check changes with `openssl cms -verify` or pyHanko, not only with kPDF. Never call MuPDF's `needs_password` on an open document: it loses the key.
- `src-tauri/src/versions.rs`, `src/app/history.ts`: History. Copies of each save in the app's data folder (50 or 500 MB a document, the first always kept); git around the file is only read.
- Assistants (MCP): `kPDF --mcp-server` (`src-tauri/src/mcp_server.rs`) is what Claude starts; it passes calls to the open window (`mcp.rs`, then `src/mcp/tools.ts`). `src/mcp/tools.json` lists the tools and who may use them. The main window has `backgroundThrottling` off, as it works for an assistant while covered. `KPDF_STATE_DIR` gives a test its own settings and socket. There is no assistant inside the app, by the owner's choice.
- `src-tauri/src/quit.rs`: Cmd+Q and the Dock ask about unsaved changes.
- `src-tauri/src/oldapp.rs`: the recent files of the Python app, brought over once; its settings are only read.
- `src/app/`: state (`store.ts`), what each command does (`actions.ts`), files, view, print, speech, updates.
- `src/ui/ribbonModel.ts`: every command, tab, shortcut and stamp. A command marked `later` shows greyed: KherveRef.
- `src/viewer/`: the pages and what the mouse does on them.
- Tauri takes file drops, so HTML drag and drop does not work in the window: use pointer events.

## Rules
- Work on `dev`. The version is the number of commits, counted on from 96 so that the first is v97 and existing KhervePDF copies (v0.x) see it as newer. The hooks in `.githooks` keep it.
- Commit subject: `v<N>: <type>: <what>`, under 70 characters; types feat, fix, refactor, style, docs, perf.
- Files stay under about 1500 lines and start with the licence header.
- A release: push, `gh workflow run build.yml --ref dev` (Windows, Linux), then `scripts/release.sh FOLDER` (gathers, builds both Mac DMGs) and again with a notes file to publish. The source is in gkerherve/KhervePDF-React, the releases in gkerherve/KhervePDF.
- No release or push without the owner's approval. A release must keep the asset names KhervePDF's updater looks for: `KhervePDF-Setup.exe`, `KhervePDF-macOS-arm64.dmg`, `KhervePDF-macOS-x86_64.dmg`.
