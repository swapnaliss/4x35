// XLSX codec types (M2-02, ADR 0011, `.kiro/specs/ingest-xlsx/`). Pure data: no I/O.

/** Finding codes of the XLSX codec (`ingest.xlsx.*`). */
export const XLSX_FINDINGS = {
  /** The file is a spreadsheet, but not `.xlsx` (`.xls`, `.xlsb`, `.xlsm`, `.ods`). */
  formatUnsupported: "ingest.xlsx.format_unsupported",
  /** The workbook could not be read. */
  unreadable: "ingest.xlsx.unreadable",
  /** No sheet has a header row (or the chosen sheet has none). */
  noHeader: "ingest.xlsx.no_header",
  /** The requested sheet does not exist. */
  sheetNotFound: "ingest.xlsx.sheet_not_found",
  /** More than `MAX_DATA_ROWS` data rows in the chosen sheet. */
  tooManyRows: "ingest.xlsx.too_many_rows",
  /** A numeric postcode or account cell that likely lost its leading zeros (the value is kept). */
  leadingZeroLost: "ingest.xlsx.leading_zero_lost",
  /** `writeXlsx` was given a row at or above the header row. */
  rowOutOfRange: "ingest.xlsx.row_out_of_range",
} as const;
export type XlsxFindingCode = (typeof XLSX_FINDINGS)[keyof typeof XLSX_FINDINGS];

/** What a ZIP or OLE2 spreadsheet is; only `xlsx` is accepted. */
export const WORKBOOK_FORMATS = ["xlsx", "xls", "xlsb", "xlsm", "ods"] as const;
export type WorkbookFormat = (typeof WORKBOOK_FORMATS)[number];

export interface XlsxFinding {
  readonly code: XlsxFindingCode;
  readonly sheet?: string;
  /** 1-based sheet row number. */
  readonly row?: number;
  /** 0-based column (A = 0). */
  readonly column?: number;
  /** `format_unsupported`: the format the file is. */
  readonly format?: WorkbookFormat;
  /** `leading_zero_lost`: the digits the cell holds and the length the column expects. */
  readonly digits?: number;
  readonly expected?: number;
}

/**
 * A cell's kind as read: SheetJS's `t` (`s` text, `n` number, `b` boolean, `e` error, `d` date
 * when read as dates) and `""` for a blank cell.
 */
export type XlsxCellType = "s" | "n" | "b" | "e" | "d" | "";

export interface XlsxRow {
  /** The 1-based sheet row number (the same value as `sheetRow`; M2-01's `ParsedRow.index`). */
  readonly index: number;
  readonly sheetRow: number;
  /** Cell text by 0-based column (A = 0): the formatted text, else the raw value; blank = "". */
  readonly cells: readonly string[];
  /** Cell kinds, parallel to `cells`. */
  readonly types: readonly XlsxCellType[];
}

/** M2-01's `ParsedTable` shape for one sheet, without byte ranges (a workbook has none). */
export interface XlsxTable {
  readonly sheet: string;
  readonly headers: readonly string[];
  readonly header: XlsxRow;
  /** Data rows below the header (blank rows left out), in sheet order. */
  readonly rows: readonly XlsxRow[];
  /** Non-fatal findings on the rows (`leading_zero_lost`). */
  readonly findings: readonly XlsxFinding[];
}

export type XlsxParseResult =
  | {
      readonly ok: true;
      /** Every sheet name, in workbook order (M2-05's sheet picker). */
      readonly sheets: readonly string[];
      readonly table: XlsxTable;
    }
  | {
      readonly ok: false;
      /** Present when the workbook was read. */
      readonly sheets?: readonly string[];
      readonly findings: readonly XlsxFinding[];
    };

export type XlsxWriteResult =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly findings: readonly XlsxFinding[] };
