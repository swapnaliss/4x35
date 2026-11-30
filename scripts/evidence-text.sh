#!/usr/bin/env bash
# Extract the text of each local evidence capture (data/raw/evidence/, gitignored) into
# docs/evidence/<name>.txt for the copied-text guard (packages/rulepacks/test/no-copied-text.test.ts).
# The .txt files hold third-party text: they are gitignored and must never be committed.
# Needs pdftotext (poppler-utils) for PDFs and python3 for HTML.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
SRC=data/raw/evidence
OUT=docs/evidence
[ -d "$SRC" ] || { echo "no $SRC: download the evidence first (docs/evidence/README.md)" >&2; exit 1; }
command -v pdftotext >/dev/null || { echo "pdftotext not found (poppler-utils)" >&2; exit 1; }
n=0
for f in "$SRC"/*; do
  [ -f "$f" ] || continue
  base=$(basename "$f"); name="${base%.*}"
  case "$f" in
    *.pdf) pdftotext -layout "$f" "$OUT/$name.txt" ;;
    *.html|*.htm)
      python3 -I -c '
import html, re, sys
t = open(sys.argv[1], encoding="utf-8", errors="replace").read()
t = re.sub(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>", " ", t)
t = html.unescape(re.sub(r"(?s)<[^>]+>", "\n", t))
open(sys.argv[2], "w", encoding="utf-8").write("\n".join(l.strip() for l in t.splitlines() if l.strip()))
' "$f" "$OUT/$name.txt" ;;
    *.txt|*.md) cp "$f" "$OUT/$name.txt" ;;
    *) continue ;;
  esac
  n=$((n + 1))
done
echo "$n captures -> $OUT/*.txt (gitignored)"
