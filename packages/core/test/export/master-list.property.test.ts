/**
 * E2 and E3 (M2-22, `.kiro/specs/export/design.md`) on generated CSV and XLSX: the corrected list
 * planned by `planMasterList` and written by the M2-01 CSV / M2-02 XLSX writer keeps every original
 * column and value unchanged and only adds the new columns (E2); every new cell value that starts
 * with `=`, `+`, `-`, `@`, tab or CR is escaped and no original cell is escaped (E3). Only approved
 * and edited records get values; the others get empty cells and their status. Run against the real
 * writers and a planted bug. Every value is synthetic.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { generatedTable, serialise } from "../../../formats/src/csv/test-support.js";
import { encodeCsvText, parseCsv, writeCsv, writeXlsx } from "../../../formats/src/index.js";
import { cellsOf, toXlsx, workbook } from "../../../formats/src/xlsx/test-support.js";
import {
  csvLine,
  ESCAPE_MARK,
  escapeCell,
  FORMULA_PREFIXES,
  HYBRID_COLUMNS,
  type ListRecord,
  newColumns,
  planMasterList,
  RECORD_STATES,
  STRUCTURED_ELEMENTS,
  type TargetForm,
  unescapeCell,
} from "../../src/index.js";
import { NUM_RUNS } from "../arbitraries.js";

/** New values: address-like ASCII text, a third of them starting with a formula prefix or `'`. */
const value = fc.oneof(
  { weight: 2, arbitrary: fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9 .,/-]{0,20}$/) },
  {
    weight: 1,
    arbitrary: fc
      .tuple(
        fc.constantFrom(...FORMULA_PREFIXES, ESCAPE_MARK),
        fc.stringMatching(/^[A-Za-z0-9 ]{0,12}$/),
      )
      .map(([p, s]) => p + s),
  },
);

const formArb = fc.constantFrom<TargetForm>("structured", "hybrid");

const fieldsArb = (form: TargetForm) =>
  form === "hybrid"
    ? fc
        .record({
          TwnNm: value,
          Ctry: value,
          a0: fc.option(value),
          a1: fc.option(value),
          // A hybrid Proposal may hold other structured elements too (PstCd, StrtNm).
          extra: fc.option(fc.tuple(fc.constantFrom("PstCd", "StrtNm"), value)),
        })
        .map((f) => [
          { element: "TwnNm", index: 0, value: f.TwnNm },
          { element: "Ctry", index: 0, value: f.Ctry },
          ...(f.extra === null ? [] : [{ element: f.extra[0], index: 0, value: f.extra[1] }]),
          ...(f.a0 === null ? [] : [{ element: "AdrLine", index: 0, value: f.a0 }]),
          ...(f.a1 === null ? [] : [{ element: "AdrLine", index: 1, value: f.a1 }]),
        ])
    : fc
        .subarray([...STRUCTURED_ELEMENTS], { minLength: 1 })
        .chain((els) =>
          fc
            .tuple(...els.map(() => value))
            .map((vs) => els.map((element, i) => ({ element, index: 0, value: vs[i] as string }))),
        );

const recordArb = (form: TargetForm) =>
  fc.record({ status: fc.constantFrom(...RECORD_STATES), fields: fieldsArb(form) });

/** The expected new cells of one record (the oracle, independent of `rowValues`). */
function expected(
  form: TargetForm,
  r: Omit<ListRecord, "row">,
  cols: readonly string[] = newColumns(form),
): string[] {
  const decided = r.status === "approved" || r.status === "edited";
  const status =
    r.status === "approved" || r.status === "edited" || r.status === "unknown"
      ? r.status
      : "needs_review";
  return cols.map((c, i) => {
    if (i === cols.length - 1) return status;
    if (!decided) return "";
    const f = r.fields.find((x) =>
      x.element === "AdrLine" ? `AdrLine${x.index + 1}` === c : x.element === c,
    );
    return f?.value ?? "";
  });
}

const escaped = (raw: string, v: string) => {
  if (FORMULA_PREFIXES.some((p) => v.startsWith(p)) || v.startsWith(ESCAPE_MARK)) {
    expect(raw).toBe(`${ESCAPE_MARK}${v}`);
  } else {
    expect(raw).toBe(v);
  }
  expect(unescapeCell(raw)).toBe(v);
};

type CsvWriter = typeof writeCsv;

const csvInput = fc
  .tuple(generatedTable, formArb, fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }))
  .chain(([t, form, formulaCols]) =>
    fc.record({
      // Some original cells start with "=": they must come back unescaped (E3).
      table: fc.constant({
        ...t,
        rows: t.rows.map((r) => r.map((c, i) => (formulaCols[i] ? `=${c}` : c))),
      }),
      form: fc.constant(form),
      records: fc.array(recordArb(form), { minLength: t.rows.length, maxLength: t.rows.length }),
    }),
  );

function e2e3Csv(write: CsvWriter) {
  return fc.property(csvInput, ({ table, form, records }) => {
    const original = serialise(table);
    const before = parseCsv(original, table.format);
    const list: ListRecord[] = before.rows.map((row, i) => ({
      row: row.index,
      ...(records[i] as Omit<ListRecord, "row">),
    }));
    const plan = planMasterList(form, list);
    const r = write(original, table.format, plan.columns, plan.valuesByRow);
    if (!r.ok) throw new Error(`writer refused: ${JSON.stringify(r.findings)}`);
    const after = parseCsv(r.bytes, table.format);
    const width = before.headers.length;
    // E2: the original header and every original cell, unchanged; the new columns appended.
    expect(after.headers.slice(0, width)).toEqual(before.headers);
    expect(after.headers.slice(width).map(unescapeCell)).toEqual([...plan.columns]);
    expect(after.rows.map((x) => x.index)).toEqual(before.rows.map((x) => x.index));
    before.rows.forEach((row, i) => {
      const got = after.rows[i]?.cells ?? [];
      expect(got.slice(0, row.cells.length)).toEqual(row.cells);
      const fresh = got.slice(Math.max(width, row.cells.length));
      const want = expected(form, records[i] as Omit<ListRecord, "row">, plan.columns);
      expect(fresh.length).toBe(want.length);
      // E3: each new cell is escaped exactly when it starts with a formula prefix (or the mark).
      want.forEach((v, j) => {
        escaped(fresh[j] ?? "", v);
      });
    });
  });
}

