// The columns a parse job reads (M2-05). A batch whose mapping was confirmed on the mapping screen
// is read with that map, by column key (header, or `#<n>` for a blank or repeated header, so the
// record's `location.columns` and `column_map` name the same keys). Any other batch keeps M1-07's
// header detection (`defaultColumnMap`: name, address1..4, country) and stores it in that shape.
import { type CsvColumnMap, defaultColumnMap, type RecordSource } from "@4x35/formats";
import { extractionMap, MAPPING_KEY, mappingState, SHEET_KEY } from "./confirm.js";
import { columnKeys } from "./detect.js";

export interface ResolvedColumns<T extends RecordSource> {
  /** The table to extract from: headers replaced by column keys for a confirmed map. */
  readonly source: T;
  readonly cols: CsvColumnMap;
  /** The `column_map` to store once parsed. */
  readonly stored: Record<string, string>;
  /** False when nothing would put text on a record's address lines. */
  readonly readable: boolean;
}

export function columnsFor<T extends RecordSource>(
  columnMap: Readonly<Record<string, string>> | null,
  table: T,
): ResolvedColumns<T> {
  if (columnMap !== null && mappingState(columnMap) === "confirmed") {
    const cols = extractionMap(columnMap);
    return {
      source: { ...table, headers: columnKeys(table.headers) },
      cols,
      stored: { ...columnMap },
      readable: cols.address.length > 0 || cols.country !== undefined,
    };
  }
  const cols = defaultColumnMap(table.headers);
  const stored: Record<string, string> = {};
  if (cols.name !== undefined) stored.name = cols.name;
  for (const [n, header] of cols.address.entries()) stored[`address${n + 1}`] = header;
  if (cols.country !== undefined) stored.country = cols.country;
  // M2-20: the account columns linking reads.
  if (cols.iban !== undefined) stored.iban = cols.iban;
  if (cols.account !== undefined) stored.account = cols.account;
  return { source: table, cols, stored, readable: cols.address.length > 0 };
}

/** The sheet a confirmed mapping chose, if any. */
export function sheetOf(columnMap: Readonly<Record<string, string>> | null): string | undefined {
  return columnMap?.[MAPPING_KEY] === "confirmed" ? columnMap[SHEET_KEY] : undefined;
}

/**
 * Whether a parse job may run on a batch in `status`: `uploaded` with no mapping awaited (it moves
 * the batch to `parsing` itself), or `parsing` with a confirmed map (the mapping PUT moved it).
 */
export function parseEntry(
  status: string | undefined,
  columnMap: Readonly<Record<string, string>> | null,
): "start" | "continue" | "skip" {
  const state = mappingState(columnMap);
  if (status === "uploaded" && state !== "pending") return "start";
  if (status === "parsing" && state === "confirmed") return "continue";
  return "skip";
}
