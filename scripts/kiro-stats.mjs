#!/usr/bin/env node
// Kiro usage statistics for the write-up (M4-02). No dependency: Node only.
//
//   node scripts/kiro-stats.mjs --out docs/evidence/kiro-stats.json [--check-properties]
//   node scripts/kiro-stats.mjs --check-doc docs/kiro-writeup.md
//
// Counts, from the tracked tree: specs (`.kiro/specs/<capability>/requirements.md`), requirements
// (`Requirement <n>` / `R<n>` headings), tasks and ticked tasks (`- [ ]` / `- [x]` lines in
// tasks.md), hooks (`.kiro/hooks/*.json`), steering files (`.kiro/steering/*.md`), custom agents
// (`.kiro/agents/*.md`), and the rows of `docs/kiro-usage.md` (spec-task rows and action rows, by
// surface). It also maps every property named in a spec's design.md (`### Property <n>:` or
// `### P<n> ...` headings) to the test files that implement it:
//   1. a test file that contains the property's long id (for example `P-XML-1`), else
//   2. a test file named in the property's own section that exists, else
//   3. a test file named anywhere in the spec that contains the property's short id (`P1`, `E2`).
// `--check-properties` exits 1 and lists every property with no test file. A property that a spec
// moved to its "Not implemented (as built)" section (`### Not implemented: ...`) is no longer
// claimed: it is counted and listed in `not_implemented`, not mapped.
// `--out` also writes the write-up's claims ledger, `kiro-claims.md`, next to the stats file.
// `--check-doc <md>` exits 1 when the document quotes a number that is not a value in the stats
// file, or links a relative path that is not a tracked file.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SPECS = join(ROOT, ".kiro/specs");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

function tracked() {
  return execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
}

const TEST_RE = /\.(?:test|spec)\.(?:ts|tsx|mts|mjs|js)$/;
const TEST_REF_RE = /[\w@.-]+(?:\/[\w@.-]+)*\.(?:test|spec)\.(?:ts|tsx|mts|mjs|js)\b/g;
const LONG_ID_RE = /\bP-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*/g;
const SHORT_ID_RE = /\b[A-Z][0-9]{1,2}\b/g;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const idIn = (id, text) =>
  new RegExp(`(?<![\\w-])${escapeRe(id)}(?![\\w-]*[A-Za-z0-9])`).test(text);

/** Property headings with the text of their section, from one design.md. */
function properties(md) {
  const lines = md.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#{3,4}) (Property \d+:.*|P\d+ .*)$/.exec(lines[i]);
    if (!m) continue;
    let j = i + 1;
    while (j < lines.length && !/^#{1,4} /.test(lines[j])) j++;
    out.push({ heading: m[2].trim(), section: lines.slice(i + 1, j).join("\n") });
  }
  return out;
}

