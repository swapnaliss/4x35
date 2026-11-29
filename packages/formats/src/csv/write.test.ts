// writeCsv (M2-01): byte-identical round trip of the Shift_JIS and Windows-1252 fixtures (AC 4),
// no lossy substitute (AC 5), formula escaping of new values only (AC 6).
import iconv from "iconv-lite";
import { describe, expect, it } from "vitest";
import { detectCsvFormat } from "./detect.js";
import { parseCsv } from "./parse.js";
import { fixtureBytes } from "./test-support.js";
import { CSV_FINDINGS, type CsvFormat } from "./types.js";
import { writeCsv } from "./write.js";

function load(file: string): { bytes: Uint8Array; format: CsvFormat } {
  const bytes = fixtureBytes(file);
  const d = detectCsvFormat(bytes);
  if (!d.ok) throw new Error(`${file}: ${JSON.stringify(d.findings)}`);
  return { bytes, format: d.format };
}

const decode = (b: Uint8Array, f: CsvFormat) =>
  iconv.decode(Buffer.from(b), f.encoding, { stripBOM: false });

describe("AC 4: Shift_JIS and Windows-1252 fixtures", () => {
  for (const file of ["shift_jis-comma-crlf.csv", "windows-1252-semicolon-crlf.csv"]) {
    it(`${file}: no change → byte-identical`, () => {
      const { bytes, format } = load(file);
      const out = writeCsv(bytes, format, [], new Map());
      expect(out.ok && Buffer.from(out.bytes).equals(Buffer.from(bytes))).toBe(true);
    });

    it(`${file}: appended columns keep every original row as a byte prefix (P-CSV-2)`, () => {
      const { bytes, format } = load(file);
      const before = parseCsv(bytes, format);
      const values = new Map(before.rows.map((r) => [r.index, [`v${r.index}`, ""]]));
      const out = writeCsv(bytes, format, ["Ctry (4x35)", "note"], values);
      if (!out.ok) throw new Error(JSON.stringify(out.findings));
      const after = parseCsv(out.bytes, format);
      expect(after.headers).toEqual([...before.headers, "Ctry (4x35)", "note"]);
      for (const [i, row] of [before.header, ...before.rows].entries()) {
        const written = [after.header, ...after.rows][i];
        if (!written) throw new Error("row missing");
        const orig = bytes.subarray(row.byteRange.start, row.contentEnd);
        const got = out.bytes.subarray(written.byteRange.start, written.byteRange.end);
        expect(Buffer.from(got.subarray(0, orig.length)).equals(Buffer.from(orig))).toBe(true);
        expect(written.cells.slice(0, row.cells.length)).toEqual(row.cells);
      }
      expect(after.rows.map((r) => r.cells.at(-2))).toEqual(before.rows.map((r) => `v${r.index}`));
    });
  }

  it("a Japanese value is written in Shift_JIS", () => {
    const { bytes, format } = load("shift_jis-comma-crlf.csv");
    const out = writeCsv(bytes, format, ["都道府県"], new Map([[2, ["東京都"]]]));
    if (!out.ok) throw new Error("not written");
    expect(decode(out.bytes, format).split("\r\n")[1]).toMatch(/,東京都$/);
  });
});

describe("AC 5: a value the encoding cannot hold", () => {
  it("東京 into Windows-1252 → ingest.csv.unencodable_value and no bytes", () => {
    const { bytes, format } = load("windows-1252-semicolon-crlf.csv");
    expect(format.encoding).toBe("windows-1252");
    const out = writeCsv(bytes, format, ["town"], new Map([[3, ["東京"]]]));
    expect(out.ok).toBe(false);
    expect(!out.ok && out.findings).toEqual([
      { code: CSV_FINDINGS.unencodableValue, row: 3, column: 5 },
    ]);
    expect("bytes" in out).toBe(false);
  });

  it("€ into ISO-8859-1 is unencodable too (never `?`)", () => {
    const { bytes, format } = load("iso-8859-1-pipe-cr.csv");
    const out = writeCsv(bytes, format, ["price"], new Map([[2, ["10 €"]]]));
    expect(!out.ok && out.findings[0]?.code).toBe(CSV_FINDINGS.unencodableValue);
  });
});

describe("AC 6: formula escaping of new values only", () => {
  it("new values starting with = + - @ are escaped; an original cell with the prefix is unchanged", () => {
    const text = "name,address1\r\n=SUM(A1),-5 Main St\r\n@home,+1 Road\r\nplain,x\r\n";
    const bytes = new TextEncoder().encode(text);
    const d = detectCsvFormat(bytes);
    if (!d.ok) throw new Error("not detected");
    const out = writeCsv(
      bytes,
      d.format,
      ["a", "b"],
      new Map([
        [2, ["=1+1", "+49 30"]],
        [3, ["-1", "@x"]],
        [4, ["safe", '=HYPERLINK("http://example.test")']],
      ]),
    );
    if (!out.ok) throw new Error("not written");
    expect(new TextDecoder().decode(out.bytes)).toBe(
      "name,address1,a,b\r\n" +
        "=SUM(A1),-5 Main St,'=1+1,'+49 30\r\n" +
        "@home,+1 Road,'-1,'@x\r\n" +
        `plain,x,safe,"'=HYPERLINK(""http://example.test"")"\r\n`,
    );
  });

  it("quote-all files quote new cells; short rows are padded so new columns line up", () => {
    const text = '"name"\t"address1"\t"country"\n"A"\t"x"\n';
    const bytes = new TextEncoder().encode(text);
    const d = detectCsvFormat(bytes);
    if (!d.ok) throw new Error("not detected");
    expect(d.format.quoteAll).toBe(true);
    const out = writeCsv(bytes, d.format, ["new"], new Map([[2, ["v"]]]));
    if (!out.ok) throw new Error("not written");
    expect(new TextDecoder().decode(out.bytes)).toBe(
      '"name"\t"address1"\t"country"\t"new"\n"A"\t"x"\t""\t"v"\n',
    );
  });

  it("a last row without a terminator gains its cells at the end", () => {
    const bytes = new TextEncoder().encode("name,address1\nA,x");
    const d = detectCsvFormat(bytes);
    if (!d.ok) throw new Error("not detected");
    const out = writeCsv(bytes, d.format, ["n"], new Map([[2, ["1"]]]));
    expect(out.ok && new TextDecoder().decode(out.bytes)).toBe("name,address1,n\nA,x,1");
  });
});
