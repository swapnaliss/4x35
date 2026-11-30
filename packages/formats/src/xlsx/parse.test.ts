// XLSX reader, classification and leading-zero check over the synthetic fixtures (M2-02).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { guardUpload, kindFromFileName } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { defaultColumnMap, extractRecords } from "../csv/extract.js";
import { classifyWorkbook } from "./detect.js";
import { parseXlsx } from "./parse.js";
import { XLSX } from "./sheet.js";
import { XLSX_FINDINGS } from "./types.js";

const FIXTURES = fileURLToPath(new URL("../../../../fixtures/ingest/xlsx/", import.meta.url));
const fixture = (name: string) => new Uint8Array(readFileSync(`${FIXTURES}${name}`));

const ok = (bytes: Uint8Array, sheet?: string) => {
  const r = parseXlsx(bytes, sheet === undefined ? {} : { sheet });
  if (!r.ok) throw new Error(`parse failed: ${JSON.stringify(r.findings)}`);
  return r;
};

describe("classifyWorkbook: only .xlsx is accepted (scope 3)", () => {
  it.each([
    ["two-sheet.xlsx", "xlsx"],
    ["numeric-postcodes.xlsx", "xlsx"],
    ["refused.xls", "xls"],
    ["refused.xlsb", "xlsb"],
    ["refused.xlsm", "xlsm"],
    ["refused.ods", "ods"],
  ])("%s is %s", (file, format) => {
    expect(classifyWorkbook(fixture(file))).toBe(format);
  });

  it("refused formats give format_unsupported with the format, never a table", () => {
    for (const format of ["xls", "xlsb", "xlsm", "ods"] as const) {
      expect(parseXlsx(fixture(`refused.${format}`))).toEqual({
        ok: false,
        findings: [{ code: XLSX_FINDINGS.formatUnsupported, format }],
      });
    }
  });

  it("the M1-08 guard's ZIP checks run first: .xlsb/.ods fail them as not_xlsx, .xlsm passes, .xls is not a ZIP", () => {
    const guard = (f: string) => guardUpload(fixture(f), kindFromFileName(f) ?? "csv");
    expect(guard("refused.xlsb")).toEqual({ ok: false, code: "zip.not_xlsx" });
    expect(guard("refused.ods")).toEqual({ ok: false, code: "zip.not_xlsx" });
    expect(guard("refused.xlsm")).toEqual({ ok: true, kind: "xlsx" });
    expect(guard("refused.xls")).toEqual({ ok: false, code: "upload.unknown_format" });
    expect(guard("two-sheet.xlsx")).toEqual({ ok: true, kind: "xlsx" });
  });

  it("a macro-enabled workbook without a VBA part is still xlsm (content type)", () => {
    const names = XLSX.CFB.read(fixture("refused.xlsm"), { type: "array" }).FullPaths;
    expect(names.some((p: string) => p.endsWith("vbaProject.bin"))).toBe(false);
  });

  it("bytes that are not a spreadsheet are unreadable", () => {
    expect(classifyWorkbook(new TextEncoder().encode("name,address1\n"))).toBeUndefined();
    expect(parseXlsx(new TextEncoder().encode("a,b\n"))).toEqual({
      ok: false,
      findings: [{ code: XLSX_FINDINGS.unreadable }],
    });
  });
});