function mapProperties(files, testFiles) {
  const content = new Map(testFiles.map((f) => [f, read(f)]));
  const resolveRef = (ref) =>
    testFiles.filter((f) => (ref.includes("/") ? f.endsWith(ref) : basename(f) === ref));
  const refs = (text) =>
    [...new Set([...text.matchAll(TEST_REF_RE)].map((m) => m[0]))].flatMap(resolveRef);
  const result = [];
  for (const spec of specNames()) {
    const designPath = `.kiro/specs/${spec}/design.md`;
    if (!files.has(designPath)) continue;
    const specText = ["requirements.md", "design.md", "tasks.md"]
      .map((f) => `.kiro/specs/${spec}/${f}`)
      .filter((p) => files.has(p))
      .map(read)
      .join("\n");
    const specRefs = [...new Set(refs(specText))];
    for (const { heading, section } of properties(read(designPath))) {
      const longIds = [...new Set(heading.match(LONG_ID_RE) ?? [])];
      const shortIds = [...new Set(heading.replace(LONG_ID_RE, "").match(SHORT_ID_RE) ?? [])];
      const n = /^Property (\d+):/.exec(heading)?.[1];
      if (!shortIds.length && n) shortIds.push(`P${n}`);
      const allIds = [...shortIds, ...longIds];
      let tests = [];
      let via = "";
      for (const id of longIds) {
        tests = testFiles.filter((f) => idIn(id, content.get(f)));
        if (tests.length) {
          via = `id ${id}`;
          break;
        }
      }
      if (!tests.length) {
        const own = [...new Set(refs(section))];
        const withId = own.filter((f) => shortIds.some((id) => idIn(id, content.get(f))));
        tests = withId.length ? withId : own;
        if (tests.length) via = "named in the property section";
      }
      if (!tests.length) {
        tests = specRefs.filter((f) => allIds.some((id) => idIn(id, content.get(f))));
        if (tests.length) via = `named in the spec, contains ${allIds.join("/")}`;
      }
      if (!tests.length) {
        // A test file that names this spec (`.kiro/specs/<spec>` or `Feature: <spec>`) and the id.
        const tag = new RegExp(`(?:\\.kiro/specs/|Feature: )${escapeRe(spec)}(?![\\w-])`);
        tests = testFiles.filter(
          (f) => tag.test(content.get(f)) && allIds.some((id) => idIn(id, content.get(f))),
        );
        if (tests.length) via = `test names the spec and contains ${allIds.join("/")}`;
      }
      result.push({ spec, property: heading, tests: tests.sort(), via: via || null });
    }
  }
  return result;
}

function specNames() {
  return readdirSync(SPECS, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(SPECS, d.name, "requirements.md")))
    .map((d) => d.name)
    .sort();
}

const num = (s) => Number.parseFloat(s.replace(/,/g, ""));
const round2 = (n) => Math.round(n * 100) / 100;

function usageLog() {
  const log = read("docs/kiro-usage.md");
  const rows = log
    .split("\n")
    .filter((l) => /^\| 20\d\d-\d\d-\d\d \|/.test(l))
    .map((l) =>
      l
        .split("|")
        .slice(1, -1)
        .map((c) => c.trim()),
    );
  const specTaskRows = rows.filter((r) => r.length === 5);
  const actionRows = rows.filter((r) => r.length === 7);
  const bySurface = {};
  const versions = new Set();
  const balances = [];
  for (const [, , surface, , kiro, , balance] of actionRows) {
    for (const s of surface.split(/,|\+/).map((x) => x.replace(/\(.*\)/, "").trim())) {
      if (s) bySurface[s] = (bySurface[s] ?? 0) + 1;
    }
    for (const v of kiro.match(/\b\d+\.\d+\.\d+\b/g) ?? []) versions.add(v);
    const b = /^\d[\d,]*\.?\d*$/.exec(balance);
    if (b) balances.push(num(b[0]));
  }
  const ides = actionRows.filter((r) => /Kiro IDE/.test(r[3])).map((r) => r[1]);
  const web = actionRows.filter((r) => /Kiro Web/i.test(`${r[2]} ${r[3]}`));
  const pool = /pool of ([\d,]+)/.exec(log);
  return {
    rows: rows.length,
    spec_task_rows: specTaskRows.length,
    action_rows: actionRows.length,
    tickets: new Set(actionRows.map((r) => r[1].split(" ")[0])).size,
    rows_by_surface: Object.fromEntries(Object.entries(bySurface).sort()),
    ide_rows: ides.length,
    ide_tickets: [...new Set(ides)],
    kiro_versions: [...versions].sort(),
    web_rows: web.length,
    crew_rows: actionRows.filter((r) => /Crew/.test(r[2])).length,
    // The Balance column is the pool's used-credits reading after each action; it only grows.
    pool_credits: pool ? num(pool[1]) : null,
    pool_used_last_reading: balances.length ? Math.max(...balances) : null,
    pool_used_share_pct:
      balances.length && pool ? round2((Math.max(...balances) / num(pool[1])) * 100) : null,
  };
}

