#!/usr/bin/env node
// Link and markdown check (M4-01):
//
//   node scripts/check-links.mjs README.md [--offline]
//
// - Relative links and images resolve to a tracked file or a directory holding tracked files.
// - No link to a file M4-CLEANUP untracks (PROJECT.md, WORKFLOW.md, CLAUDE.md, .github/plan/).
// - `#anchor` links match a heading (GitHub's slug rules).
// - External links return 2xx or 3xx (HEAD, then GET when HEAD is refused). `--offline` skips them.
// - Lint, as markdownlint's rules: MD045 (every image has alt text), MD001 (heading levels go up one
//   at a time), MD025 (a single top-level heading).
// Fenced code, inline code and HTML comments are ignored.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";

const args = process.argv.slice(2);
const offline = args.includes("--offline");
const docPath = args.find((a) => !a.startsWith("--")) ?? "README.md";
const UNTRACKED_BY_CLEANUP = [
  /^PROJECT\.md$/,
  /^WORKFLOW\.md$/,
  /^CLAUDE\.md$/,
  /^\.github\/plan(\/|$)/,
];

const raw = readFileSync(docPath, "utf8");
const blank = (m) => m.replace(/[^\n]/g, " ");
const text = raw
  .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, blank)
  .replace(/<!--[\s\S]*?-->/g, blank)
  .replace(/`[^`\n]+`/g, blank);
const lineOf = (i) => raw.slice(0, i).split("\n").length;
const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter(Boolean);
const errors = [];

// Headings: MD001, MD025, and anchor slugs.
const slugs = new Set();
let previous = 0;
let topLevel = 0;
for (const m of text.matchAll(/^(#{1,6})\s+(.+?)\s*#*\s*$/gm)) {
  const level = m[1].length;
  if (level === 1) topLevel++;
  if (previous > 0 && level > previous + 1) {
    errors.push(
      `${docPath}:${lineOf(m.index)}: MD001 heading jumps from h${previous} to h${level}`,
    );
  }
  previous = level;
  const slug = m[2]
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
  slugs.add(slug);
}
if (topLevel !== 1)
  errors.push(`${docPath}: MD025 expected one top-level heading, found ${topLevel}`);

// Links and images.
const links = [];
for (const m of text.matchAll(/(!?)\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
  links.push({ image: m[1] === "!", label: m[2], target: m[3], line: lineOf(m.index) });
}
for (const m of text.matchAll(/<(https?:\/\/[^>\s]+)>/g)) {
  links.push({ image: false, label: m[1], target: m[1], line: lineOf(m.index) });
}
for (const m of text.matchAll(/<img\b[^>]*>/gi)) {
  if (!/\balt\s*=\s*"[^"]+"/i.test(m[0]))
    errors.push(`${docPath}:${lineOf(m.index)}: MD045 <img> without alt text`);
}

const external = new Map();
for (const l of links) {
  if (l.image && l.label.trim() === "")
    errors.push(`${docPath}:${l.line}: MD045 image without alt text: ${l.target}`);
  if (/^https?:\/\//.test(l.target)) {
    if (!external.has(l.target)) external.set(l.target, l.line);
    continue;
  }
  if (/^mailto:/.test(l.target)) continue;
  const [pathPart, anchor] = l.target.split("#");
  if (pathPart === "") {
    if (!slugs.has(anchor)) errors.push(`${docPath}:${l.line}: no heading for #${anchor}`);
    continue;
  }
  const rel = relative(
    process.cwd(),
    normalize(join(dirname(docPath), decodeURIComponent(pathPart))),
  ).replace(/\/$/, "");
  if (UNTRACKED_BY_CLEANUP.some((re) => re.test(rel))) {
    errors.push(`${docPath}:${l.line}: links ${rel}, which M4-CLEANUP untracks`);
    continue;
  }
  const ok = tracked.some((f) => f === rel || f.startsWith(`${rel}/`));
  if (!ok) errors.push(`${docPath}:${l.line}: ${l.target} is not a tracked file or directory`);
}

async function status(url) {
  const opts = {
    redirect: "manual",
    signal: AbortSignal.timeout(20000),
    headers: { "user-agent": "check-links/1.0" },
  };
  let res = await fetch(url, { ...opts, method: "HEAD" });
  if (res.status >= 400) res = await fetch(url, { ...opts, method: "GET" });
  return res.status;
}

if (!offline) {
  await Promise.all(
    [...external].map(async ([url, line]) => {
      let code = 0;
      for (let attempt = 0; attempt < 2 && (code < 200 || code >= 400); attempt++) {
        try {
          code = await status(url);
        } catch (e) {
          code = 0;
          if (attempt === 1)
            errors.push(`${docPath}:${line}: ${url} failed: ${e.cause?.code ?? e.message}`);
        }
      }
      if (code >= 400) errors.push(`${docPath}:${line}: ${url} returned ${code}`);
      else if (code > 0) console.log(`  ${code} ${url}`);
    }),
  );
}

if (errors.length > 0) {
  for (const e of errors) console.error(`check-links: ${e}`);
  console.error(`check-links: FAIL (${errors.length} problem(s))`);
  process.exit(1);
}
console.log(
  `check-links: OK (${links.length} links, ${offline ? "external skipped" : `${external.size} external`}, ${docPath})`,
);
