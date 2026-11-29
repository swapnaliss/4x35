/**
 * The CSV codec properties of `.kiro/specs/ingest-csv/design.md` (M2-01, AC 3), each ≥ 500 runs over
 * generated tables with quotes, embedded delimiters, embedded newlines, empty cells, whitespace runs
 * and non-ASCII text in every supported encoding. Each property also catches one planted bug.
 *   P1 (P-CSV-1)  decode → encode of an unchanged table returns the original bytes
 *   P2 (P-CSV-2)  after new columns, every original row's bytes are an unchanged prefix of its row
 *   P3 (P-CSV-3)  detection is deterministic
 */
import { escapeCell } from "@4x35/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { detectCsvFormat } from "./detect.js";
import { parseCsv } from "./parse.js";
import { cell, type GeneratedTable, generatedTable, NUM_RUNS, serialise } from "./test-support.js";
import { decodeCsvText, encodeCsvText } from "./text.js";
import type { CsvFormat, DetectResult } from "./types.js";
import { quoteCell, type WriteResult, writeCsv } from "./write.js";

type Write = typeof writeCsv;
type Detect = typeof detectCsvFormat;

const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

function expectCaught<T>(name: string, property: fc.IProperty<T>, seed: number) {
  const result = fc.check(property, { numRuns: NUM_RUNS, seed });
  expect(result.failed, `${name}: the planted bug was not caught`).toBe(true);
  console.log(
    `${name}: planted bug caught after ${result.numRuns} runs; seed=${result.seed}; counterexample=${JSON.stringify(result.counterexample).slice(0, 200)}`,
  );
}

// P1 ───────────────────────────────────────────────────────────────────────────────────────────
const p1 = (write: Write) =>
  fc.property(generatedTable, fc.boolean(), (t, trailing) => {
    const bytes = serialise(t, trailing);
    // The text codec: decode then encode is the identity on the file's bytes.
    expect(same(encodeCsvText(decodeCsvText(bytes, t.format), t.format), bytes)).toBe(true);
    // The writer with nothing new returns the original bytes.
    const out = write(bytes, t.format, [], new Map());
    expect(out.ok && same(out.bytes, bytes)).toBe(true);
    // The parse sees exactly the generated cells.
    const table = parseCsv(bytes, t.format);
    expect(table.findings).toEqual([]);
    expect(table.headers).toEqual(t.headers);
    expect(table.rows.map((r) => r.cells)).toEqual(t.rows);
    // And when detection decides, its format round-trips the bytes too.
    const d = detectCsvFormat(bytes);
    if (d.ok)
      expect(same(encodeCsvText(decodeCsvText(bytes, d.format), d.format), bytes)).toBe(true);
  });

/** Planted bug: a writer that rebuilds the text and normalises EOLs to LF. */
const writeNormalisingEol: Write = (bytes, format) => ({
  ok: true,
  bytes: encodeCsvText(decodeCsvText(bytes, format).replace(/\r\n?/g, "\n"), format),
});

describe("P1 (P-CSV-1): decode → encode of an unchanged table returns the original bytes", () => {
  it(`P-CSV-1 holds (${NUM_RUNS} runs)`, () => {
    fc.assert(p1(writeCsv), { numRuns: NUM_RUNS });
  }, 300_000);
  it("P-CSV-1 catches a planted bug (EOL normalisation)", () => {
    expectCaught("P-CSV-1", p1(writeNormalisingEol), 2011);
  }, 300_000);
});

// P2 ───────────────────────────────────────────────────────────────────────────────────────────
const withNewColumns = generatedTable.chain((t) =>
  fc.record({
    t: fc.constant(t),
    names: fc.array(
      fc.constantFrom("Ctry", "TwnNm", "PstCd", "StrtNm (4x35)", "=formula", "note"),
      {
        minLength: 1,
        maxLength: 3,
      },
    ),
    values: fc.array(
      fc.array(cell(t.format.encoding, t.format.delimiter, t.format.quote), {
        minLength: 0,
        maxLength: 3,
      }),
      { minLength: t.rows.length, maxLength: t.rows.length },
    ),
  }),
);

