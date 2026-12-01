import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import type { GoldRecord } from "../schema.js";
import { exportSheet, readCandidates, wouldBeTracked } from "../scripts/export-sheet.js";
import {
  goldJsonl,
  importLabels,
  parseGold,
  recordToCandidate,
  recordToSheetRow,
} from "../scripts/import-labels.js";
import {
  candidateToSheetRow,
  LABEL_COLUMNS,
  readLabelRows,
  type SheetRow,
  workbookBytes,
} from "../scripts/lib/sheet.js";
import { goldRecords } from "./arbitraries.js";
import {
  TEST_CANDIDATES,
  TEST_LABELLED_AT,
  TEST_LABELLED_BY,
  TEST_RECORDS,
} from "./fixtures/test-labels.js";

const opts = { labelledBy: TEST_LABELLED_BY, labelledAt: TEST_LABELLED_AT };
const roundTrip = (rows: readonly SheetRow[]) => readLabelRows(workbookBytes(rows));

describe("import-labels (synthetic test labels)", () => {
  it("imports the test fixture from a filled sheet, and the JSONL parses back", () => {
    const rows = roundTrip(TEST_RECORDS.map(recordToSheetRow));
    const result = importLabels(rows, TEST_CANDIDATES, opts);
    expect(result.errors).toEqual([]);
    expect(result.records).toEqual(TEST_RECORDS);
    expect(parseGold(goldJsonl(result.records))).toEqual(TEST_RECORDS);
  });

  it("skips dropped and unlabelled rows; blank cells are expected empty", () => {
    const rows = TEST_RECORDS.map(recordToSheetRow);
    (rows[0] as SheetRow).drop = "Y";
    const blank = candidateToSheetRow(TEST_CANDIDATES[1] as (typeof TEST_CANDIDATES)[number]);
    const result = importLabels(
      roundTrip([rows[0] as SheetRow, blank, ...rows.slice(2)]),
      TEST_CANDIDATES,
      opts,
    );
    expect(result.dropped).toEqual(["c-9001"]);
    expect(result.unlabelled).toEqual(["c-9002"]);
    expect(result.records.map((r) => r.id)).toEqual(["c-9003", "c-9004", "c-9005", "c-9006"]);
  });

  it("hybrid_same_as_structured copies the structured form", () => {
    const row: SheetRow = {
      ...recordToSheetRow(TEST_RECORDS[0] as GoldRecord),
      hybrid_same_as_structured: "y",
    };
    for (const col of LABEL_COLUMNS.filter((c) => c.startsWith("H_"))) row[col] = "";
    const [r] = importLabels(roundTrip([row]), TEST_CANDIDATES, opts).records;
    expect(r?.hybrid).toEqual({ fields: (TEST_RECORDS[0] as GoldRecord).structured, adrLine: [] });
  });

  it("rejects edited input lines, untrimmed values, unknown element names and Y plus H_ values, with row numbers", () => {
    const base = recordToSheetRow(TEST_RECORDS[0] as GoldRecord);
    const rows: SheetRow[] = [
      { ...base, line2: "10115 Berlin-Mitte" },
      { ...recordToSheetRow(TEST_RECORDS[1] as GoldRecord), S_TwnNm: "Tokyo " },
      { ...recordToSheetRow(TEST_RECORDS[2] as GoldRecord), must_stay_empty: "Ctry Country" },
      { ...recordToSheetRow(TEST_RECORDS[3] as GoldRecord), hybrid_same_as_structured: "Y" },
      { ...base, id: "c-0000" },
    ];
    const { errors, records } = importLabels(roundTrip(rows), TEST_CANDIDATES, opts);
    expect(records.map((r) => r.id)).toEqual([]);
    expect([...new Set(errors.map((e) => `${e.row} ${e.id}`))]).toEqual([
      "2 c-9001",
      "3 c-9002",
      "4 c-9003",
      "5 c-9004",
      "6 c-0000",
    ]);
    const reasons = (row: number) =>
      errors
        .filter((e) => e.row === row)
        .map((e) => e.reason)
        .join(" | ");
    expect(reasons(2)).toContain("line2 differ from candidates.csv");
    expect(reasons(3)).toContain("leading or trailing whitespace");
    expect(reasons(4)).toContain('"Country" is not an element name');
    expect(reasons(5)).toContain("hybrid_same_as_structured is Y but H_ columns are filled");
    expect(reasons(6)).toContain('unknown candidate id "c-0000"');
  });

  // P3 is split into two properties that together cover the whole path at the same strength, at a
  // fraction of the cost (design.md "As-built notes", P3 cost):
  // - mapping: records -> sheet rows -> importer, 200 runs, pure;
  // - file layer: every cell's text survives a real xlsx write and read, and the importer on the
  //   rows read back returns the records; 10 runs of 20 record sets each, so 200 generated sets
  //   cross the real file layer, in 10 writes instead of 200.
  const labels = { labelledBy: "test", labelledAt: "2026-12-01" };

  it("P3 import round-trip (mapping)", () => {
    fc.assert(
      fc.property(goldRecords, (records) => {
        const result = importLabels(
          records.map(recordToSheetRow),
          records.map(recordToCandidate),
          labels,
        );
        expect(result.errors).toEqual([]);
        expect(result.records).toEqual(records);
      }),
      { numRuns: 200 },
    );
  });

  it("P3 import round-trip (xlsx file layer)", () => {
    fc.assert(
      fc.property(fc.array(goldRecords, { minLength: 20, maxLength: 20 }), (sets) => {
        const records = sets
          .flat()
          .map((r, i) => ({ ...r, id: `c-${String(i + 1).padStart(4, "0")}` }));
        const rows = records.map(recordToSheetRow);
        const read = roundTrip(rows);
        expect(read).toEqual(rows);
        const result = importLabels(read, records.map(recordToCandidate), labels);
        expect(result.errors).toEqual([]);
        expect(result.records).toEqual(records);
      }),
      { numRuns: 10 },
    );
  });
});

