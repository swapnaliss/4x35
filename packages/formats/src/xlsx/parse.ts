// XLSX reader (M2-02, ADR 0011, `.kiro/specs/ingest-xlsx/`): a workbook's sheet as M2-01's table
// shape, plus the sheet name, each row's sheet row number and the sheet list. Pure: bytes in, data
// out. Cell text is never trimmed or rewritten (R5); merged cells keep their value in the anchor
// cell only (nothing is copied into the rest of the range).
import { MAX_DATA_ROWS } from "@4x35/core";
import { defaultColumnMap } from "../csv/extract.js";
import { classifyWorkbook } from "./detect.js";
import { leadingZeroFindings } from "./leading-zero.js";
import {
  type Cell,
  cellText,
  cellType,
  headerRowIndex,
  readWorkbook,
  sheetRows,
  type XLSX,
} from "./sheet.js";
import { XLSX_FINDINGS, type XlsxParseResult, type XlsxRow, type XlsxTable } from "./types.js";

type XlsxWorkbook = XLSX.WorkBook;

export interface ParseXlsxOptions {
  /** The sheet to read; default: the first sheet with a header row. */
  readonly sheet?: string;
  /** Data rows allowed (R1); more gives `ingest.xlsx.too_many_rows`. */
  readonly maxRows?: number;
}

function rowOf(cells: readonly (Cell | undefined)[], width: number, sheetRow: number): XlsxRow {
  const text: string[] = [];
  const types: XlsxRow["types"][number][] = [];
  for (let c = 0; c < width; c++) {
    text.push(cellText(cells[c]));
    types.push(cellType(cells[c]));
  }
  return { index: sheetRow, sheetRow, cells: text, types };
}

function tableOf(wb: XlsxWorkbook, sheet: string): XlsxTable | undefined {
  const sr = sheetRows(wb.Sheets[sheet]);
  if (!sr) return undefined;
  const header = headerRowIndex(sr.rows, sr.range);
  if (header === undefined) return undefined;
  // The width is the longest stored row, not the declared range: a range such as A1:XFD1048576
  // over a few cells must not cost a loop over every column.
  let width = 0;
  for (let r = header; r < sr.rows.length; r++) width = Math.max(width, sr.rows[r]?.length ?? 0);
  const rows: XlsxRow[] = [];
  for (let r = header + 1; r < sr.rows.length; r++) {
    const cells = sr.rows[r];
    if (!cells) continue;
    const row = rowOf(cells, width, r + 1);
    if (row.cells.every((c) => c.trim() === "")) continue;
    rows.push(row);
  }
  const headerRow = rowOf(sr.rows[header] ?? [], width, header + 1);
  const country = defaultColumnMap(headerRow.cells).country;
  const countryColumn = country === undefined ? undefined : headerRow.cells.indexOf(country);
  return {
    sheet,
    headers: headerRow.cells,
    header: headerRow,
    rows,
    findings: leadingZeroFindings(headerRow.cells, rows, {
      sheet,
      ...(countryColumn === undefined ? {} : { countryColumn }),
    }),
  };
}

/** Read a workbook's sheet: `options.sheet`, else the first sheet with a header row. */
export function parseXlsx(bytes: Uint8Array, options: ParseXlsxOptions = {}): XlsxParseResult {
  const format = classifyWorkbook(bytes);
  if (format !== "xlsx") {
    return {
      ok: false,
      findings: [
        format === undefined
          ? { code: XLSX_FINDINGS.unreadable }
          : { code: XLSX_FINDINGS.formatUnsupported, format },
      ],
    };
  }
  let wb: XlsxWorkbook;
  try {
    wb = readWorkbook(bytes);
  } catch {
    return { ok: false, findings: [{ code: XLSX_FINDINGS.unreadable }] };
  }
  const sheets = [...wb.SheetNames];
  let table: XlsxTable | undefined;
  if (options.sheet !== undefined) {
    if (!sheets.includes(options.sheet)) {
      return {
        ok: false,
        sheets,
        findings: [{ code: XLSX_FINDINGS.sheetNotFound, sheet: options.sheet }],
      };
    }
    table = tableOf(wb, options.sheet);
  } else {
    for (const name of sheets) {
      table = tableOf(wb, name);
      if (table) break;
    }
  }
  if (!table) {
    return {
      ok: false,
      sheets,
      findings: [
        { code: XLSX_FINDINGS.noHeader, ...(options.sheet ? { sheet: options.sheet } : {}) },
      ],
    };
  }
  const maxRows = options.maxRows ?? MAX_DATA_ROWS;
  if (table.rows.length > maxRows) {
    return {
      ok: false,
      sheets,
      findings: [{ code: XLSX_FINDINGS.tooManyRows, sheet: table.sheet }],
    };
  }
  return { ok: true, sheets, table };
}