const p2 = (write: Write) =>
  fc.property(withNewColumns, fc.boolean(), ({ t, names, values }, trailing) => {
    const bytes = serialise(t, trailing);
    const before = parseCsv(bytes, t.format);
    const byRow = new Map(before.rows.map((r, i) => [r.index, values[i] ?? []]));
    const out: WriteResult = write(bytes, t.format, names, byRow);
    if (!out.ok) throw new Error(`not written: ${JSON.stringify(out.findings)}`);
    const after = parseCsv(out.bytes, t.format);
    const rowsBefore = [before.header, ...before.rows];
    const rowsAfter = [after.header, ...after.rows];
    expect(rowsAfter).toHaveLength(rowsBefore.length);
    rowsBefore.forEach((row, i) => {
      const w = rowsAfter[i];
      if (!w) throw new Error("row missing");
      // The original content is an unchanged byte prefix of the written record ...
      const content = bytes.subarray(row.byteRange.start, row.contentEnd);
      const written = out.bytes.subarray(w.byteRange.start, w.byteRange.end);
      expect(same(written.subarray(0, content.length), content)).toBe(true);
      // ... and it ends with the original terminator.
      const eol = bytes.subarray(row.contentEnd, row.byteRange.end);
      expect(same(out.bytes.subarray(w.contentEnd, w.byteRange.end), eol)).toBe(true);
      // Only appended cells differ: original cells, then the escaped new values.
      expect(w.cells.slice(0, row.cells.length)).toEqual(row.cells);
      const added = i === 0 ? names : names.map((_, k) => values[i - 1]?.[k] ?? "");
      expect(w.cells.slice(t.headers.length)).toEqual(added.map(escapeCell));
    });
  });

/** Planted bug: a writer that re-serialises every row, escaping the original cells too. */
const writeRebuilding: Write = (bytes, format, names, byRow) => {
  const table = parseCsv(bytes, format);
  const line = (cells: readonly string[]) =>
    cells.map((c) => quoteCell(escapeCell(c), format)).join(format.delimiter);
  const rows = [
    line([...table.headers, ...names]),
    ...table.rows.map((r) =>
      line([...r.cells, ...names.map((_, k) => byRow.get(r.index)?.[k] ?? "")]),
    ),
  ];
  return { ok: true, bytes: encodeCsvText(rows.join(format.eol) + format.eol, format) };
};

describe("P2 (P-CSV-2): original rows are unchanged byte prefixes of the written rows", () => {
  it(`P-CSV-2 holds (${NUM_RUNS} runs)`, () => {
    fc.assert(p2(writeCsv), { numRuns: NUM_RUNS });
  }, 300_000);
  it("P-CSV-2 catches a planted bug (re-serialising and escaping original cells)", () => {
    expectCaught("P-CSV-2", p2(writeRebuilding), 2012);
  }, 300_000);
});

// P3 ───────────────────────────────────────────────────────────────────────────────────────────
/** Generated files, plus the same files with one byte flipped (detection must not care which). */
const detectionInput = fc.oneof(
  generatedTable.map((t: GeneratedTable) => serialise(t)),
  fc.tuple(generatedTable, fc.nat(), fc.integer({ min: 0x80, max: 0xff })).map(([t, at, b]) => {
    const bytes = serialise(t).slice();
    if (bytes.length > 0) bytes[at % bytes.length] = b;
    return bytes;
  }),
);

const p3 = (detect: Detect) =>
  fc.property(detectionInput, (bytes) => {
    const first: DetectResult = detect(bytes);
    const again: DetectResult = detect(bytes.slice());
    expect(again).toEqual(first);
  });

/**
 * Planted bug: the quote-style check uses a shared regex with the `g` flag, whose `lastIndex`
 * survives between calls (a classic JS state leak), so `quoteAll` alternates for the same bytes.
 */
const QUOTED_START = { '"': /^"/g, "'": /^'/g } as const;
const detectStateful: Detect = (bytes) => {
  const r = detectCsvFormat(bytes);
  if (!r.ok) return r;
  const text = decodeCsvText(bytes, r.format);
  const quoteAll = QUOTED_START[r.format.quote].test(text);
  const format: CsvFormat = { ...r.format, quoteAll };
  return { ...r, format };
};

describe("P3 (P-CSV-3): detection is deterministic", () => {
  it(`P-CSV-3 holds (${NUM_RUNS} runs)`, () => {
    fc.assert(p3(detectCsvFormat), { numRuns: NUM_RUNS });
  }, 300_000);
  it("P-CSV-3 catches a planted bug (shared /g regex state)", () => {
    expectCaught("P-CSV-3", p3(detectStateful), 2013);
  }, 300_000);
});
