/**
 * Builds the committed dataset extracts the generator reads (M2-24): `lists/geonames.ts` and
 * `lists/japan-post.ts`. Run once by hand (`npm run extract -w packages/synth [-- --raw <dir>]`)
 * after `scripts/data/fetch-geonames.sh` and `scripts/data/fetch-japanpost.sh` filled `data/raw/`.
 *
 * The M2-11 loader has no file output yet, so this reads the same pinned raw files it will load
 * (the sha256 in `data/sources.json` is checked first) and keeps a small, deterministic sample per
 * country: GeoNames postal codes (CC-BY 4.0) and Japan Post KEN_ALL_ROME (no copyright claimed).
 * The generator never touches the database or the network.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import iconv from "iconv-lite";
import { COUNTRIES } from "../lists/countries.js";

const REPO = fileURLToPath(new URL("../../../../", import.meta.url));
const LISTS = join(REPO, "packages/synth/lists");
/** Places kept per country. */
const PER_COUNTRY = 32;
/** Longest place name kept: a town plus a short postcode must still fit a 35-character line. */
const MAX_PLACE = 26;

interface Source {
  readonly id: string;
  readonly file: string;
  readonly sha256: string;
  readonly retrieved: string;
  readonly url: string;
}

function source(id: string): Source {
  const all = JSON.parse(readFileSync(join(REPO, "data/sources.json"), "utf8")) as Source[];
  const s = all.find((x) => x.id === id);
  if (!s) throw new Error(`extract: ${id} missing from data/sources.json`);
  return s;
}

function readPinned(rawDir: string, s: Source): Buffer {
  const path = join(rawDir, s.file);
  const bytes = readFileSync(path);
  const got = createHash("sha256").update(bytes).digest("hex");
  if (got !== s.sha256) throw new Error(`extract: ${s.file} sha256 ${got} != pinned ${s.sha256}`);
  return execFileSync("unzip", ["-p", path], { maxBuffer: 512 * 1024 * 1024 });
}

