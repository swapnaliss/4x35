// XLSX ingest glue (M2-02, `.kiro/specs/ingest-xlsx/`): the server side of the `@4x35/formats` XLSX
// codec. The same reader serves the upload check and the parse job, so a record's `location.row`
// always points at the same sheet row of the original workbook. Loaded by the parse worker
// (`parse-worker.ts`) with its own extension, so it imports packages only (no relative module).
import { ROWS_LIMIT_REASON } from "@4x35/core";
import { parseXlsx, XLSX_FINDINGS, type XlsxFinding, type XlsxTable } from "@4x35/formats";

/** The batch's `encoding` for a workbook: its parts are XML read as Unicode text. */
export const XLSX_ENCODING = "utf-8";

/** Batch failure reasons of a rejected workbook (the finding code without `ingest.`). */
export const XLSX_REASONS = {
  unreadable: "xlsx.unreadable",
  noHeader: "xlsx.no_header",
  formatUnsupported: "xlsx.format_unsupported",
  noAddressColumns: "xlsx.no_address_columns",
} as const;

export type XlsxCheck =
  | { readonly ok: true; readonly sheets: readonly string[]; readonly table: XlsxTable }
  | { readonly ok: false; readonly reason: string; readonly findings: readonly XlsxFinding[] };

/** More than 20,000 data rows is the shared `rows.limit` (M1-08 AC 3). */
const reasonOf = (f: XlsxFinding | undefined): string =>
  f === undefined
    ? XLSX_REASONS.unreadable
    : f.code === XLSX_FINDINGS.tooManyRows
      ? ROWS_LIMIT_REASON
      : f.code.replace(/^ingest\./, "");

/**
 * Read the default sheet (the first with a header row), or the named one (M2-05: the sheet a
 * confirmed mapping chose), and check the limits.
 */
export function checkXlsx(bytes: Uint8Array, sheet?: string): XlsxCheck {
  const r = parseXlsx(bytes, sheet === undefined ? {} : { sheet });
  if (r.ok) return { ok: true, sheets: r.sheets, table: r.table };
  return { ok: false, reason: reasonOf(r.findings[0]), findings: r.findings };
}

/** Fixed problem `detail` per XLSX reason: never request content. */
export const XLSX_DETAILS: Readonly<Record<string, string>> = {
  [XLSX_REASONS.unreadable]:
    "The workbook could not be read. Open it in a spreadsheet program, save it as .xlsx and upload it again.",
  [XLSX_REASONS.noHeader]:
    "No sheet starts with a header row. Put the column names in the first filled row of the sheet.",
  [XLSX_REASONS.formatUnsupported]:
    "The file is not an .xlsx workbook. Save it as .xlsx (Excel Workbook) and upload it again.",
  [XLSX_REASONS.noAddressColumns]:
    "The sheet has no address columns (address1 to address4). Rename the address columns and upload again.",
  [ROWS_LIMIT_REASON]: "The sheet has more than 20,000 data rows. Split it and upload each part.",
};
