// Test-only domain arbitraries for the CSV properties (M2-01, `.kiro/steering/specs.md`): tables of
// address-like cells with quotes, embedded delimiters, embedded newlines, empty cells, whitespace
// runs (3+, tabs, NBSP) and non-ASCII text in the repertoire of every supported encoding (NFC and
// NFD where the encoding holds combining marks). Never bare `fc.string()`. Not part of the build.
import { readFileSync } from "node:fs";
import fc from "fast-check";
import { encodeCsvText } from "./text.js";
import type { CsvDelimiter, CsvEncoding, CsvEol, CsvFormat, CsvQuote } from "./types.js";

/** numRuns for every property: FC_NUM_RUNS, never below the ticket's 500. */
export const NUM_RUNS = Math.max(500, Number(process.env.FC_NUM_RUNS ?? 0) || 0);

const chars = (s: string) => fc.constantFrom(...[...s]);

const ascii = chars("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.-/#()&");
const latin1Letters = chars("ÄÖÜäöüßÉÈÊéèêÇçÑñÅåØøÆæÐðÞþºª");
const cp1252Only = chars("€’‘“”–—ŠšŽžŒœŸ");
const cjk = chars("東京都千代田区丸の内一丁目番地号大阪府名古屋市北海道札幌ビル階〒－");
const kana = chars("あいうえおカキクケコさくらみどり");
const devanagari = chars("मुंबईनगरदिल्लीमार्ग");
const arabic = chars("شارعالملكفهدالرياض");
const cyrillic = chars("МоскваулицаТверскаядомЁё");
const nfdLatin = fc.constantFrom("é", "ä", "ö", "ü", "ç", "Å");

/** Characters each encoding can hold, beyond ASCII. */
function repertoire(encoding: CsvEncoding): fc.Arbitrary<string> {
  switch (encoding) {
    case "utf-8":
    case "utf-16le":
    case "utf-16be":
      return fc.oneof(latin1Letters, cp1252Only, cjk, kana, devanagari, arabic, cyrillic, nfdLatin);
    case "windows-1252":
      return fc.oneof(latin1Letters, cp1252Only);
    case "iso-8859-1":
      return latin1Letters;
    case "shift_jis":
      return fc.oneof(cjk, kana);
  }
}

/** Whitespace runs: space, 3+ spaces, tabs, NBSP (or the ideographic space in Shift_JIS). */
function whitespace(encoding: CsvEncoding): fc.Arbitrary<string> {
  const wide = encoding === "shift_jis" ? "　" : " ";
  return fc.oneof(
    { weight: 4, arbitrary: fc.constant(" ") },
    { weight: 1, arbitrary: fc.constantFrom("   ", "\t", "\t\t\t", wide, `${wide}${wide}${wide}`) },
  );
}

/** One cell: empty, or words with whitespace, delimiters, quotes and newlines mixed in. */
export function cell(
  encoding: CsvEncoding,
  delimiter: CsvDelimiter,
  quote: CsvQuote,
): fc.Arbitrary<string> {
  const piece = fc.oneof(
    { weight: 6, arbitrary: ascii },
    { weight: 4, arbitrary: repertoire(encoding) },
    { weight: 2, arbitrary: whitespace(encoding) },
    { weight: 1, arbitrary: fc.constantFrom(delimiter, quote, `${quote}${quote}`, ",", ";") },
    { weight: 1, arbitrary: fc.constantFrom("\n", "\r\n", "\r") },
  );
  // Lengths around the PostalAddress24 limits (15–17, 34–36, 69–71 characters).
  const aroundLimit = fc
    .tuple(
      fc.constantFrom(15, 16, 17, 34, 35, 36, 69, 70, 71),
      fc.array(fc.oneof(ascii, repertoire(encoding)), { minLength: 71, maxLength: 71 }),
    )
    .map(([n, a]) => [...a.join("")].slice(0, n).join(""))
    .filter((c) => !c.startsWith(quote === '"' ? "'" : '"'));
  return fc.oneof(
    { weight: 1, arbitrary: fc.constant("") },
    { weight: 1, arbitrary: aroundLimit },
    {
      weight: 6,
      arbitrary: fc
        .array(piece, { minLength: 1, maxLength: 24 })
        .map((p) => p.join(""))
        // A cell opening with the other quote character would be a second quoting style.
        .filter((c) => !c.startsWith(quote === '"' ? "'" : '"')),
    },
  );
}

export interface GeneratedTable {
  readonly format: CsvFormat;
  readonly headers: string[];
  readonly rows: string[][];
}

export const encodingArb = fc.constantFrom<CsvEncoding>(
  "utf-8",
  "utf-16le",
  "utf-16be",
  "windows-1252",
  "iso-8859-1",
  "shift_jis",
);

/** A format plus a table that fits it (every cell encodable). */
export const generatedTable: fc.Arbitrary<GeneratedTable> = fc
  .record({
    encoding: encodingArb,
    bomWanted: fc.boolean(),
    delimiter: fc.constantFrom<CsvDelimiter>(",", ";", "\t", "|"),
    quote: fc.constantFrom<CsvQuote>('"', '"', "'"),
    eol: fc.constantFrom<CsvEol>("\r\n", "\n", "\r"),
    quoteAll: fc.boolean(),
    width: fc.integer({ min: 2, max: 5 }),
  })
  .chain((f) => {
    const bom = f.encoding.startsWith("utf-16") || (f.encoding === "utf-8" && f.bomWanted);
    const format: CsvFormat = {
      encoding: f.encoding,
      bom,
      delimiter: f.delimiter,
      quote: f.quote,
      eol: f.eol,
      quoteAll: f.quoteAll,
    };
    const headers = Array.from({ length: f.width }, (_, i) => `col${i + 1}`);
    const row = fc.array(cell(f.encoding, f.delimiter, f.quote), {
      minLength: f.width,
      maxLength: f.width,
    });
    return fc.record({
      format: fc.constant(format),
      headers: fc.constant(headers),
      rows: fc.array(row, { minLength: 0, maxLength: 12 }),
    });
  });

/** Serialises a generated table in its format (RFC 4180 quoting with the format's quote). */
export function serialise(t: GeneratedTable, trailingEol = true): Uint8Array {
  const { delimiter, quote, eol, quoteAll } = t.format;
  const q = (c: string) =>
    quoteAll || [delimiter, quote, "\r", "\n"].some((s) => c.includes(s)) || c === ""
      ? `${quote}${c.replaceAll(quote, quote + quote)}${quote}`
      : c;
  // Empty cells are quoted when the row would otherwise be one empty field (a blank record).
  const lines = [t.headers, ...t.rows].map((r) =>
    r.map((c) => (c === "" && !quoteAll ? "" : q(c))).join(delimiter),
  );
  const text = lines.join(eol) + (trailingEol ? eol : "");
  return encodeCsvText(text, t.format);
}

/** Fixture manifest (`fixtures/ingest/csv/manifest.json`, written by make-fixtures.ts). */
export interface FixtureEntry {
  readonly file: string;
  readonly format: CsvFormat;
  readonly dataRows: number;
  readonly table: string[][];
}

export const FIXTURE_DIR = new URL("../../../../fixtures/ingest/csv/", import.meta.url);

export function fixtures(): FixtureEntry[] {
  return JSON.parse(readFileSync(new URL("manifest.json", FIXTURE_DIR), "utf8")) as FixtureEntry[];
}

export function fixtureBytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(file, FIXTURE_DIR)));
}