function stats() {
  const all = tracked();
  const files = new Set(all);
  const specs = specNames().map((name) => {
    const req = files.has(`.kiro/specs/${name}/requirements.md`)
      ? read(`.kiro/specs/${name}/requirements.md`)
      : "";
    const tasks = files.has(`.kiro/specs/${name}/tasks.md`)
      ? read(`.kiro/specs/${name}/tasks.md`)
      : "";
    return {
      name,
      requirements: (req.match(/^#{2,4} .*(?:Requirement \d+|\bR\d+\b)/gm) ?? []).length,
      tasks: (tasks.match(/^\s*- \[[ x~-]\]/gm) ?? []).length,
      tasks_ticked: (tasks.match(/^\s*- \[x\]/gm) ?? []).length,
    };
  });
  const sum = (k) => specs.reduce((n, s) => n + s[k], 0);
  const testFiles = all.filter((f) => TEST_RE.test(f) && !f.startsWith(".kiro/"));
  const props = mapProperties(files, testFiles);
  const inDir = (dir, ext) =>
    all.filter((f) => dirname(f) === dir && f.endsWith(ext)).map((f) => basename(f));
  const notImplemented = specNames().flatMap((spec) => {
    const p = `.kiro/specs/${spec}/design.md`;
    if (!files.has(p)) return [];
    return [...read(p).matchAll(/^#{3,4} Not implemented: (.*)$/gm)].map((m) => ({
      spec,
      property: m[1].trim(),
    }));
  });
  const steering = inDir(".kiro/steering", ".md");
  const hooks = inDir(".kiro/hooks", ".json");
  const agents = inDir(".kiro/agents", ".md");
  return {
    generated_by: "scripts/kiro-stats.mjs",
    specs: specs.length,
    requirements: sum("requirements"),
    tasks: sum("tasks"),
    tasks_ticked: sum("tasks_ticked"),
    specs_all_tasks_ticked: specs.filter((s) => s.tasks > 0 && s.tasks === s.tasks_ticked).length,
    specs_no_task_ticked: specs.filter((s) => s.tasks > 0 && s.tasks_ticked === 0).length,
    steering_files: steering.length,
    steering,
    hooks: hooks.length,
    hook_files: hooks,
    custom_agents: agents.length,
    agent_files: agents,
    properties: props.length,
    properties_superseded: props.filter((p) => /superseded/i.test(p.property)).length,
    properties_not_implemented: notImplemented.length,
    not_implemented: notImplemented,
    properties_with_test: props.filter((p) => p.tests.length).length,
    property_test_files: new Set(props.flatMap((p) => p.tests)).size,
    usage_log: usageLog(),
    // Not Kiro: the only real LLM spend of the build (M3-11 live eval), for the "other tools" section.
    live_llm_spend_usd: JSON.parse(read("evals/reports/llm-live.json")).ticketSpendUsd ?? null,
    per_spec: specs,
    property_map: props,
  };
}

/** Numbers quoted in prose: outside code spans, link targets and identifiers like P-XML-1 or R1. */
function proseNumbers(md) {
  const text = md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/\]\([^)]*\)/g, "] ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/^#+ .*$/gm, " ");
  const out = [];
  for (const m of text.matchAll(/(?<![\w.@#/-])\d[\d,]*(?:\.\d+)*(?![\w-]*[A-Za-z])/g)) {
    out.push(m[0].replace(/[.,]$/, ""));
  }
  return out;
}

function values(obj, acc = new Set()) {
  if (Array.isArray(obj)) for (const v of obj) values(v, acc);
  else if (obj && typeof obj === "object") for (const v of Object.values(obj)) values(v, acc);
  else if (typeof obj === "number") acc.add(String(obj));
  else if (typeof obj === "string" && /^\d+(?:\.\d+)*$/.test(obj)) acc.add(obj);
  return acc;
}

function checkDoc(docPath, statsPath) {
  const md = read(docPath);
  const known = values(JSON.parse(read(statsPath)));
  const problems = [];
  for (const n of proseNumbers(md)) {
    if (!known.has(n.replace(/,/g, ""))) problems.push(`number not in ${statsPath}: ${n}`);
  }
  const files = new Set(tracked());
  for (const m of md.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
    const target = m[1];
    if (/^[a-z]+:/.test(target)) continue;
    const rel = relative(ROOT, resolve(ROOT, dirname(docPath), target));
    const isDir = [...files].some((f) => f.startsWith(`${rel}/`));
    if (!files.has(rel) && !isDir) problems.push(`link not a tracked file: ${target}`);
  }
  return problems;
}

/** JSON as biome formats it: arrays of primitives on one line when the line fits in 100 columns. */
function toJson(value) {
  const text = JSON.stringify(value, null, 2).replace(
    /^( *)("[^"\n]*": )?\[\n((?: *(?:"(?:[^"\\\n]|\\.)*"|-?[\d.]+|true|false|null),?\n)+) *\]/gm,
    (whole, indent, key = "", items) => {
      const one = `${indent}${key}[${items
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .join(" ")}]`;
      return one.length <= 100 ? one : whole;
    },
  );
  return `${text}\n`;
}

