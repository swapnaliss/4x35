// Lost leading zeros (M2-02 scope 3, ADR 0011): a spreadsheet stores `01067` typed into a number
// cell as the number 1067. A numeric whole-number cell in a column that holds postcodes or account
// numbers, with fewer digits than the column expects, yields `ingest.xlsx.leading_zero_lost`. The
// value is never padded or changed: the finding sends the record to a person (never invent).
//
// A column is zero-sensitive when its header names a postcode or an account, or when another of its
// values is all-digit text that starts with 0. The expected length is the row country's fixed
// postcode length (postcode columns of a row with a country; a country without a fixed length gives
// no finding), else the longest all-digit value in the column.
import { CHROMIUM_POSTCODE_DIGITS } from "./postcode-digits.js";
import { XLSX_FINDINGS, type XlsxFinding, type XlsxRow } from "./types.js";

/** Postcode headers in the languages of the bundled countries (case-insensitive). */
export const POSTCODE_HEADER =
  /post(al)?[\s_-]*code|postcode|\bzip\b|zip[\s_-]*code|\bplz\b|postleitzahl|code[\s_-]*postal|codice[\s_-]*postale|c[oó]digo[\s_-]*postal|\bcap\b|\bcp\b|postnummer|postinumero|postnr|pstcd|\bpin[\s_-]*code\b|郵便番号|우편번호|邮编|邮政编码|郵遞區號/i;

/** Account-number headers (case-insensitive). */
export const ACCOUNT_HEADER =
  /account|\bacct\b|\bacc[\s_-]*(no|nr|number)\b|konto|\biban\b|\bbban\b|compte|rekening|conto|cuenta|口座/i;

const DIGITS = /^\d+$/;

interface Options {
  readonly sheet: string;
  /** 0-based column of the row's country (alpha-2), when the table has one. */
  readonly countryColumn?: number;
}

/** Digit count of a whole, non-negative number cell, else undefined. */
function numericDigits(text: string, type: string): number | undefined {
  return type === "n" && DIGITS.test(text) ? text.length : undefined;
}

export function leadingZeroFindings(
  headers: readonly string[],
  rows: readonly XlsxRow[],
  options: Options,
): XlsxFinding[] {
  const findings: XlsxFinding[] = [];
  for (let column = 0; column < headers.length; column++) {
    const header = headers[column] ?? "";
    const postcode = POSTCODE_HEADER.test(header);
    const account = !postcode && ACCOUNT_HEADER.test(header);
    let longest = 0;
    let zeroText = false;
    for (const row of rows) {
      const text = row.cells[column] ?? "";
      if (!DIGITS.test(text)) continue;
      longest = Math.max(longest, text.length);
      if (row.types[column] === "s" && text.startsWith("0")) zeroText = true;
    }
    if (!postcode && !account && !zeroText) continue;
    for (const row of rows) {
      const digits = numericDigits(row.cells[column] ?? "", row.types[column] ?? "");
      if (digits === undefined) continue;
      const country =
        postcode && options.countryColumn !== undefined
          ? (row.cells[options.countryColumn] ?? "").trim().toUpperCase()
          : "";
      // A postcode of a named country is judged by that country's length only: a column of
      // several countries' postcodes has no common length (a 6-digit RU postcode is whole).
      const expected = country === "" ? longest : CHROMIUM_POSTCODE_DIGITS[country];
      if (expected !== undefined && digits < expected) {
        findings.push({
          code: XLSX_FINDINGS.leadingZeroLost,
          sheet: options.sheet,
          row: row.sheetRow,
          column,
          digits,
          expected,
        });
      }
    }
  }
  return findings.sort((a, b) => (a.row ?? 0) - (b.row ?? 0) || (a.column ?? 0) - (b.column ?? 0));
}
