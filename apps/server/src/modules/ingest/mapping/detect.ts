// Column-role detection (M2-05, `.kiro/specs/column-mapping/`): pure, no I/O. From a table's headers
// and its first 50 data rows it suggests one target role per source column, each with a confidence
// band and a reason key the mapping screen shows. Signals, in order:
//   1. the closed header alias table (`aliases.ts`)                         high    `header`
//   2. value shapes: ≥ 80 % of the non-blank samples pass the IBAN check   high    `ibanChecksum`
//                    ≥ 80 % are ISO 3166 alpha-2 codes core knows          medium  `countryCodes`
//   3. blank-header text columns, when no header named an address line,
//      become address lines 1 to 4, left to right                          low     `position`
//   4. otherwise `ignore`                                                           `noMatch`
// A role an earlier column already holds is `ignore` with `taken`. P-MAP-1: the result depends only
// on the headers and the first 50 rows.
import { countryByAlpha2 } from "@4x35/core";
import {
  ADDRESS_LINE_ROLES,
  type AddressLineRole,
  isAddressLine,
  matchHeader,
  type TargetRole,
} from "./aliases.js";

/** Rows of the sample that detection reads. */
export const SAMPLE_ROWS = 50;
/** Share of non-blank samples a value shape needs. */
export const SHAPE_SHARE = 0.8;

export const REASONS = [
  "header",
  "ibanChecksum",
  "countryCodes",
  "position",
  "noMatch",
  "taken",
] as const;
export type Reason = (typeof REASONS)[number];
export type Confidence = "high" | "medium" | "low";

export interface Suggestion {
  /** 0-based source column. */
  readonly column: number;
  /** The column's key in a stored map: its header, or `#<n>` (1-based) for a blank or repeated one. */
  readonly key: string;
  readonly header: string;
  readonly role: TargetRole;
  readonly confidence: Confidence;
  /** The i18n reason, `mapping.reason.<reason>` in the web app. */
  readonly reason: Reason;
}

/**
 * Each column's key: the header text when it is non-blank, unique and not itself shaped like a
 * position key; otherwise `#<n>` with n the 1-based column number.
 */
export function columnKeys(headers: readonly string[]): string[] {
  const seen = new Map<string, number>();
  for (const h of headers) seen.set(h, (seen.get(h) ?? 0) + 1);
  return headers.map((h, i) =>
    h.trim() !== "" && seen.get(h) === 1 && !/^#\d+$/.test(h) ? h : `#${i + 1}`,
  );
}

/** ISO 13616 IBAN: country, check digits, BBAN; mod 97 of the rearranged digits is 1. */
export function isIban(value: string): boolean {
  const v = value.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(v)) return false;
  const moved = v.slice(4) + v.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const code = ch.charCodeAt(0);
    const digits = code >= 65 ? String(code - 55) : ch;
    for (const d of digits) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

const isCountryCode = (value: string): boolean => {
  const v = value.trim();
  return /^[A-Za-z]{2}$/.test(v) && countryByAlpha2(v) !== undefined;
};

function shareOf(values: readonly string[], test: (v: string) => boolean): number {
  const filled = values.filter((v) => v.trim() !== "");
  if (filled.length === 0) return 0;
  return filled.filter(test).length / filled.length;
}

/** Suggests a role for every source column. Deterministic; reads at most `SAMPLE_ROWS` rows. */
export function detectColumns(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): Suggestion[] {
  const sample = rows.slice(0, SAMPLE_ROWS);
  const keys = columnKeys(headers);
  const valuesOf = (i: number) => sample.map((r) => r[i] ?? "");

  // First pass: each column's own signal, before roles are made unique.
  type Raw = { role: TargetRole | "nextLine"; confidence: Confidence; reason: Reason };
  const raw: (Raw | undefined)[] = headers.map((header, i) => {
    const values = valuesOf(i);
    const ibanShare = shareOf(values, isIban);
    const m = matchHeader(header);
    if (
      ibanShare >= SHAPE_SHARE &&
      (m === undefined || (m.kind === "role" && m.role === "account"))
    )
      return { role: "iban", confidence: "high", reason: "ibanChecksum" };
    if (m?.kind === "role") return { role: m.role, confidence: "high", reason: "header" };
    if (m?.kind === "line") {
      return {
        role: ADDRESS_LINE_ROLES[m.line - 1] as AddressLineRole,
        confidence: "high",
        reason: "header",
      };
    }
    if (m?.kind === "nextLine") return { role: "nextLine", confidence: "high", reason: "header" };
    if (shareOf(values, isCountryCode) >= SHAPE_SHARE)
      return { role: "country", confidence: "medium", reason: "countryCodes" };
    return undefined;
  });

  // Blank headers become address lines by position only when no header named an address line.
  const headerLines = raw.some((r) => r !== undefined && (r.role === "nextLine" || isLine(r.role)));
  if (!headerLines) {
    headers.forEach((header, i) => {
      if (raw[i] === undefined && header.trim() === "" && valuesOf(i).some((v) => v.trim() !== ""))
        raw[i] = { role: "nextLine", confidence: "low", reason: "position" };
    });
  }

  // Second pass, left to right: a role is held by its first column; address lines without a number
  // take the next free line.
  const taken = new Set<TargetRole>();
  for (const r of raw) if (r !== undefined && isLine(r.role)) taken.add(r.role as TargetRole);
  const held = new Set<TargetRole>();
  const out = headers.map((header, i): Suggestion => {
    const base = { column: i, key: keys[i] ?? `#${i + 1}`, header };
    const r = raw[i];
    if (r === undefined) return { ...base, role: "ignore", confidence: "low", reason: "noMatch" };
    let role: TargetRole | undefined;
    if (r.role === "nextLine") {
      role = ADDRESS_LINE_ROLES.find((l) => !held.has(l) && !taken.has(l));
      if (role !== undefined) taken.add(role);
    } else {
      role = held.has(r.role) ? undefined : r.role;
    }
    if (role === undefined) return { ...base, role: "ignore", confidence: "low", reason: "taken" };
    held.add(role);
    return { ...base, role, confidence: r.confidence, reason: r.reason };
  });
  // Address lines are numbered from 1 without gaps (P-MAP-2's order): "address2" alone is line 1.
  const lines = out
    .filter((s) => isAddressLine(s.role))
    .sort((a, b) => a.role.localeCompare(b.role) || a.column - b.column);
  lines.forEach((s, n) => {
    out[s.column] = { ...s, role: ADDRESS_LINE_ROLES[n] as AddressLineRole };
  });
  return out;
}

function isLine(role: TargetRole | "nextLine"): boolean {
  return role !== "nextLine" && isAddressLine(role);
}
