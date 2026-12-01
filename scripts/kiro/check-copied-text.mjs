#!/usr/bin/env node
/**
 * P-AUTH-1 (spec kiro-automation, ADR 0009): a pack shares no run of 12 or more consecutive words
 * with the guide text captured in `docs/evidence/`.
 *
 *   node scripts/kiro/check-copied-text.mjs <file> [<capture.txt> ...] [--root <dir>]
 *
 * `<file>` is a pack JSON, a pack test-fixture JSON (`{"pack": "<id>@<version>", …}`: checked against
 * that pack's sources), or any text file (a transcript). With no capture given, the captures are
 * resolved from the file's `sources[].evidence`:
 *   - `docs/evidence/sources.json#<id>` -> `docs/evidence/<local_file basename>.txt`, the text extract
 *     made by `scripts/evidence-text.sh` (gitignored third-party text, never committed). A source of
 *     kind `schema` (an XSD) or one whose download failed (`capture` set) has no guide text: skipped.
 *   - a path ending `.txt` -> that file (the synthetic test fixture uses this).
 *   - any other path (e.g. `docs/evidence/datasets.md`) is our own document: skipped.
 * Every string of the file is checked on its own, except the bibliographic fields of `sources`
 * (`url`, `title`, `docVersion`, `retrieved`, `evidence`), which cite the guide by name.
 *
 * Exit: 0 no copied run; 1 a copied run (each printed); 2 usage or unreadable input; 3 a capture the
 * file needs is missing (run `scripts/evidence-text.sh`).
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, REPO_ROOT, words } from "./lib.mjs";

export const WINDOW = 12;
const SOURCE_CITATION_KEYS = new Set(["id", "url", "title", "docVersion", "retrieved", "evidence"]);

/** Every `WINDOW`-word run of `text`, as space-joined strings. */
export function windows(text, size = WINDOW) {
  const w = words(text);
  const out = [];
  for (let i = 0; i + size <= w.length; i++) out.push(w.slice(i, i + size).join(" "));
  return out;
}

/** The first `size`-word run of `text` that also occurs in `capture` (both normalised), if any. */
export function copiedRun(text, capture, size = WINDOW) {
  const hay = new Set(windows(capture, size));
  return windows(text, size).find((run) => hay.has(run));
}

/** The checkable strings of a parsed JSON document, with their JSON paths. */
export function textsOf(doc) {
  const out = [];
  const walk = (v, path) => {
    if (typeof v === "string") out.push({ path, text: v });
    else if (Array.isArray(v)) {
      for (const [i, x] of v.entries()) walk(x, `${path}[${i}]`);
    } else if (v !== null && typeof v === "object") {
      const isSource = /^sources\[\d+\]$/.test(path);
      for (const [k, x] of Object.entries(v)) {
        if (k === "url" || (isSource && SOURCE_CITATION_KEYS.has(k))) continue;
        walk(x, path === "" ? k : `${path}.${k}`);
      }
    }
  };
  walk(doc, "");
  return out;
}

/** Resolves a source's `evidence` to a capture: `{ capture }`, `{ skip }` or `{ missing }`. */
export function captureFor(evidence, root) {
  const [path = "", anchor] = evidence.split("#");
  if (path.endsWith("sources.json") && anchor !== undefined) {
    const index = join(root, path);
    if (!existsSync(index)) return { missing: `${path} not found` };
    const entry = JSON.parse(readFileSync(index, "utf8")).find((s) => s.id === anchor);
    if (entry === undefined) return { missing: `${anchor} is not in ${path}` };
    if (entry.kind === "schema") return { skip: `${anchor}: a schema, not guide text` };
    if (entry.capture !== undefined || !entry.local_file) {
      return { skip: `${anchor}: no download (fetch blocked at capture time)` };
    }
    const name = basename(entry.local_file, extname(entry.local_file));
    const capture = `docs/evidence/${name}.txt`;
    return existsSync(join(root, capture))
      ? { capture }
      : { missing: `${capture} (for ${anchor}) not extracted: run scripts/evidence-text.sh` };
  }
  if (path.endsWith(".txt")) {
    return existsSync(join(root, path)) ? { capture: path } : { missing: `${path} not found` };
  }
  return { skip: `${path}: a project document, not a guide capture` };
}