describe("labelling sheet", () => {
  const bytes = workbookBytes(readCandidates().map(candidateToSheetRow));
  const cfb = XLSX.CFB as {
    read(d: Uint8Array, o: { type: "buffer" }): unknown;
    find(c: unknown, p: string): { content: Uint8Array } | null;
  };
  const xml = new TextDecoder().decode(
    cfb.find(cfb.read(bytes, { type: "buffer" }), "/xl/worksheets/sheet1.xml")?.content,
  );

  it("has a frozen header row and frozen input columns A–F", () => {
    expect(xml).toContain(
      '<pane xSplit="6" ySplit="1" topLeftCell="G2" activePane="bottomRight" state="frozen"/>',
    );
  });

  it("has data validation, placed where the worksheet schema puts it", () => {
    expect(xml).toMatch(/<dataValidations count="\d+">/u);
    expect(xml).toContain('<formula1>"Y"</formula1>');
    expect(xml).toContain('type="textLength" operator="lessThanOrEqual"');
    const order = ["</sheetData>", "<dataValidations", "<ignoredErrors", "<legacyDrawing"]
      .map((t) => xml.indexOf(t))
      .filter((i) => i >= 0);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("holds one row per candidate with the four input lines, and an Instructions sheet", () => {
    const wb = XLSX.read(bytes, { type: "buffer" });
    expect(wb.SheetNames).toEqual(["Label", "Instructions", "Columns"]);
    const rows = readLabelRows(bytes);
    expect(rows).toHaveLength(readCandidates().length);
    expect(rows[0]?.line1).toBe(readCandidates()[0]?.line1);
  });

  it("refuses to write inside the git work tree unless the path is ignored", () => {
    const tracked = fileURLToPath(new URL("../v1/labelling-sheet.xlsx", import.meta.url));
    expect(wouldBeTracked(tracked)).toBe(true);
    expect(() => exportSheet([], tracked)).toThrow(/never committed/u);
    const dir = mkdtempSync(join(tmpdir(), "sheet-"));
    exportSheet(readCandidates().slice(0, 3), join(dir, "s.xlsx"));
    writeFileSync(join(dir, "ok"), "");
  });
});