const STATS = "docs/evidence/kiro-stats.json";
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The write-up's claims: a phrase of docs/kiro-writeup.md, the number in it, and the phrase of the
 * stats file that states it. Generated from the stats, so the ledger cannot drift: a changed count
 * changes the phrase, and check-claims fails until the write-up says the same.
 */
function claims(s) {
  const u = s.usage_log;
  const k = (key, v) => `"${key}": ${v}`;
  const log = `The usage log has ${u.rows} rows: ${u.action_rows} Kiro actions across ${u.tickets} tickets, plus ${u.spec_task_rows} spec task row`;
  const specs = `${s.specs} specs with ${s.requirements} requirements and ${s.tasks} tasks`;
  const pool = `pool of ${u.pool_credits} (${u.pool_used_share_pct} %)`;
  const surf = (name, word) => [
    `${name}: ${plural(u.rows_by_surface[name], word)}`,
    u.rows_by_surface[name],
    k(name, u.rows_by_surface[name]),
  ];
  const rows = [
    [specs, s.specs, k("specs", s.specs)],
    [specs, s.requirements, k("requirements", s.requirements)],
    [specs, s.tasks, k("tasks", s.tasks)],
    [
      `Of those tasks, ${s.tasks_ticked} are ticked`,
      s.tasks_ticked,
      k("tasks_ticked", s.tasks_ticked),
    ],
    [
      `${s.specs_all_tasks_ticked} specs have every task ticked`,
      s.specs_all_tasks_ticked,
      k("specs_all_tasks_ticked", s.specs_all_tasks_ticked),
    ],
    [
      `and ${s.specs_no_task_ticked} have none ticked`,
      s.specs_no_task_ticked,
      k("specs_no_task_ticked", s.specs_no_task_ticked),
    ],
    surf("Spec", "row"),
    [
      `holds ${plural(s.steering_files, "file")}`,
      s.steering_files,
      k("steering_files", s.steering_files),
    ],
    [`There are ${plural(s.hooks, "hook")}`, s.hooks, k("hooks", s.hooks)],
    [
      `spec task log has ${plural(u.spec_task_rows, "row")}`,
      u.spec_task_rows,
      k("spec_task_rows", u.spec_task_rows),
    ],
    [
      `There is ${s.custom_agents} custom agent`,
      s.custom_agents,
      k("custom_agents", s.custom_agents),
    ],
    surf("MCP settings", "row"),
    surf("PBT", "row"),
    [`still claim ${s.properties} properties`, s.properties, k("properties", s.properties)],
    [
      `${s.properties_with_test} of them map to a test file`,
      s.properties_with_test,
      k("properties_with_test", s.properties_with_test),
    ],
    [
      `across ${s.property_test_files} test files`,
      s.property_test_files,
      k("property_test_files", s.property_test_files),
    ],
    [
      `${s.properties_superseded} is marked superseded`,
      s.properties_superseded,
      k("properties_superseded", s.properties_superseded),
    ],
    [
      `keep ${s.properties_not_implemented} more properties`,
      s.properties_not_implemented,
      k("properties_not_implemented", s.properties_not_implemented),
    ],
    [
      `has ${plural(u.rows_by_surface.Power, "Power row")}`,
      u.rows_by_surface.Power,
      k("Power", u.rows_by_surface.Power),
    ],
    [`has ${plural(u.crew_rows, "Crew row")}`, u.crew_rows, k("crew_rows", u.crew_rows)],
    [`has ${plural(u.ide_rows, "Kiro IDE row")}`, u.ide_rows, k("ide_rows", u.ide_rows)],
    [log, u.rows, k("rows", u.rows)],
    [log, u.action_rows, k("action_rows", u.action_rows)],
    [log, u.tickets, k("tickets", u.tickets)],
    [log, u.spec_task_rows, k("spec_task_rows", u.spec_task_rows)],
    [
      `is ${u.pool_used_last_reading} credits used`,
      u.pool_used_last_reading,
      k("pool_used_last_reading", u.pool_used_last_reading),
    ],
    [pool, u.pool_credits, k("pool_credits", u.pool_credits)],
    [pool, u.pool_used_share_pct, k("pool_used_share_pct", u.pool_used_share_pct)],
    [`has ${plural(u.web_rows, "Kiro Web row")}`, u.web_rows, k("web_rows", u.web_rows)],
    [
      `USD ${s.live_llm_spend_usd}`,
      s.live_llm_spend_usd,
      k("live_llm_spend_usd", s.live_llm_spend_usd),
    ],
  ];
  for (const p of s.per_spec) {
    const text = `${p.name}/requirements.md) | ${p.requirements} | ${p.tasks} | ${p.tasks_ticked} |`;
    const src = `"name": "${p.name}", "requirements": ${p.requirements}, "tasks": ${p.tasks}, "tasks_ticked": ${p.tasks_ticked}`;
    for (const v of [p.requirements, p.tasks, p.tasks_ticked]) rows.push([text, v, src]);
  }
  return rows;
}

