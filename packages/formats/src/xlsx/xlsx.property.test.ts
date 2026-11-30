// P-XLSX-1..3 (M2-02 AC 3, `.kiro/specs/ingest-xlsx/design.md`): fast-check properties over
// generated workbooks (1–3 sheets; text incl. non-Latin, OOXML escapes and formula prefixes;
// numbers, booleans, dates, formulas, empty cells). 300 runs each. Each property also runs against
// a planted bug and must fail it, so a property that cannot fail would be caught.
import { escapeCell } from "@4x35/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { XLSX } from "./sheet.js";
import {
  type CellView,
  cellsOf,
  type GenSheet,
  rewrite,
  sheetNamesOf,
  text,
  toXlsx,
  workbook,
} from "./test-support.js";
import { writeXlsx } from "./write.js";

const RUNS = 300;
const SEED = 20261202;

type Writer = typeof writeXlsx;

const written = (w: Writer, ...args: Parameters<Writer>): Uint8Array => {
  const r = w(...args);
  if (!r.ok) throw new Error(`write failed: ${JSON.stringify(r.findings)}`);
  return r.bytes;
};

const sameCell = (a: CellView | undefined, b: CellView | undefined) =>
  a !== undefined &&
  b !== undefined &&
  a.t === b.t &&
  Object.is(a.v, b.v) &&
  a.f === b.f &&
  a.z === b.z;

// ---- P-XLSX-1 --------------------------------------------------------------------------------------

/** read → write with no new values → read: the same sheets, headers, values and types. */
function p1(w: Writer) {
  return fc.property(workbook, (sheets) => {
    const original = toXlsx(sheets);
    const first = sheets[0] as GenSheet;
    const out = written(w, original, first.name, [], new Map());
    expect(sheetNamesOf(out)).toEqual(sheetNamesOf(original));
    const before = cellsOf(original);
    const after = cellsOf(out);
    for (const [name, cells] of before) {
      const other = after.get(name);
      expect(other?.size).toBe(cells.size);
      for (const [addr, c] of cells) {
        if (!sameCell(c, other?.get(addr))) {
          throw new Error(
            `${name}!${addr}: ${JSON.stringify(c)} → ${JSON.stringify(other?.get(addr))}`,
          );
        }
      }
    }
  });
}

// ---- P-XLSX-2 --------------------------------------------------------------------------------------

const newColumns = fc.array(
  text.filter((s) => s.trim() !== ""),
  { minLength: 1, maxLength: 3 },
);

/** Values for some data rows (sheet rows 2.. up to two rows past the last), one per new column. */
const appended = (sheets: readonly GenSheet[]) =>
  fc.tuple(fc.integer({ min: 0, max: sheets.length - 1 }), newColumns).chain(([index, cols]) => {
    const sheet = sheets[index] as GenSheet;
    const rowNumbers = fc.uniqueArray(fc.integer({ min: 2, max: sheet.rows.length + 3 }), {
      maxLength: sheet.rows.length + 2,
    });
    return rowNumbers.chain((rows) =>
      fc
        .tuple(
          ...rows.map(() => fc.array(text, { minLength: cols.length, maxLength: cols.length })),
        )
        .map((vals) => ({
          sheet,
          cols,
          values: new Map(rows.map((r, i) => [r, vals[i] as string[]])),
        })),
    );
  });

const p2Input = workbook.chain((sheets) => fc.tuple(fc.constant(sheets), appended(sheets)));

/** After appending new columns, every original cell keeps its value, type and formula text. */
function p2(w: Writer) {
  return fc.property(p2Input, ([sheets, { sheet, cols, values }]) => {
    const original = toXlsx(sheets);
    const out = written(w, original, sheet.name, cols, values);
    const after = cellsOf(out);
    for (const [name, cells] of cellsOf(original)) {
      for (const [addr, c] of cells) {
        const now = after.get(name)?.get(addr);
        if (!sameCell(c, now)) {
          throw new Error(`${name}!${addr}: ${JSON.stringify(c)} → ${JSON.stringify(now)}`);
        }
      }
    }
  });
}

// ---- P-XLSX-3 --------------------------------------------------------------------------------------

const formulaLike = fc
  .tuple(fc.constantFrom("=", "+", "-", "@"), text)
  .map(([p, rest]) => `${p}${rest}`);
const p3Input = workbook.chain((sheets) =>
  fc.tuple(
    fc.constant(sheets),
    fc.array(fc.oneof(formulaLike, text), { minLength: 1, maxLength: 3 }),
  ),
);