describe("parseXlsx: sheets, header row, rows (scope 3)", () => {
  it("lists every sheet and defaults to the first sheet with a header row", () => {
    const r = ok(fixture("two-sheet.xlsx"));
    expect(r.sheets).toEqual(["Summary", "Suppliers"]);
    expect(r.table.sheet).toBe("Suppliers");
    expect(r.table.headers).toEqual([
      "name",
      "address1",
      "address2",
      "postcode",
      "country",
      "supplier since",
      "open items",
      "notes",
      "",
    ]);
    expect(r.table.header.sheetRow).toBe(1);
  });

  it("rows carry their sheet row numbers; the blank row 5 is left out", () => {
    const r = ok(fixture("two-sheet.xlsx"));
    expect(r.table.rows.map((row) => row.sheetRow)).toEqual([2, 3, 4, 6, 7]);
    expect(r.table.rows.every((row) => row.index === row.sheetRow)).toBe(true);
  });

  it("cell text: numbers as digits, dates formatted, formulas by cached value, non-Latin verbatim", () => {
    const [de, fr, jp, gr] = ok(fixture("two-sheet.xlsx")).table.rows;
    expect(de?.cells.slice(0, 8)).toEqual([
      "Muster Werkzeug GmbH",
      "Beispielweg 12",
      "Musterstadt",
      "1234",
      "DE",
      "2019-04-01",
      "5",
      "postcode typed as a number",
    ]);
    expect(de?.types.slice(3, 7)).toEqual(["n", "s", "n", "n"]);
    expect(fr?.cells[3]).toBe("01990");
    expect(fr?.types[3]).toBe("s");
    expect(jp?.cells.slice(0, 3)).toEqual(["サンプル商事株式会社", "見本町1-2-3", "架空市"]);
    expect(gr?.cells[6]).toBe("n/a");
  });

  it("an explicit sheet with no header row gives no_header; an unknown sheet gives sheet_not_found", () => {
    expect(parseXlsx(fixture("two-sheet.xlsx"), { sheet: "Summary" })).toEqual({
      ok: false,
      sheets: ["Summary", "Suppliers"],
      findings: [{ code: XLSX_FINDINGS.noHeader, sheet: "Summary" }],
    });
    expect(parseXlsx(fixture("two-sheet.xlsx"), { sheet: "Nope" })).toEqual({
      ok: false,
      sheets: ["Summary", "Suppliers"],
      findings: [{ code: XLSX_FINDINGS.sheetNotFound, sheet: "Nope" }],
    });
  });

  it("more data rows than allowed gives too_many_rows", () => {
    expect(parseXlsx(fixture("two-sheet.xlsx"), { maxRows: 4 })).toEqual({
      ok: false,
      sheets: ["Summary", "Suppliers"],
      findings: [{ code: XLSX_FINDINGS.tooManyRows, sheet: "Suppliers" }],
    });
    expect(parseXlsx(fixture("two-sheet.xlsx"), { maxRows: 5 }).ok).toBe(true);
  });

  it("extractRecords gives location {sheet, row, columns} with sheet row numbers", () => {
    const { table } = ok(fixture("two-sheet.xlsx"));
    const records = extractRecords(table, defaultColumnMap(table.headers), table.sheet);
    expect(records.map((r) => r.location)).toEqual([
      { kind: "cell", sheet: "Suppliers", row: 2, columns: ["address1", "address2", "country"] },
      { kind: "cell", sheet: "Suppliers", row: 3, columns: ["address1", "address2", "country"] },
      { kind: "cell", sheet: "Suppliers", row: 4, columns: ["address1", "address2", "country"] },
      { kind: "cell", sheet: "Suppliers", row: 6, columns: ["address1", "address2", "country"] },
      { kind: "cell", sheet: "Suppliers", row: 7, columns: ["address1", "address2", "country"] },
    ]);
    expect(records[0]?.countryHint).toBe("DE");
  });
});

describe("leading zeros (AC 4)", () => {
  it("the German row's postcode 1234 yields leading_zero_lost, and the value stays 1234", () => {
    const { table } = ok(fixture("two-sheet.xlsx"));
    expect(table.findings).toEqual([
      {
        code: XLSX_FINDINGS.leadingZeroLost,
        sheet: "Suppliers",
        row: 2,
        column: 3,
        digits: 4,
        expected: 5,
      },
    ]);
    expect(table.rows[0]?.cells[3]).toBe("1234");
  });

  it("zip code and account columns: DE 1234, US 2134 and the 6-digit account flagged; AT 1010 and text cells not", () => {
    const { table } = ok(fixture("numeric-postcodes.xlsx"));
    expect(
      table.findings.map((f) => [f.row, table.headers[f.column ?? -1], f.digits, f.expected]),
    ).toEqual([
      [2, "zip code", 4, 5],
      [3, "zip code", 4, 5],
      [3, "account no", 6, 8],
    ]);
    expect(table.rows.map((r) => r.cells[2])).toEqual(["1234", "2134", "1010", "4000-322"]);
  });
});