function ledger(s) {
  const cell = (x) => String(x).replace(/\|/g, "\\|");
  const id = (i) => `K-${String(i + 1).padStart(3, "0")}`;
  return [
    "# Claims ledger: Kiro write-up",
    "",
    "Generated by `node scripts/kiro-stats.mjs --out docs/evidence/kiro-stats.json`. Do not edit by hand.",
    "Every number in the prose of `docs/kiro-writeup.md`, with the phrase of",
    "`docs/evidence/kiro-stats.json` that states it. Checked with",
    "`node scripts/check-claims.mjs docs/kiro-writeup.md docs/evidence/kiro-claims.md`.",
    "",
    "## Claims",
    "",
    "| ID | README text | Value | Source | Source text |",
    "|---|---|---|---|---|",
    ...claims(s).map(
      ([t, v, src], i) => `| ${id(i)} | ${cell(t)} | ${v} | ${STATS} | ${cell(src)} |`,
    ),
    "",
    "## Identifiers",
    "",
    "| Identifier | Why |",
    "|---|---|",
    "| #99 | Pull request number |",
    "",
  ].join("\n");
}

function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const doc = arg("--check-doc");
  if (doc) {
    const problems = checkDoc(doc, arg("--stats") ?? "docs/evidence/kiro-stats.json");
    for (const p of problems) console.error(p);
    console.log(problems.length ? `${problems.length} problem(s)` : `${doc}: numbers and links ok`);
    return problems.length ? 1 : 0;
  }
  const s = stats();
  const out = arg("--out");
  if (out) {
    writeFileSync(resolve(ROOT, out), toJson(s));
    writeFileSync(resolve(ROOT, dirname(out), "kiro-claims.md"), ledger(s));
  }
  console.log(
    `specs ${s.specs}, requirements ${s.requirements}, tasks ${s.tasks_ticked}/${s.tasks} ticked, ` +
      `steering ${s.steering_files}, hooks ${s.hooks}, agents ${s.custom_agents}, ` +
      `properties ${s.properties_with_test}/${s.properties} with a test file, ` +
      `usage log rows ${s.usage_log.rows}`,
  );
  if (argv.includes("--check-properties")) {
    const missing = s.property_map.filter((p) => !p.tests.length);
    for (const p of missing) console.error(`no test file: ${p.spec}: ${p.property}`);
    if (missing.length) return 1;
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
