/**
 * CSV formula-injection guard (M1-07, OWASP "CSV Injection"). A spreadsheet treats a cell that
 * starts with `=`, `+`, `-`, `@`, tab or carriage return as a formula, so every cell 4x35 writes
 * into a new CSV passes `escapeCell`: such a cell gets a leading single quote, which spreadsheets
 * show as text. The cell is never shortened; every other cell is returned unchanged.
 */
export const FORMULA_PREFIXES: readonly string[] = Object.freeze(["=", "+", "-", "@", "\t", "\r"]);

export function escapeCell(value: string): string {
  return FORMULA_PREFIXES.some((p) => value.startsWith(p)) ? `'${value}` : value;
}

/** RFC 4180 quoting of one already escaped cell: quotes when it holds `"`, `,`, CR or LF. */
export function quoteCsv(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** One CSV line (no terminator): every cell escaped against formulas, then quoted. */
export function csvLine(cells: readonly string[]): string {
  return cells.map((c) => quoteCsv(escapeCell(c))).join(",");
}
