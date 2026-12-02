// A confirmed column map (M2-05, `.kiro/specs/column-mapping/`): validation (P-MAP-2), the shape
// stored in `batches.column_map`, and the extraction map the parse jobs read. Pure.
//
// Stored shape (jsonb, string values only):
//   { "@mapping": "pending" }                      uploaded for review, nothing confirmed yet
//   { "@mapping": "confirmed", "@sheet"?: "<sheet>", "<role>": "<column key>", ... }
// A batch uploaded without review keeps the M1-07 shape (`name`, `address1`.., `country` → header)
// written by the parse job, or null before it runs: its mapping is `auto`.
import type { CsvColumnMap } from "@4x35/formats";
import { ADDRESS_LINE_ROLES, isAddressLine, TARGET_ROLES, type TargetRole } from "./aliases.js";

export interface ColumnAssignment {
  /** 0-based source column. */
  readonly column: number;
  readonly role: TargetRole;
}

export const MAP_PROBLEMS = [
  "mapping.column_unknown",
  "mapping.column_twice",
  "mapping.role_twice",
  "mapping.address_order",
  "mapping.no_address",
] as const;
export type MapProblem = (typeof MAP_PROBLEMS)[number];

/** Roles that put text on the record's address lines, in the order they are joined. */
export const LINE_ORDER = [
  ...ADDRESS_LINE_ROLES,
  "street",
  "buildingNumber",
  "postcode",
  "town",
  "region",
] as const satisfies readonly TargetRole[];

export const MAPPING_KEY = "@mapping";
export const SHEET_KEY = "@sheet";
export type MappingState = "auto" | "pending" | "confirmed";

/**
 * P-MAP-2: a map is accepted only when every column is a real column named at most once, every
 * role other than `ignore` is held by at most one column, the address lines used are 1..k without a
 * gap, and at least one address part or the country is mapped.
 */
export function validateMap(
  assignments: readonly ColumnAssignment[],
  columnCount: number,
): { ok: true } | { ok: false; reason: MapProblem } {
  const columns = new Set<number>();
  const roles = new Set<TargetRole>();
  for (const a of assignments) {
    if (!Number.isInteger(a.column) || a.column < 0 || a.column >= columnCount)
      return { ok: false, reason: "mapping.column_unknown" };
    if (!(TARGET_ROLES as readonly string[]).includes(a.role))
      return { ok: false, reason: "mapping.column_unknown" };
    if (columns.has(a.column)) return { ok: false, reason: "mapping.column_twice" };
    columns.add(a.column);
    if (a.role === "ignore") continue;
    if (roles.has(a.role)) return { ok: false, reason: "mapping.role_twice" };
    roles.add(a.role);
  }
  const lines = ADDRESS_LINE_ROLES.filter((l) => roles.has(l)).length;
  if (ADDRESS_LINE_ROLES.slice(0, lines).some((l) => !roles.has(l)))
    return { ok: false, reason: "mapping.address_order" };
  if (!LINE_ORDER.some((r) => roles.has(r)) && !roles.has("country"))
    return { ok: false, reason: "mapping.no_address" };
  return { ok: true };
}

/** The stored `column_map` of a confirmed map: role → column key, plus the markers. */
export function storedMap(
  assignments: readonly ColumnAssignment[],
  keys: readonly string[],
  sheet?: string,
): Record<string, string> {
  const out: Record<string, string> = { [MAPPING_KEY]: "confirmed" };
  if (sheet !== undefined) out[SHEET_KEY] = sheet;
  for (const a of assignments) {
    const key = keys[a.column];
    if (a.role !== "ignore" && key !== undefined) out[a.role] = key;
  }
  return out;
}

export function mappingState(columnMap: Readonly<Record<string, string>> | null): MappingState {
  const m = columnMap?.[MAPPING_KEY];
  return m === "pending" ? "pending" : m === "confirmed" ? "confirmed" : "auto";
}

/** The stored map's assignments back against the table's column keys (unknown keys dropped). */
export function assignmentsOf(
  columnMap: Readonly<Record<string, string>>,
  keys: readonly string[],
): ColumnAssignment[] {
  const out: ColumnAssignment[] = [];
  for (const role of TARGET_ROLES) {
    const key = columnMap[role];
    if (key === undefined) continue;
    const column = keys.indexOf(key);
    if (column >= 0) out.push({ column, role });
  }
  return out.sort((a, b) => a.column - b.column);
}

/**
 * What `extractRecords` reads from a confirmed map, by column key: the name, the address-line
 * columns in `LINE_ORDER`, the country, and (M2-20) the IBAN and account columns, which go to
 * `location.account` for linking and never onto an address line.
 */
export function extractionMap(columnMap: Readonly<Record<string, string>>): CsvColumnMap {
  const name = columnMap.name;
  const country = columnMap.country;
  const iban = columnMap.iban;
  const account = columnMap.account;
  return {
    ...(name === undefined ? {} : { name }),
    ...(iban === undefined ? {} : { iban }),
    ...(account === undefined ? {} : { account }),
    address: LINE_ORDER.flatMap((r) => {
      const key = columnMap[r];
      return key === undefined ? [] : [key];
    }),
    ...(country === undefined ? {} : { country }),
  };
}

export { isAddressLine };
