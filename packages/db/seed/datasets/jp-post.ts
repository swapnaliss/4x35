/**
 * Japan Post seed (M2-11). KEN_ALL_ROME.zip (Shift_JIS; postcode, prefecture/city/town in kanji and
 * romaji) → `jp_post`. Shift_JIS is decoded by the WHATWG `TextDecoder` that Node ships with full
 * ICU (`decodeLines` detects it), so no dependency is added. A long town name that Japan Post splits
 * over consecutive rows (the kanji town opens `（` and a later row closes it) is merged into one
 * record, kanji and romaji concatenated (BL-01 7130373165). Placeholder towns are stored verbatim;
 * core never uses them as a value or a corroboration.
 */
import { Readable } from "node:stream";
import { type Database, decodeLines, type JpPostInsert, parseCsvLine } from "@4x35/db";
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

export const JP_POST_FIXTURE = "fixtures/datasets/jp-post-sample.csv";

/** One KEN_ALL_ROME line → a record, or null for a line that cannot be one. */
export function parseJpPostLine(line: string): JpPostInsert | null {
  if (line.trim() === "") return null;
  const f = parseCsvLine(line).map((v) => v.trim());
  const [postcode, pk, ck, tk, pr, cr, tr] = f;
  if (f.length < 7 || !postcode || !/^\d{7}$/.test(postcode) || !pk || !ck) return null;
  return {
    postcode,
    prefecture_kanji: pk,
    city_kanji: ck,
    town_kanji: tk ?? "",
    prefecture_roman: pr ?? "",
    city_roman: cr ?? "",
    town_roman: tr ?? "",
  };
}

const unclosed = (s: string, open: string, close: string): boolean =>
  s.split(open).length > s.split(close).length;

/**
 * Whether a record continues on the next row. KEN_ALL_ROME cuts long kanji and romaji towns at a
 * fixed width, so either field may lose its closing bracket (M0-08: 1,514 kanji opens without a
 * close); a record is open while either field has an unclosed bracket.
 */
const opens = (r: JpPostInsert): boolean =>
  unclosed(r.town_kanji, "（", "）") || unclosed(r.town_roman, "(", ")");

/**
 * Merge split towns: while the pending record is open, the next row with the same postcode continues
 * it (kanji and romaji concatenated). A record still open when the postcode changes is emitted as it
 * stands. Only the town base before the bracket is ever used, so a merge can only hide a record
 * (no value), never make one up.
 */
export async function* mergeSplitTowns(
  records: AsyncIterable<JpPostInsert>,
): AsyncGenerator<JpPostInsert & { readonly merged: number }> {
  type Pending = JpPostInsert & { merged: number };
  const state: { pending: Pending | null } = { pending: null };
  for await (const r of records) {
    const open = state.pending;
    if (open !== null && open.postcode === r.postcode && opens(open)) {
      const next: Pending = {
        ...open,
        town_kanji: open.town_kanji + r.town_kanji,
        town_roman: open.town_roman + r.town_roman,
        merged: open.merged + 1,
      };
      state.pending = opens(next) ? next : null;
      if (state.pending === null) yield next;
      continue;
    }
    if (open !== null) yield open;
    state.pending = null;
    if (opens(r)) state.pending = { ...r, merged: 1 };
    else yield { ...r, merged: 1 };
  }
  if (state.pending !== null) yield state.pending;
}

export async function loadJpPost(
  db: Database,
  source: Obtained,
  lines: AsyncIterable<string>,
): Promise<LoadResult> {
  return loadVersion(db, "japanpost-roman", source, async (loader, versionId) => {
    let skipped = 0;
    async function* records(): AsyncGenerator<JpPostInsert> {
      for await (const line of lines) {
        const r = parseJpPostLine(line);
        if (r) yield r;
        else if (line.trim() !== "") skipped += 1;
      }
    }
    let rows = 0;
    let batch: JpPostInsert[] = [];
    for await (const { merged: _merged, ...r } of mergeSplitTowns(records())) {
      batch.push(r);
      rows += 1;
      if (batch.length >= BATCH) {
        await loader.insertJpPost(versionId, batch);
        batch = [];
      }
    }
    await loader.insertJpPost(versionId, batch);
    return { rows, skipped, excluded: 0 };
  });
}

/** Seed Japan Post from the cached or downloaded zip, or from the committed extract. */
export async function seedJpPost(
  db: Database,
  opts: { fixtures: boolean; fresh: boolean; tmpDir: string },
  log: Log,
): Promise<LoadResult> {
  const spec = await readSource("japanpost-roman");
  if (opts.fixtures) {
    const source = await obtainFixture(spec, JP_POST_FIXTURE);
    return loadJpPost(db, source, decodeLines(Readable.from([source.bytes])));
  }
  const source = await obtain(spec, opts, log);
  return loadJpPost(db, source, decodeLines(zipEntry(source.bytes, /KEN_ALL_ROME\.CSV$/i)));
}
