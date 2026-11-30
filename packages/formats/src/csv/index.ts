// CSV codec (M2-01, ADR 0011, `.kiro/specs/ingest-csv/`): pure functions, no DB access, no I/O.
import { detectCsvFormat } from "./detect.js";
import { parseCsv } from "./parse.js";
import { CSV_FINDINGS, type CsvFinding, type CsvFormat, type ParsedTable } from "./types.js";

export { detectCsvFormat, ENCODING_MARGIN, scanRecords } from "./detect.js";
export * from "./extract.js";
export { isBlank, parseCsv } from "./parse.js";
export { canEncode, decodeCsvText, encodeCsvText } from "./text.js";
export * from "./types.js";
export { quoteCell, type WriteResult, writeCsv } from "./write.js";

/** Requirement R1: a batch holds at most this many data rows (one value, from core: M1-08). */
import { MAX_DATA_ROWS } from "@4x35/core";

export { MAX_DATA_ROWS };

/** The batch's `eol` column value for a terminator. */
export const EOL_KIND = { "\r\n": "crlf", "\n": "lf", "\r": "cr" } as const;

export type InspectResult =
  | { readonly ok: true; readonly format: CsvFormat; readonly table: ParsedTable }
  | {
      readonly ok: false;
      /** Present when detection succeeded and a later check failed. */
      readonly format?: CsvFormat;
      readonly findings: readonly CsvFinding[];
    };

/**
 * Detect, parse and check the limits that reject a batch: any detection or parse finding, or more
 * than `MAX_DATA_ROWS` data rows (`ingest.csv.too_many_rows`).
 */
export function inspectCsv(bytes: Uint8Array, maxRows: number = MAX_DATA_ROWS): InspectResult {
  const detected = detectCsvFormat(bytes);
  if (!detected.ok) return { ok: false, findings: detected.findings };
  const { format } = detected;
  const table = parseCsv(bytes, format);
  if (table.findings.length > 0) return { ok: false, format, findings: table.findings };
  if (table.rows.length > maxRows) {
    return { ok: false, format, findings: [{ code: CSV_FINDINGS.tooManyRows }] };
  }
  return { ok: true, format, table };
}
