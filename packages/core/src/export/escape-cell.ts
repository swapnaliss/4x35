/**
 * CSV formula-injection guard (M1-07, OWASP "CSV Injection"). A spreadsheet treats a cell that
 * starts with `=`, `+`, `-`, `@`, tab or carriage return as a formula, so every cell 4x35 writes
 * into a new CSV passes `escapeCell`: such a cell gets a leading single quote, which spreadsheets
 * show as text. The cell is never shortened; every other cell is returned unchanged.
 *
 * M1-08: `escapeCell` is the single function every CSV/XLSX writer uses for new values (a lint test,
 * `apps/server/test/escape-writers.test.ts`, fails on a writer that builds cells without it). A cell
 * that already starts with the quote is escaped too, so `unescapeCell` returns the exact original
 * (P-escape-cell-safe).
 */
export const FORMULA_PREFIXES: readonly string[] = Object.freeze(["=", "+", "-", "@", "\t", "\r"]);

/** The escape mark: a leading single quote. */
export const ESCAPE_MARK = "'";

const needsEscape = (value: string): boolean =>
  value.startsWith(ESCAPE_MARK) || FORMULA_PREFIXES.some((p) => value.startsWith(p));

export function escapeCell(value: string): string {
  return needsEscape(value) ? `${ESCAPE_MARK}${value}` : value;
}

/** The inverse of `escapeCell`: `unescapeCell(escapeCell(v)) === v` for every string. */
export function unescapeCell(cell: string): string {
  return cell.startsWith(ESCAPE_MARK) ? cell.slice(ESCAPE_MARK.length) : cell;
}

/** RFC 4180 quoting of one already escaped cell: quotes when it holds `"`, `,`, CR or LF. */
export function quoteCsv(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** One CSV line (no terminator): every cell escaped against formulas, then quoted. */
export function csvLine(cells: readonly string[]): string {
  return cells.map((c) => quoteCsv(escapeCell(c))).join(",");
}
