#!/usr/bin/env node
// Claims check (M4-01): every number in a document's prose must be backed by a row of the claims
// ledger, and every ledger row must be found both in the document and in its tracked source file.
//
//   node scripts/check-claims.mjs README.md docs/evidence/claims.md
//
// Ledger format (docs/evidence/claims.md): a table whose header row starts with `| ID | README text |`
// and has the columns ID, README text, Value, Source, Source text. Each cell may wrap text in backticks;
// they are stripped. A second table, headed `| Identifier | Why |`, lists names that contain digits but
// are not claims (product and standard names, versions of tools).
//
// Checks:
//   1. README text occurs in the document (whitespace-insensitive) and contains Value.
//   2. Source is a tracked file that M4-CLEANUP does not untrack, and Source text occurs in it and
//      contains Value.
//   3. Every number in the document's prose lies inside a ledger README text or an identifier.
//      Not prose: fenced code, inline code, HTML comments, link targets, and the generated accuracy
//      block (`<!-- accuracy:begin -->` … `<!-- accuracy:end -->`), which
//      `npx tsx evals/accuracy/readme-snippet.ts --check README.md` verifies against its report.
//   4. Wording: no "will accept", "will reject" or "guaranteed compliant"; a sentence that names Swift
//      and a date must say the date was deferred or postponed, or that no new date is set.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const [docPath = "README.md", ledgerPath = "docs/evidence/claims.md"] = process.argv.slice(2);
const UNTRACKED_BY_CLEANUP = [
  /^PROJECT\.md$/,
  /^WORKFLOW\.md$/,
  /^CLAUDE\.md$/,
  /^\.github\/plan\//,
];

const errors = [];
const doc = readFileSync(docPath, "utf8");
const ledger = readFileSync(ledgerPath, "utf8");
const tracked = new Set(
  execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean),
);

/** Escape a phrase into a regex that matches it with any run of whitespace between words. */
function phraseRegex(phrase) {
  const parts = phrase
    .trim()
    .split(/\s+/)
    .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(parts.join("\\s+"), "g");
}

function stripTicks(cell) {
  const t = cell.trim();
  return t.startsWith("`") && t.endsWith("`") && t.length > 1 ? t.slice(1, -1) : t;
}

/** Rows of the first table whose header starts with the given cells. */
function tableRows(text, headerStart) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.replace(/\s+/g, " ").startsWith(headerStart));
  if (start < 0) return [];
  const rows = [];
  for (let i = start + 2; i < lines.length && lines[i].trim().startsWith("|"); i++) {
    // Split on pipes that are not escaped as \|.
    const cells = lines[i]
      .trim()
      .slice(1, -1)
      .split(/(?<!\\)\|/)
      .map((c) => stripTicks(c.replace(/\\\|/g, "|")));
    rows.push({ line: i + 1, cells });
  }
  return rows;
}

const claims = tableRows(ledger, "| ID | README text |").map(({ line, cells }) => {
  const [id, readmeText, value, source, sourceText] = cells;
  return { line, id, readmeText, value, source, sourceText };
});
const identifiers = tableRows(ledger, "| Identifier | Why |").map(({ cells }) => cells[0]);
if (claims.length === 0)
  errors.push(`${ledgerPath}: no claims table (header "| ID | README text |")`);

