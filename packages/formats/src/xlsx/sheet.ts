// Shared SheetJS access for the XLSX codec (M2-02): one set of read options, the cell text rule and
// the header-row rule, so the reader and the writer agree on which row is the header.
import * as XLSX from "xlsx";
import type { XlsxCellType } from "./types.js";

export { XLSX };

/**
 * Read options: dense sheets (memory proportional to used cells), formulas and number formats kept
 * (the writer re-emits them), formatted text computed, no dates as `Date` (a date stays a number
 * with its format, as stored), no styles, no VBA.
 */
export const READ_OPTIONS: XLSX.ParsingOptions = Object.freeze({
  type: "array",
  dense: true,
  cellFormula: true,
  cellNF: true,
  cellText: true,
  cellDates: false,
  cellHTML: false,
  cellStyles: false,
  bookVBA: false,
  sheetStubs: false,
  WTF: false,
});

export type Cell = XLSX.CellObject;
export type Rows = (Cell | undefined)[][];

export function readWorkbook(bytes: Uint8Array): XLSX.WorkBook {
  // A fresh copy each time: SheetJS writes into the options object it is given.
  return XLSX.read(bytes, { ...READ_OPTIONS });
}

/** The dense rows of a sheet (`!data`) and its used range, or undefined for an empty sheet. */
export function sheetRows(
  ws: XLSX.WorkSheet | undefined,
): { rows: Rows; range: XLSX.Range } | undefined {
  if (!ws) return undefined;
  const ref = ws["!ref"];
  if (!ref) return undefined;
  const rows = ((ws as XLSX.DenseWorkSheet)["!data"] ?? []) as Rows;
  return { rows, range: XLSX.utils.decode_range(ref) };
}

/** Largest integer a double holds exactly: beyond it the raw value is not a digit string. */
const SAFE = Number.MAX_SAFE_INTEGER;

/**
 * A cell's text: a whole number in the `General` format as its exact digits (Excel's General
 * display rounds long numbers, such as account numbers, to `1.23457E+13`); else the formatted text
 * (`w`), else the raw value as text. Blank and stub cells are "".
 */
export function cellText(cell: Cell | undefined): string {
  if (!cell || cell.t === "z") return "";
  const v = cell.v;
  if (cell.t === "n" && typeof v === "number") {
    const general = cell.z === undefined || cell.z === "General";
    if (general && Number.isInteger(v) && Math.abs(v) <= SAFE) return String(v);
  }
  if (cell.w !== undefined) return cell.w;
  if (v === undefined || v === null) return "";
  return v instanceof Date ? v.toISOString() : String(v);
}

export function cellType(cell: Cell | undefined): XlsxCellType {
  if (!cell || cell.t === "z") return "";
  return cell.t;
}

const blank = (cell: Cell | undefined) => cellText(cell).trim() === "";

/**
 * The header row (0-based) of a sheet: its first non-blank row, when every non-blank cell of that
 * row is text. Undefined when the sheet is empty or its first row holds a number, date, boolean or
 * error (data, not headers).
 */
export function headerRowIndex(rows: Rows, range: XLSX.Range): number | undefined {
  for (let r = range.s.r; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every(blank)) continue;
    return row.every((c) => blank(c) || c?.t === "s") ? r : undefined;
  }
  return undefined;
}