/** The sources a file is checked against: its own, or (a fixture) its pack's. */
function sourcesOf(doc, root) {
  if (Array.isArray(doc?.sources)) return doc.sources;
  if (typeof doc?.pack === "string") {
    const at = doc.pack.lastIndexOf("@");
    const packFile = join(
      root,
      "packages/rulepacks/packs",
      doc.pack.slice(0, at),
      `${doc.pack.slice(at + 1)}.json`,
    );
    if (at > 0 && existsSync(packFile)) {
      return JSON.parse(readFileSync(packFile, "utf8")).sources ?? [];
    }
  }
  return [];
}

/**
 * Checks `file` against `captures` (repo-relative or absolute paths), or against the captures its
 * sources resolve to. Returns hits, the captures used, skipped sources and missing captures.
 */
export function checkFile(file, { root = REPO_ROOT, captures } = {}) {
  const raw = readFileSync(resolve(root, file), "utf8");
  let texts;
  let doc;
  if (file.endsWith(".json")) {
    doc = JSON.parse(raw);
    texts = textsOf(doc);
  } else texts = [{ path: "(text)", text: raw }];

  const used = [];
  const skipped = [];
  const missing = [];
  if (captures !== undefined && captures.length > 0) used.push(...captures);
  else {
    for (const s of sourcesOf(doc, root)) {
      if (typeof s?.evidence !== "string") continue;
      const r = captureFor(s.evidence, root);
      if (r.capture && !used.includes(r.capture)) used.push(r.capture);
      if (r.skip) skipped.push(r.skip);
      if (r.missing) missing.push(r.missing);
    }
  }

  const hits = [];
  for (const capture of used) {
    const capturePath = resolve(root, capture);
    if (!existsSync(capturePath)) {
      missing.push(`${capture} not found`);
      continue;
    }
    const hay = new Set(windows(readFileSync(capturePath, "utf8")));
    for (const t of texts) {
      for (const run of windows(t.text)) {
        if (hay.has(run)) {
          hits.push({ path: t.path, capture, run });
          break; // one report per string per capture is enough
        }
      }
    }
  }
  return { hits, captures: used, skipped, missing, strings: texts.length };
}

function main() {
  const { flags, positionals } = parseArgs(process.argv.slice(2));
  const [file, ...rest] = positionals;
  if (!file) {
    console.error("usage: check-copied-text.mjs <file> [<capture.txt> ...] [--root <dir>]");
    process.exit(2);
  }
  const root = resolve(typeof flags.root === "string" ? flags.root : REPO_ROOT);
  const explicit = [...rest, ...[flags.capture ?? []].flat()].filter((c) => typeof c === "string");
  let result;
  try {
    result = checkFile(file, { root, captures: explicit });
  } catch (e) {
    console.error(`check-copied-text: ${file}: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
  for (const s of result.skipped) console.log(`  skip  ${s}`);
  for (const h of result.hits) {
    console.error(`COPIED ${file} ${h.path}: ${WINDOW}-word run from ${h.capture}: "${h.run}"`);
  }
  for (const m of result.missing) console.error(`MISSING ${file}: ${m}`);
  if (result.hits.length > 0) process.exit(1);
  if (result.missing.length > 0) process.exit(3);
  if (result.captures.length === 0) {
    console.log(`ok    ${file}: no guide capture among its sources (${result.strings} strings)`);
  } else {
    console.log(
      `ok    ${file}: ${result.strings} strings, no ${WINDOW}-word run shared with ${result.captures.join(", ")}`,
    );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
