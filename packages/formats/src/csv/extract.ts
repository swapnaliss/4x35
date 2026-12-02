// Records from a parsed table (M2-01). Until M2-05's mapping UI, the column map is M1-07's header
// detection: `name`, `address1`..`address4`, `country` (case-insensitive, trimmed). Original cells
// are copied exactly as read: never trimmed or rewritten (R5).
import { countryByAlpha2 } from "@4x35/core";
import type { ParsedTable } from "./types.js";

/**
 * The part of a table `extractRecords` reads: M2-01's `ParsedTable`, or an XLSX sheet's table
 * (M2-02), whose `index` is the sheet row number.
 */
export interface RecordSource {
  readonly headers: ParsedTable["headers"];
  readonly rows: readonly { readonly index: number; readonly cells: readonly string[] }[];
}

export const ADDRESS_COLUMNS = ["address1", "address2", "address3", "address4"] as const;
export const NAME_COLUMN = "name";
export const COUNTRY_COLUMN = "country";
/** M2-20: the account columns linking reads (a master list's IBAN, or another account id). */
export const IBAN_COLUMN = "iban";
export const ACCOUNT_COLUMN = "account";
/** Party role of a master-list record (the CSV names no role). */
export const LIST_PARTY_ROLE = "party";

/** Column map by header text (the shape stored in `batches.column_map` lists the same headers). */
export interface CsvColumnMap {
  readonly name?: string;
  /** Address line columns in order. */
  readonly address: readonly string[];
  readonly country?: string;
  /** M2-20: the IBAN column, copied to `location.account.iban` for linking. */
  readonly iban?: string;
  /** M2-20: another account id column, copied to `location.account.other`. */
  readonly account?: string;
}

export interface ExtractedRecord {
  readonly location: {
    readonly kind: "cell";
    /** The sheet name of an XLSX record (M2-02); null for a CSV. */
    readonly sheet: string | null;
    /** Record number in the file (header = 1); for XLSX the sheet row number. */
    readonly row: number;
    /** Headers of the non-empty address and country cells, in `originalLines` order. */
    readonly columns: readonly string[];
    /**
     * M2-20: the row's IBAN and account cells exactly as read, when the map names those columns
     * (linking only; never an address line). Absent when neither column is mapped.
     */
    readonly account?: { readonly iban: string | null; readonly other: string | null };
  };
  readonly partyRole: string;
  readonly name: string | null;
  readonly originalLines: readonly string[];
  /** ISO alpha-2 of a two-letter country cell the bundled list knows, else null. */
  readonly countryHint: string | null;
}

/** M1-07's header detection: the first header matching each name. */
export function defaultColumnMap(headers: readonly string[]): CsvColumnMap {
  const norm = headers.map((h) => h.trim().toLowerCase());
  const header = (name: string): string | undefined => {
    const i = norm.indexOf(name);
    return i >= 0 ? headers[i] : undefined;
  };
  const name = header(NAME_COLUMN);
  const country = header(COUNTRY_COLUMN);
  const iban = header(IBAN_COLUMN);
  const account = header(ACCOUNT_COLUMN);
  return {
    ...(name === undefined ? {} : { name }),
    ...(iban === undefined ? {} : { iban }),
    ...(account === undefined ? {} : { account }),
    address: ADDRESS_COLUMNS.flatMap((a) => {
      const h = header(a);
      return h === undefined ? [] : [h];
    }),
    ...(country === undefined ? {} : { country }),
  };
}

/** One record per data row that has any non-blank cell. */
export function extractRecords(
  table: RecordSource,
  columnMap: CsvColumnMap,
  sheet: string | null = null,
): ExtractedRecord[] {
  const at = (h: string) => table.headers.indexOf(h);
  const lineCols = [...columnMap.address, ...(columnMap.country ? [columnMap.country] : [])]
    .map((header) => ({ header, index: at(header) }))
    .filter((c) => c.index >= 0);
  const nameIndex = columnMap.name === undefined ? -1 : at(columnMap.name);
  const countryIndex = columnMap.country === undefined ? -1 : at(columnMap.country);
  const ibanIndex = columnMap.iban === undefined ? -1 : at(columnMap.iban);
  const accountIndex = columnMap.account === undefined ? -1 : at(columnMap.account);
  const cell = (row: { cells: readonly string[] }, i: number): string | null => {
    const v = i >= 0 ? row.cells[i] : undefined;
    return v === undefined || v.trim() === "" ? null : v;
  };
  return table.rows
    .filter((row) => row.cells.some((c) => c.trim() !== ""))
    .map((row) => {
      const used = lineCols.filter((c) => (row.cells[c.index] ?? "").trim() !== "");
      const countryCell = countryIndex >= 0 ? (row.cells[countryIndex] ?? "").trim() : "";
      const hint = /^[A-Za-z]{2}$/.test(countryCell) ? countryByAlpha2(countryCell) : undefined;
      return {
        location: {
          kind: "cell" as const,
          sheet,
          row: row.index,
          columns: used.map((c) => c.header),
          ...(ibanIndex >= 0 || accountIndex >= 0
            ? { account: { iban: cell(row, ibanIndex), other: cell(row, accountIndex) } }
            : {}),
        },
        partyRole: LIST_PARTY_ROLE,
        name: nameIndex >= 0 ? (row.cells[nameIndex] ?? null) : null,
        originalLines: used.map((c) => row.cells[c.index] ?? ""),
        countryHint: hint?.alpha2 ?? null,
      };
    });
}
