// parseCsv and extractRecords (M2-01): cells, byte ranges, multi-line fields, per-row findings.
import iconv from "iconv-lite";
import { describe, expect, it } from "vitest";
import { detectCsvFormat } from "./detect.js";
import { defaultColumnMap, extractRecords } from "./extract.js";
import { inspectCsv, MAX_DATA_ROWS } from "./index.js";
import { parseCsv } from "./parse.js";
import { fixtureBytes, fixtures } from "./test-support.js";
import { CSV_FINDINGS, type CsvFormat } from "./types.js";

const UTF8: CsvFormat = {
  encoding: "utf-8",
  bom: false,
  delimiter: ",",
  quote: '"',
  eol: "\n",
  quoteAll: false,
};
const utf8 = (s: string) => new TextEncoder().encode(s);

describe("parseCsv", () => {
  it.each(fixtures().map((f) => [f.file, f] as const))(
    "%s: cells equal the UTF-8 source; byte ranges tile the file",
    (_file, f) => {
      const bytes = fixtureBytes(f.file);
      const t = parseCsv(bytes, f.format);
      expect(t.findings).toEqual([]);
      expect(t.headers).toEqual(f.table[0]);
      const source = f.table.slice(1).filter((r) => r.some((c) => c !== ""));
      expect(t.rows.map((r) => r.cells)).toEqual(source);
      expect(t.rows).toHaveLength(f.dataRows);
      // Ranges are ordered, inside the file, and the last one ends at the last byte.
      const all = [t.header, ...t.rows];
      for (let i = 1; i < all.length; i++) {
        expect(all[i]?.byteRange.start).toBeGreaterThanOrEqual(all[i - 1]?.byteRange.end ?? 0);
      }
      expect(all.at(-1)?.byteRange.end).toBe(bytes.length);
    },
  );

  it("keeps a quoted multi-line field in one row, and the row number counts blank records", () => {
    const bytes = utf8('name,address1\n\n"A","line 1\nline 2"\n\nB,x\n');
    const t = parseCsv(bytes, UTF8);
    expect(t.rows.map((r) => [r.index, r.cells])).toEqual([
      [3, ["A", "line 1\nline 2"]],
      [5, ["B", "x"]],
    ]);
    const first = t.rows[0];
    expect(
      first && new TextDecoder().decode(bytes.subarray(first.byteRange.start, first.contentEnd)),
    ).toBe('"A","line 1\nline 2"');
  });

  it("byte ranges are in the original encoding (Shift_JIS double-byte, BOM offset)", () => {
    const f = fixtures().find((x) => x.file === "utf16le-bom-tab-crlf.csv");
    if (!f) throw new Error("fixture missing");
    const t = parseCsv(fixtureBytes(f.file), f.format);
    expect(t.header.byteRange.start).toBe(2);
    const sj = new Uint8Array(iconv.encode("名前,住所\r\n山田,東京\r\n", "shift_jis"));
    const d = detectCsvFormat(sj);
    const ts = parseCsv(sj, d.ok ? d.format : UTF8);
    expect(ts.rows[0]?.byteRange).toEqual({ start: 11, end: sj.length });
  });

  it("reports NUL characters and unpaired surrogates per row (BL-01 7189226229)", () => {
    expect(parseCsv(utf8("a,b\nx\u0000y,z\n"), UTF8).findings).toEqual([
      { code: CSV_FINDINGS.nulCharacter, row: 2, column: 0 },
    ]);
    const lone = Uint8Array.of(0xff, 0xfe, 0x61, 0, 0x2c, 0, 0x62, 0, 0x0a, 0, 0x00, 0xd8, 0x0a, 0);
    const f16: CsvFormat = { ...UTF8, encoding: "utf-16le", bom: true };
    expect(parseCsv(lone, f16).findings).toEqual([
      { code: CSV_FINDINGS.unpairedSurrogate, row: 2, column: 0 },
    ]);
  });

  it("reports malformed quotes with the row", () => {
    const t = parseCsv(utf8('a,b\n"x"y,z\n'), UTF8);
    expect(t.findings).toContainEqual({ code: CSV_FINDINGS.malformedQuotes, row: 2 });
  });
});

describe("inspectCsv", () => {
  it(`rejects more than ${MAX_DATA_ROWS} data rows`, () => {
    const lines = ["name,address1", ...Array.from({ length: 4 }, (_, i) => `n${i},a${i}`)];
    const bytes = utf8(`${lines.join("\n")}\n`);
    expect(inspectCsv(bytes, 4).ok).toBe(true);
    const r = inspectCsv(bytes, 3);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.findings).toEqual([{ code: CSV_FINDINGS.tooManyRows }]);
  });
});

describe("extractRecords (M1-07 column map)", () => {
  it("Windows-1252 cells come out as correct text; blank and whitespace-only rows make no record", () => {
    const f = fixtures().find((x) => x.file === "windows-1252-semicolon-crlf.csv");
    if (!f) throw new Error("fixture missing");
    const t = parseCsv(fixtureBytes(f.file), f.format);
    const map = defaultColumnMap(t.headers);
    expect(map).toEqual({
      name: "name",
      address: ["address1", "address2", "address3"],
      country: "country",
    });
    const recs = extractRecords(t, map);
    expect(recs).toHaveLength(f.dataRows);
    const oc = recs.find((r) => r.name === "O’Connell Trading Ltd");
    expect(oc?.originalLines).toEqual(["Dock Road 2 – Unit 5", "Cork T12 X0Y1", "IE"]);
    expect(oc?.location).toEqual({
      kind: "cell",
      sheet: null,
      row: 5,
      columns: ["address1", "address2", "country"],
    });
    expect(oc?.countryHint).toBe("IE");
    expect(recs.find((r) => r.name === "Søndergaard ApS")?.originalLines[0]).toBe(
      "Østergade 9\nbaghuset",
    );
  });
});
