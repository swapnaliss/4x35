// detectCsvFormat over every fixture (AC 2) and the cases that must not guess (M2-01).
import iconv from "iconv-lite";
import { describe, expect, it } from "vitest";
import { detectCsvFormat } from "./detect.js";
import { fixtureBytes, fixtures } from "./test-support.js";
import { CSV_ENCODINGS, CSV_EOLS, CSV_FINDINGS } from "./types.js";

const enc = (text: string, e: string) => new Uint8Array(iconv.encode(text, e));

describe("detectCsvFormat: fixtures (AC 2)", () => {
  const all = fixtures();
  it.each(all.map((f) => [f.file, f] as const))("%s", (_file, f) => {
    const r = detectCsvFormat(fixtureBytes(f.file));
    expect(r.findings).toEqual([]);
    expect(r.ok && r.format).toEqual(f.format);
  });

  it("covers every encoding, delimiter and EOL of the ticket", () => {
    const seen = (k: "encoding" | "delimiter" | "eol") => new Set(all.map((f) => f.format[k]));
    expect([...seen("encoding")].sort()).toEqual([...CSV_ENCODINGS].sort());
    expect([...seen("delimiter")].sort()).toEqual([",", ";", "\t", "|"].sort());
    expect([...seen("eol")].sort()).toEqual([...CSV_EOLS].sort());
    expect(new Set(all.map((f) => f.format.bom))).toEqual(new Set([true, false]));
    expect(new Set(all.map((f) => f.format.quote))).toEqual(new Set(['"', "'"]));
  });
});

describe("detectCsvFormat: never a silent guess", () => {
  it("pure ASCII is UTF-8 without BOM", () => {
    const r = detectCsvFormat(enc("name,address1\nA,B\n", "utf-8"));
    expect(r.ok && r.format.encoding).toBe("utf-8");
  });

  it("Latin text without 0x80–0x9F bytes is ISO-8859-1; with them, Windows-1252", () => {
    const plain = detectCsvFormat(enc("name;address1\nMüller;Straße 5\n", "latin1"));
    expect(plain.ok && plain.format.encoding).toBe("iso-8859-1");
    const curly = detectCsvFormat(enc("name;address1\nO’Brien;Straße 5\n", "windows-1252"));
    expect(curly.ok && curly.format.encoding).toBe("windows-1252");
  });

  it("a Windows-1252 file with an undefined byte (0x8D) has no lossless 8-bit candidate", () => {
    const r = detectCsvFormat(Uint8Array.of(0x61, 0x2c, 0x62, 0x0a, 0x8d, 0x2c, 0x63, 0x0a));
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.code).toBe(CSV_FINDINGS.decodeError);
  });

  it("UTF-16 with a BOM and an odd byte count is a decode error", () => {
    const r = detectCsvFormat(Uint8Array.of(0xff, 0xfe, 0x61, 0x00, 0x62));
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.code).toBe(CSV_FINDINGS.decodeError);
  });

  it("mixed EOLs return the candidates and ingest.csv.eol_mixed", () => {
    const r = detectCsvFormat(enc("a,b\r\nc,d\ne,f\n", "utf-8"));
    expect(r.ok).toBe(false);
    expect(r.findings).toEqual([{ code: CSV_FINDINGS.eolMixed, candidates: ["\r\n", "\n"] }]);
  });

  it("two delimiters that both split every row return ingest.csv.delimiter_ambiguous", () => {
    const r = detectCsvFormat(enc("a;b,c\nd;e,f\n", "utf-8"));
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.code).toBe(CSV_FINDINGS.delimiterAmbiguous);
    expect(r.candidates.delimiter).toEqual([",", ";"]);
  });

  it("both quote characters opening fields return ingest.csv.quote_ambiguous", () => {
    const r = detectCsvFormat(enc(`a,b\n"x",'y'\n`, "utf-8"));
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.code).toBe(CSV_FINDINGS.quoteAmbiguous);
  });

  it("apostrophes at the start and end of unquoted values on different lines are not a quote (M3-08)", () => {
    // The pattern of the 20,000-row synthetic list that was refused as csv.malformed_quotes.
    const text =
      "id;name;address1;address2\r\n" +
      "r1;Lea;Esdoornlaan 106;'s-Gravenhage\r\n" +
      "r2;Tara;VIA DEL MANDORLO, 130;39016 SAN NICOLO'\r\n" +
      "r3;Pablo;Wilgenweg 109;'s-Gravenhage\r\n";
    const r = detectCsvFormat(enc(text, "utf-8"));
    expect(r.ok).toBe(true);
    expect(r.ok && r.format.quote).toBe('"');
    expect(r.ok && r.format.delimiter).toBe(";");
    // A single-quoted field on one line is still detected.
    const sq = detectCsvFormat(enc("a;b\n'x;y';z\n", "utf-8"));
    expect(sq.ok && sq.format.quote).toBe("'");
  });

  it("a delimiter inside quotes does not vote; a one-column file is `,`", () => {
    const quoted = detectCsvFormat(enc(`name;city\n"a,b";c\n"d,e";f\n`, "utf-8"));
    expect(quoted.ok && quoted.format.delimiter).toBe(";");
    const one = detectCsvFormat(enc("name\nA\nB\n", "utf-8"));
    expect(one.ok && one.format.delimiter).toBe(",");
  });

  it("an EOL inside quotes is not a terminator", () => {
    const r = detectCsvFormat(enc(`a,b\r\n"x\ny",z\r\n`, "utf-8"));
    expect(r.ok && r.format.eol).toBe("\r\n");
  });

  it("an empty file is ingest.csv.empty", () => {
    expect(detectCsvFormat(new Uint8Array()).findings[0]?.code).toBe(CSV_FINDINGS.empty);
  });
});