// Mask everything that is not prose with spaces, keeping offsets.
function mask(text) {
  let out = text;
  const blank = (m) => m.replace(/[^\n]/g, " ");
  out = out.replace(/<!-- accuracy:begin -->[\s\S]*?<!-- accuracy:end -->/g, blank);
  out = out.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, blank);
  out = out.replace(/<!--[\s\S]*?-->/g, blank);
  out = out.replace(/`[^`\n]+`/g, blank);
  out = out.replace(/\]\([^)\s]+\)/g, blank);
  out = out.replace(/<https?:\/\/[^>\s]+>/g, blank);
  out = out.replace(/^(\s*)\d+\.(?=\s)/gm, blank); // ordered-list markers
  return out;
}
const prose = mask(doc);

// 1 and 2: ledger rows.
const covered = [];
const fileCache = new Map();
for (const c of claims) {
  const where = `${ledgerPath}:${c.line} ${c.id}`;
  if (!c.readmeText || !c.value || !c.source || !c.sourceText) {
    errors.push(`${where}: a cell is empty`);
    continue;
  }
  if (!c.readmeText.includes(c.value))
    errors.push(`${where}: README text does not contain value "${c.value}"`);
  if (!c.sourceText.includes(c.value))
    errors.push(`${where}: source text does not contain value "${c.value}"`);
  const hits = [...doc.matchAll(phraseRegex(c.readmeText))];
  // The ledger is the README's. Another document (a blog or social post, M4-04) quotes a subset of it, so
  // a row it does not use is not an error there; only the README must contain every row.
  // Any other ledger (e.g. docs/evidence/kiro-claims.md, generated for one document) stays strict.
  const subsetOfReadmeLedger =
    !/(^|\/)README\.md$/.test(docPath) && /(^|\/)docs\/evidence\/claims\.md$/.test(ledgerPath);
  if (hits.length === 0 && !subsetOfReadmeLedger)
    errors.push(`${where}: README text not found in ${docPath}: "${c.readmeText}"`);
  for (const h of hits) covered.push([h.index, h.index + h[0].length]);

  if (UNTRACKED_BY_CLEANUP.some((re) => re.test(c.source))) {
    errors.push(`${where}: source ${c.source} is untracked by M4-CLEANUP; cite a file that stays`);
  } else if (!tracked.has(c.source) || !existsSync(c.source)) {
    errors.push(`${where}: source ${c.source} is not a tracked file`);
  } else {
    if (!fileCache.has(c.source)) fileCache.set(c.source, readFileSync(c.source, "utf8"));
    if (!phraseRegex(c.sourceText).test(fileCache.get(c.source))) {
      errors.push(`${where}: source text not found in ${c.source}: "${c.sourceText}"`);
    }
  }
}
for (const id of identifiers) {
  for (const h of doc.matchAll(phraseRegex(id))) covered.push([h.index, h.index + h[0].length]);
}

// 3: every number in prose is covered.
const lineOf = (i) => doc.slice(0, i).split("\n").length;
const NUMBER = /(?<![\w.@/-])\d[\d,.:/-]*\d%?|(?<![\w.@/-])\d%?(?![\w])/g;
for (const m of prose.matchAll(NUMBER)) {
  const end = m.index + m[0].length;
  if (/[A-Za-z_]/.test(prose[end] ?? "")) continue; // part of a name such as 4x35 or v2
  const ok = covered.some(([s, e]) => m.index >= s && end <= e);
  if (!ok) errors.push(`${docPath}:${lineOf(m.index)}: "${m[0]}" is not in the claims ledger`);
}

// 4: wording.
const FORBIDDEN = /will\s+(accept|reject)|guaranteed\s+compliant/gi;
for (const m of doc.matchAll(FORBIDDEN)) {
  errors.push(`${docPath}:${lineOf(m.index)}: forbidden wording "${m[0]}"`);
}
const DATE =
  /\b\d{1,2}\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}\b|\b\d{4}-\d{2}-\d{2}\b|\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\b/;
const NOT_SET = /deferred|postponed|not set|no new date|no date|delayed/i;
let offset = 0;
for (const sentence of prose.split(/(?<=[.!?])\s+|\n\s*\n|\n\s*[-*|]/)) {
  const at = doc.indexOf(sentence.trim().slice(0, 20), offset);
  if (at >= 0) offset = at;
  if (/\bswift\b/i.test(sentence) && DATE.test(sentence) && !NOT_SET.test(sentence)) {
    errors.push(
      `${docPath}:${lineOf(offset)}: a sentence gives a Swift date without saying it is not set: "${sentence.trim().replace(/\s+/g, " ")}"`,
    );
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`check-claims: ${e}`);
  console.error(`check-claims: FAIL (${errors.length} problem(s))`);
  process.exit(1);
}
console.log(
  `check-claims: OK (${claims.length} claims, ${identifiers.length} identifiers, ${docPath})`,
);
