/**
 * Pre-flight "after" builder (M2-21, `.kiro/specs/preflight/`, ADR 0009/0022). Pure.
 *
 * A payment-file party linked to a master-list record gets that record's approved or edited address
 * (core `isApplicable`, L2) placed into the file's message version through the element map
 * (`place`, ADR 0009: .03 PostalAddress6, .09 PostalAddress24, .12 PostalAddress27). The address is
 * applied whole or not at all: when placement leaves anything out (an over-length value, an element
 * the version lacks) or a hybrid address would lack TwnNm or Ctry, the party keeps the file's
 * original address and the findings say why. Nothing is ever truncated or invented (F2).
 */
import { isApplicable } from "../linking/match.js";
import {
  type AddressForm,
  type MessageVersion,
  type PlacedElement,
  type Placement,
  type PlacementFinding,
  type PlacementPack,
  place,
  type RuleAddress,
  STRUCTURED_ELEMENTS,
  type StructuredElement,
} from "../rules/element-map.js";
import { isBlank } from "../rules/text.js";

/** One field of the master record's latest (approved or edited) Proposal. */
export interface AppliedField {
  readonly element: string;
  readonly index: number;
  readonly value: string;
}

/** A PaymentFileLink as pre-flight reads it: the party, its master record and that record's state. */
export interface PreflightLink {
  /** The payment-file party (`PreflightParty.id`). */
  readonly partyId: string;
  /** The matched record, or the one a person picked; null when open or kept original. */
  readonly masterRecordId: string | null;
  /** The master record's status (`records.status`); null without a record. */
  readonly masterStatus: string | null;
  /** The master record's latest Proposal fields; null when it has none. */
  readonly fields: readonly AppliedField[] | null;
  /** The form the master list was structured in (its batch's form). */
  readonly form: AddressForm;
  /** The link status (M2-20): `matched`, `ambiguous` or `none`. */
  readonly status: "matched" | "ambiguous" | "none";
  /** A person's resolution of an ambiguous or unmatched link, or null. */
  readonly resolution: "master_record" | "keep_original" | null;
}

/** Why a linked party keeps its original address. */
export const NOT_APPLIED_REASONS = [
  "no_record",
  "not_approved",
  "no_proposal",
  "placement",
  "hybrid_town_country",
] as const;
export type NotAppliedReason = (typeof NOT_APPLIED_REASONS)[number];

export const HYBRID_TOWN_COUNTRY_CODE = "hybrid.town_country_missing";

export type AfterAddress =
  | {
      readonly applied: true;
      readonly masterRecordId: string;
      readonly address: RuleAddress;
      /** The render input for the byte-splice writer (M2-22): XSD order, then AdrLine. */
      readonly placed: readonly PlacedElement[];
      readonly form: AddressForm;
      /** Placement warnings only (a reject keeps the original). */
      readonly findings: readonly PlacementFinding[];
    }
  | {
      readonly applied: false;
      readonly reason: NotAppliedReason;
      readonly masterRecordId: string | null;
      readonly findings: readonly PlacementFinding[];
    };

const STRUCTURED: ReadonlySet<string> = new Set(STRUCTURED_ELEMENTS);

/** A Proposal's fields as a rule address: structured elements as fields, AdrLine by index. */
export function fieldsToAddress(
  fields: readonly AppliedField[],
  name?: string | null,
): RuleAddress {
  const out: Partial<Record<StructuredElement, string>> = {};
  const lines = fields
    .filter((f) => f.element === "AdrLine" && !isBlank(f.value))
    .slice()
    .sort((a, b) => a.index - b.index)
    .map((f) => f.value);
  for (const f of fields) {
    if (!STRUCTURED.has(f.element) || isBlank(f.value)) continue;
    const e = f.element as StructuredElement;
    // One value per element (the review API stores one); a second one would be a data error,
    // so the first in index order wins and nothing is concatenated or invented.
    if (out[e] === undefined) out[e] = f.value;
  }
  return { ...(name ? { name } : {}), fields: out, adrLine: lines };
}

/** The placed elements as the rule address the "after" side is checked with. */
export function placedToAddress(
  placed: readonly PlacedElement[],
  name?: string | null,
): RuleAddress {
  const fields: Partial<Record<StructuredElement, string>> = {};
  const adrLine: string[] = [];
  for (const p of placed) {
    if (p.element === "AdrLine") adrLine.push(p.value);
    else fields[p.element] = p.value;
  }
  return { ...(name ? { name } : {}), fields, adrLine };
}

const townCountryFinding = (version: MessageVersion): PlacementFinding =>
  Object.freeze({
    // Not a `place` code: the hybrid form's own rule (TwnNm + Ctry mandatory), checked here so an
    // address that cannot be hybrid is never applied.
    code: HYBRID_TOWN_COUNTRY_CODE as PlacementFinding["code"],
    severity: "reject",
    messageKey: "rules.placement.hybrid_town_country_missing",
    element: "TwnNm",
    params: Object.freeze({ version }),
  });

/**
 * The "after" address of one linked party. `name` is the party's own `Nm` from the file (the name is
 * never changed). Only an approved or edited master record is applied (L2).
 */
export function buildAfter(
  link: PreflightLink,
  version: MessageVersion,
  pack: PlacementPack,
  name?: string | null,
): AfterAddress {
  const masterRecordId = link.masterRecordId;
  if (masterRecordId === null) {
    return { applied: false, reason: "no_record", masterRecordId: null, findings: [] };
  }
  if (link.masterStatus === null || !isApplicable(link.masterStatus)) {
    return { applied: false, reason: "not_approved", masterRecordId, findings: [] };
  }
  if (link.fields === null || link.fields.every((f) => isBlank(f.value))) {
    return { applied: false, reason: "no_proposal", masterRecordId, findings: [] };
  }
  const placement: Placement = place(fieldsToAddress(link.fields, name), version, link.form, pack);
  const rejects = placement.findings.filter((f) => f.severity === "reject");
  if (rejects.length > 0) {
    return { applied: false, reason: "placement", masterRecordId, findings: placement.findings };
  }
  const address = placedToAddress(placement.elements, name);
  if (link.form === "hybrid" && (isBlank(address.fields.TwnNm) || isBlank(address.fields.Ctry))) {
    return {
      applied: false,
      reason: "hybrid_town_country",
      masterRecordId,
      findings: [...placement.findings, townCountryFinding(version)],
    };
  }
  return {
    applied: true,
    masterRecordId,
    address,
    placed: placement.elements,
    form: link.form,
    findings: placement.findings,
  };
}
