// CSV codec types (M2-01, ADR 0011, `.kiro/specs/ingest-csv/`). Pure data: no I/O.

export const CSV_ENCODINGS = [
  "utf-8",
  "utf-16le",
  "utf-16be",
  "windows-1252",
  "iso-8859-1",
  "shift_jis",
] as const;
export type CsvEncoding = (typeof CSV_ENCODINGS)[number];

export const CSV_DELIMITERS = [",", ";", "\t", "|"] as const;
export type CsvDelimiter = (typeof CSV_DELIMITERS)[number];

export const CSV_QUOTES = ['"', "'"] as const;
export type CsvQuote = (typeof CSV_QUOTES)[number];

export const CSV_EOLS = ["\r\n", "\n", "\r"] as const;
export type CsvEol = (typeof CSV_EOLS)[number];

/** The layout of a CSV file, re-derived from its immutable original bytes. */
export interface CsvFormat {
  readonly encoding: CsvEncoding;
  /** The file starts with a byte order mark (UTF-8, UTF-16LE or UTF-16BE). */
  readonly bom: boolean;
  readonly delimiter: CsvDelimiter;
  readonly quote: CsvQuote;
  /** The record terminator. A file with one record and no terminator reports `\r\n`. */
  readonly eol: CsvEol;
  /** Every header field is quoted, so new cells are quoted too. */
  readonly quoteAll: boolean;
}

/** Finding codes of the CSV codec (`ingest.csv.*`). */
export const CSV_FINDINGS = {
  decodeError: "ingest.csv.decode_error",
  encodingAmbiguous: "ingest.csv.encoding_ambiguous",
  delimiterAmbiguous: "ingest.csv.delimiter_ambiguous",
  quoteAmbiguous: "ingest.csv.quote_ambiguous",
  eolMixed: "ingest.csv.eol_mixed",
  nulCharacter: "ingest.csv.nul_character",
  unpairedSurrogate: "ingest.csv.unpaired_surrogate",
  malformedQuotes: "ingest.csv.malformed_quotes",
  tooManyRows: "ingest.csv.too_many_rows",
  empty: "ingest.csv.empty",
  unencodableValue: "ingest.csv.unencodable_value",
} as const;
export type CsvFindingCode = (typeof CSV_FINDINGS)[keyof typeof CSV_FINDINGS];

export interface CsvFinding {
  readonly code: CsvFindingCode;
  /** Record number (header = 1) when the finding is about one record. */
  readonly row?: number;
  /** 0-based column (for a new value: its index in the written row). */
  readonly column?: number;
  /** The candidates when detection could not decide. */
  readonly candidates?: readonly string[];
}

export interface DetectionCandidates {
  readonly encoding: readonly CsvEncoding[];
  readonly delimiter: readonly CsvDelimiter[];
  readonly quote: readonly CsvQuote[];
  readonly eol: readonly CsvEol[];
}

export type DetectResult =
  | {
      readonly ok: true;
      readonly format: CsvFormat;
      readonly candidates: DetectionCandidates;
      readonly findings: readonly [];
    }
  | {
      readonly ok: false;
      readonly candidates: DetectionCandidates;
      readonly findings: readonly CsvFinding[];
    };

/** Half-open byte range `[start, end)` in the original file (BOM included in the offsets). */
export interface ByteRange {
  readonly start: number;
  readonly end: number;
}

export interface ParsedRow {
  /** Physical record number: the header is 1, blank records are counted (but not returned). */
  readonly index: number;
  readonly cells: readonly string[];
  /** The record and its terminator. */
  readonly byteRange: ByteRange;
  /** Where the record's content ends: `byteRange.end` minus its terminator. */
  readonly contentEnd: number;
}

export interface ParsedTable {
  readonly headers: readonly string[];
  readonly header: ParsedRow;
  /** Data records (blank records left out), in file order. */
  readonly rows: readonly ParsedRow[];
  readonly findings: readonly CsvFinding[];
}
