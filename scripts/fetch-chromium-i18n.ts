#!/usr/bin/env node
// chromium-i18n address metadata (Google libaddressinput Address Data Service, CC-BY 4.0; see
// NOTICE) -> packages/core/data/chromium-i18n/countries.json, the snapshot core's structuring
// pipeline reads (M2-10). Runs on Node 24 directly (type stripping; erasable syntax only).
//
//   node scripts/fetch-chromium-i18n.ts           download every country in the service's index plus
//                                                 ZZ (the defaults record) and rewrite the snapshot
//   node scripts/fetch-chromium-i18n.ts --check   no network: parse the committed snapshot and check it
//
// Only the fields core uses are kept, each exactly as served: key, name, fmt, lfmt, require, upper,
// zip, zipex, sub_keys, sub_names, sub_lnames, sub_isoids. The 30 raw per-country files of M0-08
// stay in data/chromium-i18n/ (pinned by sha256 in data/sources.json).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "packages", "core", "data", "chromium-i18n", "countries.json");
const BASE = "https://chromium-i18n.appspot.com/ssl-address/data";
const TIMEOUT_MS = 60_000;

export const FIELDS = [
  "key",
  "name",
  "fmt",
  "lfmt",
  "require",
  "upper",
  "zip",
  "zipex",
  "sub_keys",
  "sub_names",
  "sub_lnames",
  "sub_isoids",
] as const;

/** AC 4: these countries must have a `zip` pattern; HK and AE must have none. */
const NEED_ZIP = ["JP", "IN", "CN", "SG", "BR", "DE", "GB", "US", "FR", "NL", "ES", "IT"];
const NO_ZIP = ["HK", "AE"];

type CountryRecord = Partial<Record<(typeof FIELDS)[number], string>>;

interface Snapshot {
  source: string;
  licence: string;
  attribution: string;
  retrieved: string;
  fields: readonly string[];
  countries: Record<string, CountryRecord>;
}

function fail(message: string): never {
  console.error(`fetch-chromium-i18n: ${message}`);
  process.exit(1);
}

async function getJson(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const doc: unknown = await res.json();
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) {
    throw new Error(`${url} is not a JSON object`);
  }
  return doc as Record<string, unknown>;
}

function pick(cc: string, doc: Record<string, unknown>): CountryRecord {
  const out: CountryRecord = {};
  for (const f of FIELDS) {
    const v = doc[f];
    if (v === undefined) continue;
    if (typeof v !== "string") throw new Error(`${cc}: field ${f} is not a string`);
    out[f] = v;
  }
  if (cc !== "ZZ" && out.key !== cc) throw new Error(`${cc}: key is ${JSON.stringify(out.key)}`);
  return out;
}

async function download(): Promise<void> {
  const index = await getJson(BASE);
  if (typeof index.countries !== "string") fail("the index has no `countries` list");
  const codes = (index.countries as string).split("~").filter((c) => /^[A-Z]{2}$/.test(c));
  if (codes.length < 200) fail(`the index lists only ${codes.length} countries`);
  const countries: Record<string, CountryRecord> = {};
  for (const cc of [...codes, "ZZ"].sort()) {
    countries[cc] = pick(cc, await getJson(`${BASE}/${cc}`));
  }
  const snapshot: Snapshot = {
    source: `${BASE}/{CC}`,
    licence: "CC-BY-4.0",
    attribution: "Address metadata from Google's chromium-i18n libaddressinput project, CC-BY 4.0",
    retrieved: new Date().toISOString().slice(0, 10),
    fields: FIELDS,
    countries,
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(snapshot, null, 1)}\n`);
  console.log(`fetch-chromium-i18n: wrote ${Object.keys(countries).length} records to ${OUT}`);
  check();
}

function check(): void {
  let snap: Snapshot;
  try {
    snap = JSON.parse(readFileSync(OUT, "utf8")) as Snapshot;
  } catch (err) {
    fail(`cannot parse ${OUT}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(snap.retrieved ?? "")) fail("no retrieval date");
  const cs = snap.countries ?? {};
  if (!cs.ZZ) fail("no ZZ (defaults) record");
  for (const [cc, rec] of Object.entries(cs)) {
    for (const [k, v] of Object.entries(rec)) {
      if (!(FIELDS as readonly string[]).includes(k)) fail(`${cc}: unexpected field ${k}`);
      if (typeof v !== "string") fail(`${cc}: ${k} is not a string`);
    }
    if (rec.zip !== undefined) {
      try {
        new RegExp(`^(?:${rec.zip})$`, "i");
      } catch {
        fail(`${cc}: zip pattern does not compile`);
      }
    }
  }
  for (const cc of NEED_ZIP) if (!cs[cc]?.zip) fail(`${cc} has no zip pattern`);
  for (const cc of NO_ZIP) {
    if (!cs[cc]) fail(`${cc} is missing`);
    if (cs[cc].zip !== undefined) fail(`${cc} has a zip pattern; the snapshot says it has none`);
  }
  const n = Object.keys(cs).length;
  console.log(
    `fetch-chromium-i18n --check: ok · ${n} records (incl. ZZ) retrieved ${snap.retrieved} · ` +
      `zip present: ${NEED_ZIP.join(" ")} · no zip: ${NO_ZIP.join(" ")}`,
  );
}

if (process.argv.includes("--check")) check();
else await download();
