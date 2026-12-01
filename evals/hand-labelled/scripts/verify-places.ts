/**
 * Check every GeoNames-sourced row of `places.ts` against the GeoNames postal file the repo fetches
 * (`data/raw/geonames-allCountries.zip`, `data/sources.json` id `geonames-postal`).
 *
 *   npx tsx evals/hand-labelled/scripts/verify-places.ts [data/raw/geonames-allCountries.zip | allCountries.txt]
 *
 * A row passes when GeoNames has its country and postcode, and the town (or, for postcode-less AE,
 * the community) appears in that row's place or admin names. HK rows (chromium-i18n areas and public
 * district names) are listed as not checked.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PLACES, type Place } from "./places.js";

type GeoRow = readonly string[];

function load(path: string): GeoRow[] {
  const text = path.endsWith(".zip")
    ? spawnSync("unzip", ["-p", path, "allCountries.txt"], { encoding: "utf8", maxBuffer: 1 << 30 })
        .stdout
    : readFileSync(path, "utf8");
  if (!text) throw new Error(`cannot read ${path}`);
  return text.split("\n").map((l) => l.split("\t"));
}

const fold = (s: string) => s.normalize("NFC").toLowerCase();

export function verify(
  places: readonly Place[],
  rows: readonly GeoRow[],
): { ok: Place[]; bad: Place[]; skipped: Place[] } {
  const ok: Place[] = [];
  const bad: Place[] = [];
  const skipped: Place[] = [];
  for (const p of places) {
    if (p.source === "chromium-i18n+public") {
      skipped.push(p);
      continue;
    }
    // SG: GeoNames' place is the street; AE (no postcodes): the community. Otherwise the town.
    const want = fold(p.cc === "SG" || p.pc === "" ? (p.area ?? p.town) : p.town).replace(
      /-shi$/u,
      "",
    );
    const hit = rows.some(
      (r) =>
        r[0] === p.cc &&
        (p.pc === "" || r[1] === p.pc) &&
        [r[2], r[3], r[5], r[7]].some((name) => name !== undefined && fold(name).includes(want)),
    );
    (hit ? ok : bad).push(p);
  }
  return { ok, bad, skipped };
}

function main(argv: readonly string[]): number {
  const path = argv[0] ?? "data/raw/geonames-allCountries.zip";
  const { ok, bad, skipped } = verify(PLACES, load(path));
  for (const p of bad) console.log(`NOT FOUND ${p.cc} ${p.pc} ${p.town}`);
  for (const p of skipped) console.log(`not checked (${p.source}) ${p.cc} ${p.town}`);
  console.log(
    `verify-places: ${ok.length} found · ${bad.length} not found · ${skipped.length} not checked`,
  );
  return bad.length === 0 ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
