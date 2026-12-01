// The mapping screen's pure helpers (M2-05, docs/design/screens/upload-and-mapping.md "Column
// mapping"): role labels, the swap on choosing a taken input, and the checks made before sending.
// The server validates again (`apps/server/src/modules/ingest/mapping/confirm.ts`, P-MAP-2).
import type { MessageKey } from "../../i18n";
import type { MappingReason, TargetRole } from "../../lib/api";

export const ROLE_LABEL: Record<TargetRole, MessageKey> = {
  name: "mapping.role.name",
  addressLine1: "mapping.role.addressLine1",
  addressLine2: "mapping.role.addressLine2",
  addressLine3: "mapping.role.addressLine3",
  addressLine4: "mapping.role.addressLine4",
  street: "mapping.role.street",
  buildingNumber: "mapping.role.buildingNumber",
  postcode: "mapping.role.postcode",
  town: "mapping.role.town",
  region: "mapping.role.region",
  country: "mapping.role.country",
  iban: "mapping.role.iban",
  account: "mapping.role.account",
  ignore: "mapping.role.ignore",
};

export const REASON_LABEL: Record<MappingReason | "chosen", MessageKey> = {
  header: "mapping.reason.header",
  ibanChecksum: "mapping.reason.ibanChecksum",
  countryCodes: "mapping.reason.countryCodes",
  position: "mapping.reason.position",
  noMatch: "mapping.reason.noMatch",
  taken: "mapping.reason.taken",
  chosen: "mapping.reason.chosen",
};

export const CONFIDENCE_LABEL: Record<"high" | "medium" | "low", MessageKey> = {
  high: "upload.mapping.high",
  medium: "upload.mapping.medium",
  low: "upload.mapping.low",
};

const LINES: readonly TargetRole[] = [
  "addressLine1",
  "addressLine2",
  "addressLine3",
  "addressLine4",
];
const ADDRESS_PARTS: readonly TargetRole[] = [
  ...LINES,
  "street",
  "buildingNumber",
  "postcode",
  "town",
  "region",
];

/**
 * Gives column `column` the input `role`. When another column already holds it, that column takes
 * this column's previous input (a swap); returns the new roles and the other column, if any.
 */
export function assignRole(
  roles: readonly TargetRole[],
  column: number,
  role: TargetRole,
): { roles: TargetRole[]; swappedWith?: number } {
  const next = [...roles];
  const previous = next[column] ?? "ignore";
  const other = role === "ignore" ? -1 : next.findIndex((r, i) => r === role && i !== column);
  next[column] = role;
  if (other >= 0) {
    next[other] = previous;
    return { roles: next, swappedWith: other };
  }
  return { roles: next };
}

export type MapCheck = "ok" | "mapRequired" | "addressOrder";

/** What the screen checks before sending: an address part or the country, and lines without gaps. */
export function checkRoles(roles: readonly TargetRole[]): MapCheck {
  const used = new Set<TargetRole>(roles.filter((r) => r !== "ignore"));
  if (!ADDRESS_PARTS.some((r) => used.has(r)) && !used.has("country")) return "mapRequired";
  const n = LINES.filter((l) => used.has(l)).length;
  if (LINES.slice(0, n).some((l) => !used.has(l))) return "addressOrder";
  return "ok";
}
