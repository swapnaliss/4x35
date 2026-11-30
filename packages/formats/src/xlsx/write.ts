// XLSX writer (M2-02, ADR 0011, `.kiro/specs/ingest-xlsx/`): the corrected list in its original
// layout. Every original cell keeps its value, type, number format and formula text (P-XLSX-1,
// P-XLSX-2); new columns are appended after the last used column, on the header row and the given
// rows, as text cells whose value passes `escapeCell` (P-XLSX-3: never a formula). The promise is
// "same columns and values", not identical formatting: styles and column widths are not kept.
//
// Text round-trip: OOXML stores `_xHHHH_` as an escaped character and drops CR in XML, so every
// text cell is encoded on the way out (an underscore that starts `_xHHHH_`, either case, becomes
// `_x005F_`, CR
// becomes `_x000D_`) and SheetJS's reader decodes it back to the same string.
import { escapeCell } from "@4x35/core";
import { type Cell, headerRowIndex, readWorkbook, sheetRows, XLSX } from "./sheet.js";
import { XLSX_FINDINGS, type XlsxWriteResult } from "./types.js";

/** OOXML text encoding of one string (ECMA-376 `ST_Xstring`): the inverse of SheetJS's decode. */
export function encodeXstring(value: string): string {
  return value.replace(/_(?=[xX][0-9A-Fa-f]{4}_)/g, "_x005F_").replaceAll("\r", "_x000D_");
}

/**
 * Prepares every sheet for SheetJS's writer: text cells encoded, and a row array for every row of
 * the used range (the dense writer reads `!data[r][c]` for each row of `!ref` without a check).
 */
function prepareSheets(wb: XLSX.WorkBook): void {
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name] as XLSX.DenseWorkSheet | undefined;
    if (!ws?.["!ref"]) continue;
    ws["!data"] ??= [];
    const data = ws["!data"];
    const range = XLSX.utils.decode_range(ws["!ref"]);
    for (let r = range.s.r; r <= range.e.r; r++) data[r] ??= [];
    for (const row of data) {
      if (!row) continue;
      for (const cell of row) {
        if (cell?.t === "s" && typeof cell.v === "string") cell.v = encodeXstring(cell.v);
      }
    }
  }
}

/** A new text cell: the value escaped against formulas, never a formula itself (encoded later). */
function textCell(value: string): Cell {
  return { t: "s", v: escapeCell(value) };
}

/**
 * @param sheet        the sheet the records were read from (`XlsxTable.sheet`)
 * @param newColumns   names of the appended columns, written on the header row
 * @param valuesByRow  1-based sheet row number (`XlsxRow.sheetRow`) → values, one per new column;
 *                     a missing row or value (or "") is an empty cell
 */
export function writeXlsx(
  originalBytes: Uint8Array,
  sheet: string,
  newColumns: readonly string[],
  valuesByRow: ReadonlyMap<number, readonly string[]>,
): XlsxWriteResult {
  let wb: XLSX.WorkBook;
  try {
    wb = readWorkbook(originalBytes);
  } catch {
    return { ok: false, findings: [{ code: XLSX_FINDINGS.unreadable }] };
  }
  const ws = wb.Sheets[sheet];
  if (!ws || !wb.SheetNames.includes(sheet)) {
    return { ok: false, findings: [{ code: XLSX_FINDINGS.sheetNotFound, sheet }] };
  }
  const sr = sheetRows(ws);
  const header = sr ? headerRowIndex(sr.rows, sr.range) : undefined;
  if (!sr || header === undefined) {
    return { ok: false, findings: [{ code: XLSX_FINDINGS.noHeader, sheet }] };
  }
  const outOfRange = [...valuesByRow.keys()].filter(
    (row) => !Number.isInteger(row) || row <= header + 1 || row > 1_048_576,
  );
  if (outOfRange.length > 0) {
    return {
      ok: false,
      findings: outOfRange.map((row) => ({ code: XLSX_FINDINGS.rowOutOfRange, sheet, row })),
    };
  }

  if (newColumns.length > 0) {
    const { range } = sr;
    const dense = ws as XLSX.DenseWorkSheet;
    dense["!data"] ??= [];
    const rows = dense["!data"] as (Cell | undefined)[][];
    const first = range.e.c + 1;
    const put = (r: number, c: number, value: string) => {
      if (value === "") return;
      rows[r] ??= [];
      (rows[r] as (Cell | undefined)[])[c] = textCell(value);
    };
    newColumns.forEach((name, j) => {
      put(header, first + j, name);
    });
    for (const [sheetRow, values] of valuesByRow) {
      newColumns.forEach((_, j) => {
        put(sheetRow - 1, first + j, values[j] ?? "");
      });
    }
    const last = Math.max(range.e.r, ...[...valuesByRow.keys()].map((r) => r - 1));
    ws["!ref"] = XLSX.utils.encode_range({
      s: range.s,
      e: { r: last, c: first + newColumns.length - 1 },
    });
  }
  prepareSheets(wb);
  const out = XLSX.write(wb, {
    type: "array",
    bookType: "xlsx",
    bookSST: true,
    compression: true,
  }) as ArrayBuffer;
  return { ok: true, bytes: new Uint8Array(out) };
}
