#!/bin/sh
# KhervePDF-React — GPL-3.0-or-later. See LICENSE.
# scripts/release.sh FOLDER — gathers the installers of the pushed HEAD in
# FOLDER: Windows and Linux from the finished "Installers" run of the same
# commit, both Mac DMGs built here. With a second argument, a file of notes,
# it also publishes them, in gkerherve/KhervePDF: that is where every
# KhervePDF and kPDF looks for updates, by these exact names.
set -eu
mkdir -p "$1"; OUT=$(cd "$1" && pwd); NOTES=${2:-}
[ -z "$NOTES" ] || NOTES=$(cd "$(dirname "$NOTES")" && pwd)/$(basename "$NOTES")
cd "$(dirname "$0")/.."
[ -z "$(git status --porcelain)" ] || { echo "commit first" >&2; exit 1; }
SHA=$(git rev-parse HEAD); git fetch -q origin
[ "$SHA" = "$(git rev-parse origin/dev)" ] || { echo "push first" >&2; exit 1; }
V=v$(node -p "require('./package.json').version.split('.')[0]")
if [ ! -s "$OUT/commit" ] || [ "$(cat "$OUT/commit")" != "$SHA" ]; then
  RUN=$(gh run list --workflow build.yml --commit "$SHA" --status success -L 1 --json databaseId -q '.[0].databaseId')
  [ -n "$RUN" ] || { echo "no finished run for $V: gh workflow run build.yml --ref dev" >&2; exit 1; }
  rm -rf "$OUT/run"; gh run download "$RUN" -D "$OUT/run"
  cp "$OUT"/run/windows/*/*-setup.exe "$OUT/KhervePDF-Setup.exe" 2>/dev/null || cp "$OUT"/run/windows/*-setup.exe "$OUT/KhervePDF-Setup.exe"
  for a in amd64 arm64; do cp $(find "$OUT/run/linux-$a" -name '*.deb') "$OUT/KhervePDF-linux-$a.deb"; done
  # Not target/release: a kPDF may be running from there. CI: no Finder scripting.
  export CARGO_TARGET_DIR="$PWD/src-tauri/target/dmg"
  for t in aarch64:arm64 x86_64:x86_64; do
    B="$CARGO_TARGET_DIR/${t%:*}-apple-darwin/release/bundle"; rm -rf "$B"
    CI=true npx tauri build --target "${t%:*}-apple-darwin" --bundles app,dmg
    codesign --verify --deep --strict "$B/macos/kPDF.app"
    lipo -archs "$B/macos/kPDF.app/Contents/MacOS/khervepdf" | grep -qx "${t#*:}"
    cp "$B"/dmg/*.dmg "$OUT/KhervePDF-macOS-${t#*:}.dmg"
  done
  (cd "$OUT" && shasum -a 256 KhervePDF-* | tee SHA256SUMS.txt)
  echo "$SHA" > "$OUT/commit"
fi
[ -n "$NOTES" ] || exit 0
[ -s "$NOTES" ]
git tag -f "$V" "$SHA"; git push -q origin "refs/tags/$V"
gh release create "$V" -R gkerherve/KhervePDF --title "kPDF $V" --notes-file "$NOTES" --latest "$OUT"/KhervePDF-* "$OUT/SHA256SUMS.txt"