/** Evenly spaced picks from a list sorted by code point, so the sample spans the whole country. */
function spread<T>(items: readonly T[], n: number): T[] {
  if (items.length <= n) return [...items];
  return Array.from({ length: n }, (_, i) => items[Math.floor((i * items.length) / n)] as T);
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function geonames(rawDir: string): { src: Source; places: Record<string, string[][]> } {
  const src = source("geonames-postal");
  const text = readPinned(rawDir, src).toString("utf8");
  // JP comes from Japan Post (kanji and romaji in one record), not from GeoNames.
  const wanted = new Set<string>(COUNTRIES.map((c) => c.code).filter((c) => c !== "JP"));
  const byCountry = new Map<string, Map<string, string[]>>();
  for (const line of text.split("\n")) {
    const f = line.split("\t");
    const [cc, postcode, rawPlace, admin1 = "", admin1Code = ""] = f;
    // CEDEX codes are business-mail codes, not a place.
    if (!cc || !postcode || !wanted.has(cc) || /CEDEX/i.test(postcode)) continue;
    // Runs of spaces in a few GeoNames names are collapsed (the only change made to a value).
    const place = (rawPlace ?? "").replace(/\s+/g, " ").trim();
    // Places named after an organisation (a bank, a university) are skipped: no real party names.
    if (
      place === "" ||
      /\b(AG|GmbH|mbH|KG|eG|SA|SpA|Srl|BV|NV|AB|AS|Oy|Ltd|Inc|Embassy|Corporation|Company)\b|bank\b|universit|finanzamt|agentur|arbeit|\bUBS\b|radio|bible|\bCpo\b|\bPF\b|holding|edition|technica|pharma|versicherung|krankenkasse|\bIKK\b|\bHUK\b|\bAOK\b|\bDAK\b|barmer|generali|amt$|gericht|verwaltung|kreiswehr|polizei|^Stadt |\bCEDEX\b/i.test(
        place,
      )
    )
      continue;
    if ([...place].length > MAX_PLACE || /[0-9()]/.test(place)) continue;
    const m = byCountry.get(cc) ?? new Map<string, string[]>();
    const key = `${postcode}\t${place}`;
    if (!m.has(key)) m.set(key, [postcode, place, admin1, admin1Code]);
    byCountry.set(cc, m);
  }
  const places: Record<string, string[][]> = {};
  for (const cc of [...byCountry.keys()].sort(cmp)) {
    const all = [...(byCountry.get(cc)?.entries() ?? [])].sort((a, b) => cmp(a[0], b[0]));
    // Prefer places with two or more postcodes: a single-postcode entry is often a large receiver
    // (an office, an agency) rather than a town. Countries with too few fall back to all entries.
    const codes = new Map<string, number>();
    for (const [, v] of all) codes.set(v[1] ?? "", (codes.get(v[1] ?? "") ?? 0) + 1);
    const towns = all.filter(([, v]) => (codes.get(v[1] ?? "") ?? 0) >= 2);
    const rows = towns.length >= PER_COUNTRY * 2 ? towns : all;
    // HK holds one placeholder row only (BL-01 7130373522): no usable data.
    if (rows.length < PER_COUNTRY / 2) continue;
    places[cc] = spread(rows, PER_COUNTRY).map(([, v]) => v);
  }
  return { src, places };
}

function japanPost(rawDir: string): { src: Source; rows: string[][] } {
  const src = source("japanpost-roman");
  const text = iconv.decode(readPinned(rawDir, src), "Shift_JIS");
  const rows: string[][] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const f = line.split(",").map((c) => c.replace(/^"|"$/g, ""));
    if (f.length !== 7) continue;
    const [postcode, pref, city, town, prefR, cityR, townR] = f as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    // Catch-all rows ("以下に掲載がない場合") and ranges in brackets are not one place.
    if (/以下に掲載|（|\(|、|～|・|\s/.test(town + city + pref) || town === "" || townR === "")
      continue;
    if ([...`${townR} ${cityR}`].length > 30 || [...`${cityR} ${prefR}`].length > 30) continue;
    if (seen.has(postcode)) continue;
    seen.add(postcode);
    rows.push([postcode, pref, city, town, prefR, cityR, townR]);
  }
  rows.sort((a, b) => cmp(a[0] ?? "", b[0] ?? ""));
  return { src, rows: spread(rows, PER_COUNTRY) };
}

const HEADER = (s: Source, what: string): string =>
  [
    `// GENERATED by packages/synth/src/extract.ts: do not edit. ${what}`,
    `// Source: ${s.url} (retrieved ${s.retrieved}, sha256 ${s.sha256}).`,
    "",
  ].join("\n");

function main(): void {
  const i = process.argv.indexOf("--raw");
  const rawDir = i >= 0 ? (process.argv[i + 1] ?? "") : join(REPO, "data/raw");
  const g = geonames(rawDir);
  writeFileSync(
    join(LISTS, "geonames.ts"),
    `${HEADER(g.src, "Postal code data from GeoNames (https://www.geonames.org), CC-BY 4.0.")}` +
      "/** Per country: [postcode, place, admin1 name, admin1 code], sorted by postcode. */\n" +
      `export const GEONAMES_SHA256 = ${JSON.stringify(g.src.sha256)};\n` +
      `export const GEONAMES: Readonly<Record<string, readonly (readonly [string, string, string, string])[]>> = ${JSON.stringify(g.places)};\n`,
  );
  const j = japanPost(rawDir);
  writeFileSync(
    join(LISTS, "japan-post.ts"),
    `${HEADER(j.src, "Postal code data from Japan Post (日本郵便株式会社); no copyright claimed.")}` +
      "/** [postcode, prefecture, city, town (kanji), prefecture, city, town (romaji)]. */\n" +
      `export const JAPAN_POST_SHA256 = ${JSON.stringify(j.src.sha256)};\n` +
      `export const JAPAN_POST: readonly (readonly [string, string, string, string, string, string, string])[] = ${JSON.stringify(j.rows)};\n`,
  );
  const counts = Object.entries(g.places).map(([cc, v]) => `${cc}:${v.length}`);
  console.log(`extract: geonames ${counts.join(" ")}; japan-post ${j.rows.length}`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) main();