type XlsxWriter = typeof writeXlsx;

const xlsxInput = workbook.chain((sheets) =>
  fc.tuple(formArb).chain(([form]) =>
    fc.record({
      sheets: fc.constant(sheets),
      form: fc.constant(form),
      records: fc.array(recordArb(form), {
        minLength: sheets[0]?.rows.length ?? 0,
        maxLength: sheets[0]?.rows.length ?? 0,
      }),
    }),
  ),
);

function e2e3Xlsx(write: XlsxWriter) {
  return fc.property(xlsxInput, ({ sheets, form, records }) => {
    const sheet = sheets[0];
    if (!sheet) return;
    const original = toXlsx(sheets);
    const list: ListRecord[] = records.map((rec, i) => ({ row: i + 2, ...rec }));
    const plan = planMasterList(form, list);
    const r = write(original, sheet.name, plan.columns, plan.valuesByRow);
    if (!r.ok) throw new Error(`writer refused: ${JSON.stringify(r.findings)}`);
    const before = cellsOf(original);
    const after = cellsOf(r.bytes);
    // E2: every original cell of every sheet keeps its type, value, formula and format.
    for (const [name, cells] of before) {
      const got = after.get(name);
      for (const [addr, c] of cells) expect(got?.get(addr), `${name}!${addr}`).toEqual(c);
    }
    expect([...after.keys()]).toEqual([...before.keys()]);
    // Only the chosen sheet gains cells, and only in the new columns.
    const first = Math.max(1, sheet.headers.length);
    for (const [name, cells] of after) {
      for (const [addr, c] of cells) {
        if (before.get(name)?.has(addr)) continue;
        expect(name).toBe(sheet.name);
        const col = addr.replace(/\d+$/, "");
        const index = [...col].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        expect(index).toBeGreaterThanOrEqual(first);
        // E3: a new cell is text, never a formula.
        expect(c.t).toBe("s");
        expect(c.f).toBeUndefined();
      }
    }
    const got = after.get(sheet.name);
    const cell = (r0: number, c0: number) => {
      const letters = (n: number): string =>
        n < 26 ? String.fromCharCode(65 + n) : letters(Math.floor(n / 26) - 1) + letters(n % 26);
      return got?.get(`${letters(c0)}${r0 + 1}`)?.v;
    };
    plan.columns.forEach((name, j) => {
      expect(cell(0, first + j)).toBe(escapeCell(name));
    });
    records.forEach((rec, i) => {
      expected(form, rec, plan.columns).forEach((v, j) => {
        const raw = cell(i + 1, first + j);
        if (v === "") expect(raw).toBeUndefined();
        else escaped(String(raw), v);
      });
    });
  });
}

describe("E2/E3 corrected list (M2-22)", () => {
  it(`E2/E3 CSV: original columns and values unchanged, only new columns added, new formula-like cells escaped (${NUM_RUNS} runs)`, () => {
    fc.assert(e2e3Csv(writeCsv), { numRuns: NUM_RUNS });
  }, 120_000);

  it(`E2/E3 XLSX: original sheets and cells unchanged, only new columns added, new formula-like cells escaped (${NUM_RUNS} runs)`, () => {
    fc.assert(e2e3Xlsx(writeXlsx), { numRuns: NUM_RUNS });
  }, 300_000);

  it("E3: the planted bug (the writer rebuilds the file, escaping original cells too) is caught", () => {
    const rebuilt: CsvWriter = (bytes, format, cols, values) => {
      const t = parseCsv(bytes, format);
      const lines = [csvLine([...t.headers, ...cols])];
      for (const row of t.rows)
        lines.push(csvLine([...row.cells, ...(values.get(row.index) ?? [])]));
      return { ok: true, bytes: encodeCsvText(`${lines.join(format.eol)}${format.eol}`, format) };
    };
    const result = fc.check(e2e3Csv(rebuilt), { numRuns: NUM_RUNS, seed: 2202 });
    expect(result.failed, "the planted bug was not caught").toBe(true);
    console.log(
      `E3: planted bug caught after ${result.numRuns} runs; seed=${result.seed}; form=${result.counterexample?.[0]?.form}`,
    );
  }, 120_000);

  it("E2: unknown and undecided records get empty address cells and their status", () => {
    const fields = [{ element: "TwnNm", index: 0, value: "Uppsala" }];
    const plan = planMasterList("hybrid", [
      { row: 2, status: "approved", fields },
      { row: 3, status: "unknown", fields },
      { row: 4, status: "needs_review", fields },
      { row: 5, status: "auto_approvable", fields },
    ]);
    expect(plan.columns).toEqual([...HYBRID_COLUMNS, "4x35 status"]);
    expect(plan.valuesByRow.get(2)).toEqual(["Uppsala", "", "", "", "approved"]);
    expect(plan.valuesByRow.get(3)).toEqual(["", "", "", "", "unknown"]);
    expect(plan.valuesByRow.get(4)).toEqual(["", "", "", "", "needs_review"]);
    expect(plan.valuesByRow.get(5)).toEqual(["", "", "", "", "needs_review"]);
    expect(plan.changed).toBe(1);
  });
});
