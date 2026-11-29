// CSV reading for the thin slice (M1-07): UTF-8 only, header detection by column name. The same
// reader serves the parse job and the findings export, so a record's `location.row` always points
// at the same row of the original bytes. M2-01 replaces the UTF-8-only decode with the encoding
// round-trip; M2-05 replaces header detection with the mapping UI.
import Papa from "papaparse";

/** Upload size limit (ticket M1-07; M1-08 hardens the upload path). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** The header names the thin slice detects (case-insensitive, trimmed). */
export const ADDRESS_COLUMNS = ["address1", "address2", "address3", "address4"] as const;
export const NAME_COLUMN = "name";
export const COUNTRY_COLUMN = "country";

/** Stored as the batch's `failure_reason`; the web app maps each code to its own copy. */
export const FAILURE_REASONS = {
  noAddressColumns: "csv.no_address_columns",
  notUtf8: "csv.not_utf8",
} as const;

/** Decodes strict UTF-8 (a BOM is dropped); undefined when the bytes are not valid UTF-8. */
export function decodeUtf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return undefined;
  }
}

export interface DetectedColumns {
  /** Index of each detected column in the header row. */
  readonly name: number | undefined;
  readonly address: readonly { readonly header: string; readonly index: number }[];
  readonly country: { readonly header: string; readonly index: number } | undefined;
}

export interface CsvTable {
  readonly header: readonly string[];
  /** Data rows; `rows[i]` is spreadsheet row `i + 2` (row 1 is the header). */
  readonly rows: readonly (readonly string[])[];
}

/** Parses the whole file into rows of strings (papaparse 5.7.1, delimiter auto-detected). */
export function readCsv(text: string): CsvTable {
  const parsed = Papa.parse<string[]>(text, { header: false, skipEmptyLines: "greedy" });
  const [header = [], ...rows] = parsed.data;
  return { header, rows };
}

export function detectColumns(header: readonly string[]): DetectedColumns {
  const norm = header.map((h) => h.trim().toLowerCase());
  const at = (name: string) => {
    const i = norm.indexOf(name);
    return i >= 0 ? i : undefined;
  };
  const address = ADDRESS_COLUMNS.flatMap((name) => {
    const index = at(name);
    return index === undefined ? [] : [{ header: header[index] ?? name, index }];
  });
  const countryIndex = at(COUNTRY_COLUMN);
  return {
    name: at(NAME_COLUMN),
    address,
    country:
      countryIndex === undefined
        ? undefined
        : { header: header[countryIndex] ?? COUNTRY_COLUMN, index: countryIndex },
  };
}

/** Spreadsheet row number of data row `i` (0-based). */
export const rowNumber = (i: number): number => i + 2;
