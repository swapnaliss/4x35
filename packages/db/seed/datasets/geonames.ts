/**
 * GeoNames postal codes seed (M2-11). allCountries.zip (CC-BY 4.0) → `geonames_postal`, keeping
 * country, postcode, place and the admin1–3 names and codes, values trimmed verbatim (empty → NULL).
 * AE and HK rows are excluded (M0-08 §5: bogus number pairs, one placeholder row); exact duplicate
 * rows inside a (country, postcode) group are dropped. The lookup key is core's `postcodeKey`.
 */
import { Readable } from "node:stream";
import { postcodeKey } from "@4x35/core";
import { type Database, decodeLines, type GeonamesInsert } from "@4x35/db";
import {
  BATCH,
  type LoadResult,
  type Log,
  loadVersion,
  type Obtained,
  obtain,
  obtainFixture,
  readSource,
  zipEntry,
} from "./common.ts";

/** Excluded at seed time (M0-08 §5); core's coverage list also never looks them up. */
export const GEONAMES_EXCLUDED = new Set(["AE", "HK"]);

export const GEONAMES_FIXTURE = "fixtures/datasets/geonames-sample.tsv";

const orNull = (v: string | undefined): string | null => {
  const t = v?.trim() ?? "";
  return t === "" ? null : t;
};

export type ParsedGeonames =
  | { readonly kind: "row"; readonly row: GeonamesInsert }
  | { readonly kind: "skip" }
  | { readonly kind: "excluded" };

/** One allCountries.txt line (tab-separated) → a row, a skipped line or an excluded country. */
export function parseGeonamesLine(line: string): ParsedGeonames {
  if (line.trim() === "") return { kind: "skip" };
  const f = line.split("\t");
  const country = orNull(f[0]);
  const postcode = orNull(f[1]);
  const place = orNull(f[2]);
  if (f.length < 9 || !country || !postcode || !place) return { kind: "skip" };
  if (GEONAMES_EXCLUDED.has(country)) return { kind: "excluded" };
  return {
    kind: "row",
    row: {
      country,
      postcode,
      postcode_key: postcodeKey(country, postcode),
      place,
      admin1_name: orNull(f[3]),
      admin1_code: orNull(f[4]),
      admin2_name: orNull(f[5]),
      admin2_code: orNull(f[6]),
      admin3_name: orNull(f[7]),
      admin3_code: orNull(f[8]),
    },
  };
}

export async function loadGeonames(
  db: Database,
  source: Obtained,
  lines: AsyncIterable<string>,
): Promise<LoadResult> {
  return loadVersion(db, "geonames-postal", source, async (loader, versionId) => {
    let rows = 0;
    let skipped = 0;
    let excluded = 0;
    let batch: GeonamesInsert[] = [];
    let group = "";
    let seen = new Set<string>();
    for await (const line of lines) {
      const parsed = parseGeonamesLine(line);
      if (parsed.kind === "excluded") excluded += 1;
      if (parsed.kind !== "row") {
        if (parsed.kind === "skip" && line.trim() !== "") skipped += 1;
        continue;
      }
      const r = parsed.row;
      const g = `${r.country}\t${r.postcode}`;
      if (g !== group) {
        group = g;
        seen = new Set();
      }
      const whole = JSON.stringify(r);
      if (seen.has(whole)) continue;
      seen.add(whole);
      batch.push(r);
      rows += 1;
      if (batch.length >= BATCH) {
        await loader.insertGeonames(versionId, batch);
        batch = [];
      }
    }
    await loader.insertGeonames(versionId, batch);
    return { rows, skipped, excluded };
  });
}

/** Seed GeoNames from the cached or downloaded zip, or from the committed extract. */
export async function seedGeonames(
  db: Database,
  opts: { fixtures: boolean; fresh: boolean; tmpDir: string },
  log: Log,
): Promise<LoadResult> {
  const spec = await readSource("geonames-postal");
  if (opts.fixtures) {
    const source = await obtainFixture(spec, GEONAMES_FIXTURE);
    return loadGeonames(db, source, decodeLines(Readable.from([source.bytes])));
  }
  const source = await obtain(spec, opts, log);
  return loadGeonames(db, source, decodeLines(zipEntry(source.bytes, /allCountries\.txt$/)));
}
