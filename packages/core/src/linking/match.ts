// PaymentFileLink matching (M2-20, ADR 0022, `.kiro/specs/payment-file-link/`). Pure.
// A payment-file party is linked to a master-list record by account key plus normalised name:
// exactly one master record with both equal → `matched`; several → `ambiguous` (a person picks);
// none, or a party without an account key or a name → `none`. Only master records in
// `approved | edited` are applied (L2); a matched party whose record is not yet approved is linked
// but not applied. No fuzzy matching beyond `normaliseName`.
import type { RecordStatus } from "../state/record.js";
import { normaliseName } from "./normalise-name.js";

export const LINK_STATUSES = ["matched", "ambiguous", "none"] as const;
export type LinkStatus = (typeof LINK_STATUSES)[number];

/** Party roles that a master list can hold: the counterparties, never the banks (agents). */
export const LINKABLE_ROLES = [
  "debtor",
  "creditor",
  "ultimate_debtor",
  "ultimate_creditor",
] as const;
export type LinkableRole = (typeof LINKABLE_ROLES)[number];

/** The record states whose address is applied to the payment file (L2). */
export const APPLICABLE_STATES = ["approved", "edited"] as const satisfies readonly RecordStatus[];

/** L2: only an approved or edited master record is ever applied. */
export function isApplicable(status: string): boolean {
  return (APPLICABLE_STATES as readonly string[]).includes(status);
}

/**
 * The roles linked for a pack: the parties its rules name (ancestors included), limited to
 * `LINKABLE_ROLES`. A pack with no rules (core-minimal) links every linkable role.
 */
export function linkScope(packParties: readonly string[]): LinkableRole[] {
  if (packParties.length === 0) return [...LINKABLE_ROLES];
  return LINKABLE_ROLES.filter((r) => packParties.includes(r));
}

/** ISO 13616: two letters, two check digits, up to 30 alphanumerics; mod 97 of the rearranged digits is 1. */
export function isValidIban(value: string): boolean {
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(value)) return false;
  const moved = value.slice(4) + value.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const code = ch.charCodeAt(0);
    const digits = code >= 65 ? String(code - 55) : ch;
    for (const d of digits) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

export interface AccountInput {
  readonly iban?: string | null;
  readonly other?: string | null;
}

/**
 * The account key: a valid IBAN (spaces removed, upper case) from either field → `IBAN:<iban>`;
 * otherwise the other account id exactly as given → `ID:<value>`; nothing usable → null.
 * A master list often has one `account` column holding IBANs and domestic numbers alike, so an
 * IBAN is recognised by its checksum, not by the field it came in.
 */
export function accountKey(account: AccountInput | null | undefined): string | null {
  if (!account) return null;
  for (const raw of [account.iban, account.other]) {
    if (raw === null || raw === undefined) continue;
    const compact = raw.replace(/\s+/g, "").toUpperCase();
    if (isValidIban(compact)) return `IBAN:${compact}`;
  }
  const other = account.other;
  if (other !== null && other !== undefined && other.trim() !== "") return `ID:${other}`;
  const iban = account.iban;
  if (iban !== null && iban !== undefined && iban.trim() !== "") return `ID:${iban}`;
  return null;
}

export interface LinkParty {
  readonly id: string;
  readonly account: AccountInput | null;
  readonly name: string | null;
}

export interface LinkMaster {
  readonly id: string;
  readonly account: AccountInput | null;
  readonly name: string | null;
}

export interface PartyLink {
  readonly partyId: string;
  readonly status: LinkStatus;
  /** The one matching master record (`matched`), else null. */
  readonly masterRecordId: string | null;
  /** Every master record with the same key, sorted; ≥ 2 for `ambiguous`, else []. */
  readonly candidateIds: readonly string[];
  /** `<account key>\u0000<normalised name>`, or null when either part is missing. */
  readonly key: string | null;
}

/** The matching key of a party or master record, or null without an account key or a name. */
export function matchKey(p: { account: AccountInput | null; name: string | null }): string | null {
  const acct = accountKey(p.account);
  const name = normaliseName(p.name);
  return acct === null || name === null ? null : `${acct}\u0000${name}`;
}

/**
 * Links every party (L1): exactly one master record with the same key → matched; several →
 * ambiguous; none → none. Deterministic and independent of input order (L4).
 */
export function linkParties(
  parties: readonly LinkParty[],
  masters: readonly LinkMaster[],
): PartyLink[] {
  const index = new Map<string, string[]>();
  for (const m of masters) {
    const k = matchKey(m);
    if (k === null) continue;
    const list = index.get(k);
    if (list) list.push(m.id);
    else index.set(k, [m.id]);
  }
  return parties.map((p) => {
    const key = matchKey(p);
    const hits = key === null ? [] : [...new Set(index.get(key) ?? [])].sort();
    if (hits.length === 1) {
      return {
        partyId: p.id,
        status: "matched",
        masterRecordId: hits[0] ?? null,
        candidateIds: [],
        key,
      };
    }
    if (hits.length > 1) {
      return { partyId: p.id, status: "ambiguous", masterRecordId: null, candidateIds: hits, key };
    }
    return { partyId: p.id, status: "none", masterRecordId: null, candidateIds: [], key };
  });
}

/** Masks an account for display: `•••• ` plus its last four characters (spaces removed). */
export function maskAccount(account: AccountInput | null | undefined): string | null {
  const raw = account?.iban ?? account?.other ?? null;
  if (raw === null) return null;
  const compact = raw.replace(/\s+/g, "");
  if (compact === "") return null;
  return `•••• ${compact.slice(-4)}`;
}
