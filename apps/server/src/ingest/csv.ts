// CSV ingest glue (M1-07, M2-01): the server side of the `@4x35/formats` codec. The same reader
// serves the upload check, the parse job and the findings export, so a record's `location.row`
// always points at the same record of the original bytes. M2-05 replaces the M1-07 header
// detection (`defaultColumnMap`) with the mapping UI.
import { ROWS_LIMIT_REASON } from "@4x35/core";
import {
  CSV_FINDINGS,
  type CsvFinding,
  type CsvFormat,
  EOL_KIND,
  inspectCsv,
  type ParsedTable,
} from "@4x35/formats";

/** Upload size limit (ticket M1-07; M1-08 hardens the upload path). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Stored as the batch's `failure_reason`; the web app maps each code to its own copy. */
export const FAILURE_REASONS = {
  noAddressColumns: "csv.no_address_columns",
  /** M1-07 batches only: since M2-01 a non-UTF-8 file is decoded in its own encoding. */
  notUtf8: "csv.not_utf8",
} as const;

/**
 * The batch failure reason of a finding: `ingest.csv.decode_error` → `csv.decode_error`. More than
 * 20,000 data rows is the security baseline's `rows.limit` (M1-08 AC 3), whatever the format.
 */
export const failureReasonOf = (f: CsvFinding): string =>
  f.code === CSV_FINDINGS.tooManyRows ? ROWS_LIMIT_REASON : f.code.replace(/^ingest\./, "");

/** Fixed problem `detail` per reason: never request content. */
const DETAILS: Readonly<Record<string, string>> = {
  [ROWS_LIMIT_REASON]: "The file has more than 20,000 data rows. Split it and upload each part.",
  "parse.timeout": "The file took too long to read. Split it into smaller files and upload each.",
  "parse.crashed":
    "The file could not be read within the memory limit. Split it and upload each part.",
  "quota.rows_per_day":
    "This upload would pass the workspace's rows for today. Upload it after 00:00 UTC.",
  "csv.decode_error":
    "The file is not text in a supported encoding (UTF-8, UTF-16 with BOM, Windows-1252, ISO-8859-1, Shift_JIS).",
  "csv.encoding_ambiguous":
    "The file's encoding could not be told apart from another one. Save it as CSV UTF-8 and upload it again.",
  "csv.delimiter_ambiguous":
    "More than one delimiter splits every row. Save the file with one delimiter and upload it again.",
  "csv.quote_ambiguous":
    "The file quotes fields with both ' and \". Save it with one quote character and upload it again.",
  "csv.eol_mixed":
    "The file mixes line endings. Save it with one kind of line ending and upload it again.",
  "csv.nul_character":
    "A cell holds a NUL character, which cannot be stored. Remove it and upload again.",
  "csv.unpaired_surrogate":
    "A cell holds a broken UTF-16 character, which cannot be stored. Fix it and upload again.",
  "csv.malformed_quotes":
    "A quoted field is not closed properly. Fix the quoting and upload again.",
  "csv.empty": "The file is empty.",
};

export const detailOf = (reason: string): string =>
  DETAILS[reason] ?? "The file could not be read as CSV.";

/** The batch's `encoding`, `delimiter` and `eol` columns for a detected format. */
export function formatColumns(format: CsvFormat): {
  encoding: string;
  delimiter: string;
  eol: string;
} {
  return { encoding: format.encoding, delimiter: format.delimiter, eol: EOL_KIND[format.eol] };
}

export type CsvCheck =
  | { readonly ok: true; readonly format: CsvFormat; readonly table: ParsedTable }
  | {
      readonly ok: false;
      readonly format?: CsvFormat;
      readonly reason: string;
      readonly findings: readonly CsvFinding[];
    };

/** Detect, parse and check the limits (≤ 20,000 data rows, no decode or parse finding). */
export function checkCsv(bytes: Uint8Array): CsvCheck {
  const r = inspectCsv(bytes);
  if (r.ok) return r;
  const first = r.findings[0];
  return {
    ok: false,
    ...(r.format ? { format: r.format } : {}),
    reason: first ? failureReasonOf(first) : "csv.decode_error",
    findings: r.findings,
  };
}