/** Every new value starting with = + - @ is stored as escaped text, never as a formula. */
function p3(w: Writer) {
  return fc.property(p3Input, ([sheets, vals]) => {
    const sheet = sheets[0] as GenSheet;
    const cols = vals.map((_, j) => `new ${j + 1}`);
    const row = sheet.rows.length + 2;
    const original = toXlsx(sheets);
    const out = written(w, original, sheet.name, cols, new Map([[row, vals]]));
    const cells = cellsOf(out).get(sheet.name);
    const first = Math.max(1, sheet.headers.length);
    vals.forEach((v, j) => {
      const got = cells?.get(XLSX.utils.encode_cell({ r: row - 1, c: first + j }));
      if (v === "") {
        expect(got).toBeUndefined();
        return;
      }
      expect(got?.t).toBe("s");
      expect(got?.f).toBeUndefined();
      // The file holds `_x000D_` for each CR (Excel reads it back as CR), but SheetJS's reader folds
      // CRLF to LF on every text it reads, so the comparison folds it too.
      expect(got?.v).toBe(escapeCell(v).replaceAll("\r\n", "\n"));
      if (/^[=+\-@]/.test(v)) expect(String(got?.v).startsWith("'")).toBe(true);
    });
  });
}

// ---- planted bugs ----------------------------------------------------------------------------------

/** P-XLSX-1 planted: the writer drops formula text (keeps the cached value). */
const dropsFormulas: Writer = (bytes, sheet, cols, values) => {
  const r = writeXlsx(bytes, sheet, cols, values);
  if (!r.ok) return r;
  return {
    ok: true,
    bytes: rewrite(r.bytes, (wb) => {
      for (const ws of Object.values(wb.Sheets)) {
        for (const row of (ws as XLSX.DenseWorkSheet)["!data"] ?? []) {
          for (const c of row ?? []) if (c?.f) delete c.f;
        }
      }
    }),
  };
};

/** P-XLSX-2 planted: new columns start on the last used column, overwriting it. */
const overwritesLastColumn: Writer = (bytes, sheet, cols, values) => {
  const r = writeXlsx(bytes, sheet, [], new Map());
  if (!r.ok) return r;
  return {
    ok: true,
    bytes: rewrite(r.bytes, (wb) => {
      const ws = wb.Sheets[sheet] as XLSX.DenseWorkSheet;
      const range = XLSX.utils.decode_range(ws["!ref"] ?? "A1");
      ws["!data"] ??= [];
      const data = ws["!data"];
      const put = (row: number, v: string) => {
        if (v === "") return;
        data[row] ??= [];
        (data[row] as XLSX.CellObject[])[range.e.c] = { t: "s", v: escapeCell(v) };
      };
      put(0, cols[0] ?? "");
      for (const [n, vals] of values) put(n - 1, vals[0] ?? "");
      range.e.r = Math.max(range.e.r, ...[...values.keys()].map((n) => n - 1));
      ws["!ref"] = XLSX.utils.encode_range(range);
    }),
  };
};

/** P-XLSX-3 planted: new values written as typed (a leading `=` becomes a formula). */
const writesRaw: Writer = (bytes, sheet, cols, values) => {
  const r = writeXlsx(bytes, sheet, cols, values);
  if (!r.ok) return r;
  return {
    ok: true,
    bytes: rewrite(r.bytes, (wb) => {
      const ws = wb.Sheets[sheet] as XLSX.DenseWorkSheet;
      for (const row of ws["!data"] ?? []) {
        for (const c of row ?? []) {
          if (c?.t === "s" && typeof c.v === "string" && /^'[=+\-@]/.test(c.v)) {
            const raw = c.v.slice(1);
            if (raw.startsWith("=")) {
              c.f = raw.slice(1);
              c.v = raw;
            } else c.v = raw;
          }
        }
      }
    }),
  };
};

const fails = (prop: fc.IRawProperty<[unknown]>) => {
  const out = fc.check(prop, { numRuns: RUNS, seed: SEED }) as fc.RunDetails<[unknown]>;
  return { failed: out.failed, numRuns: out.numRuns };
};

describe("XLSX round trip properties (AC 3)", { timeout: 120_000 }, () => {
  it(`P-XLSX-1 holds (${RUNS} runs)`, () => {
    fc.assert(p1(writeXlsx), { numRuns: RUNS, seed: SEED });
  });

  it(`P-XLSX-2 holds (${RUNS} runs)`, () => {
    fc.assert(p2(writeXlsx), { numRuns: RUNS, seed: SEED });
  });

  it(`P-XLSX-3 holds (${RUNS} runs)`, () => {
    fc.assert(p3(writeXlsx), { numRuns: RUNS, seed: SEED });
  });

  it("planted bugs are caught: dropped formulas (P1), overwritten last column (P2), raw new values (P3)", () => {
    const r1 = fails(p1(dropsFormulas) as fc.IRawProperty<[unknown]>);
    const r2 = fails(p2(overwritesLastColumn) as fc.IRawProperty<[unknown]>);
    const r3 = fails(p3(writesRaw) as fc.IRawProperty<[unknown]>);
    console.log(
      `planted: P-XLSX-1 failed after ${r1.numRuns} runs, P-XLSX-2 after ${r2.numRuns}, P-XLSX-3 after ${r3.numRuns} (seed ${SEED})`,
    );
    expect([r1.failed, r2.failed, r3.failed]).toEqual([true, true, true]);
  });
});
