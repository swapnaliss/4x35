/**
 * `evaluate`: run a resolved pack's rules over one party's address in one payment context, and
 * `checkedAgainst`: the label params for "checked against <pack>@<version>". Pure and
 * deterministic (P-RULE-1): rules run in the pack's resolved order, and every check walks elements
 * in fixed order, so object key order never changes the result.
 */
import type { CharsetId } from "./charsets.js";
import { EEA_COUNTRIES, ISO_3166_ALPHA2 } from "./country-codes.js";
import type {
  MessageVersion,
  PlacementPack,
  RuleAddress,
  StructuredElement,
} from "./element-map.js";
import { isMessageVersion, STRUCTURED_ELEMENTS } from "./element-map.js";
import { isBlank } from "./text.js";
import { type CheckId, VOCABULARY } from "./vocabulary/index.js";

export const SEVERITIES = ["reject", "strip", "warn"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** pain.001 parties that carry a `PstlAdr`. */
export const PARTY_ROLES = [
  "debtor",
  "creditor",
  "ultimate_debtor",
  "ultimate_creditor",
  "debtor_agent",
  "creditor_agent",
] as const;
export type PartyRole = (typeof PARTY_ROLES)[number];

/**
 * The form an address is in, for a rule's `when.form`. `unstructured` (address lines only) is not a
 * form a pack allows for output; rules use it to flag a fully unstructured address.
 */
export const RULE_FORMS = ["structured", "hybrid", "unstructured"] as const;
export type RuleForm = (typeof RULE_FORMS)[number];

/**
 * The form an address is in: no non-blank `AdrLine` is `structured`; lines plus any structured value
 * is `hybrid`; lines only is `unstructured`.
 */
export function formOf(address: RuleAddress): RuleForm {
  if (!address.adrLine.some((l) => !isBlank(l))) return "structured";
  return STRUCTURED_ELEMENTS.some((e) => !isBlank(address.fields[e])) ? "hybrid" : "unstructured";
}

/** A rule applies only when every condition it states holds. */
export interface RuleCondition {
  /** The address form: `context.form` when the caller states it, else `formOf(address)`. */
  readonly form?: readonly RuleForm[] | undefined;
  readonly serviceLevel?: readonly string[] | undefined;
  /** true: debtor country differs from creditor country; false: they are equal. */
  readonly crossBorder?: boolean | undefined;
  readonly party?: readonly PartyRole[] | undefined;
  readonly currency?: readonly string[] | undefined;
  /** The context's debtor country is listed; unknown: the rule does not apply. */
  readonly debtorCountry?: readonly string[] | undefined;
  /** The context's creditor country is listed; unknown: the rule does not apply. */
  readonly creditorCountry?: readonly string[] | undefined;
  /** The context's service level is not listed; unknown: the rule applies. */
  readonly notServiceLevel?: readonly string[] | undefined;
  /** The evaluated party (an agent) is identified by a BIC (`context.partyBic`). */
  readonly partyBic?: boolean | undefined;
  /** `context.creditorCountry` is (true) or is not (false) in the EEA (`EEA_COUNTRIES`). */
  readonly creditorEea?: boolean | undefined;
  /** `context.debtorAgentCountry` is (true) or is not (false) in the EEA. */
  readonly debtorAgentEea?: boolean | undefined;
}

export interface ResolvedRule {
  readonly id: string;
  readonly check: CheckId;
  readonly params: unknown;
  readonly parties: readonly PartyRole[];
  readonly when?: RuleCondition;
  readonly severity: Severity;
  readonly sourceRef: string;
  readonly note: string;
  /** The pack that defines the rule, `<id>@<version>` (itself or an `extends` ancestor). */
  readonly origin: string;
}

/** A pack after `extends` resolution: what the loader in `@4x35/rulepacks` produces. */
export interface EvaluablePack extends PlacementPack {
  readonly charset: CharsetId;
  readonly rules: readonly ResolvedRule[];
}

export interface EvaluationContext {
  /** The form the address is meant to be in (e.g. the placement target); else derived. */
  readonly form?: RuleForm | undefined;
  readonly serviceLevel?: string | undefined;
  readonly debtorCountry?: string;
  readonly creditorCountry?: string;
  readonly currency?: string | undefined;
  /** The evaluated party (an agent) is identified by a BIC; unknown when absent. */
  readonly partyBic?: boolean | undefined;
  /** Country of the debtor's bank (e.g. from its BIC or the debtor IBAN). */
  readonly debtorAgentCountry?: string | undefined;
}

export interface RuleFinding {
  readonly ruleId: string;
  readonly check: CheckId;
  readonly severity: Severity;
  readonly messageKey: string;
  readonly params: Readonly<Record<string, string | number>>;
  readonly element?: StructuredElement | "AdrLine";
}

function applies(
  rule: ResolvedRule,
  party: PartyRole,
  ctx: EvaluationContext,
  address: RuleAddress,
): boolean {
  if (!rule.parties.includes(party)) return false;
  const w = rule.when;
  if (w === undefined) return true;
  if (w.form !== undefined && !w.form.includes(ctx.form ?? formOf(address))) return false;
  if (w.party !== undefined && !w.party.includes(party)) return false;
  if (w.serviceLevel !== undefined) {
    if (ctx.serviceLevel === undefined || !w.serviceLevel.includes(ctx.serviceLevel)) return false;
  }
  if (w.currency !== undefined) {
    if (ctx.currency === undefined || !w.currency.includes(ctx.currency)) return false;
  }
  if (w.notServiceLevel !== undefined && ctx.serviceLevel !== undefined) {
    if (w.notServiceLevel.includes(ctx.serviceLevel)) return false;
  }
  if (w.debtorCountry !== undefined) {
    if (ctx.debtorCountry === undefined || !w.debtorCountry.includes(ctx.debtorCountry))
      return false;
  }
  if (w.creditorCountry !== undefined) {
    if (ctx.creditorCountry === undefined || !w.creditorCountry.includes(ctx.creditorCountry))
      return false;
  }
  if (w.crossBorder !== undefined) {
    // Unknown countries: the condition cannot be shown to hold, so the rule does not apply.
    if (ctx.debtorCountry === undefined || ctx.creditorCountry === undefined) return false;
    if ((ctx.debtorCountry !== ctx.creditorCountry) !== w.crossBorder) return false;
  }
  // The conditions below follow the same rule: an unknown context value means the condition cannot
  // be shown to hold, so the rule does not apply.
  if (w.partyBic !== undefined && ctx.partyBic !== w.partyBic) return false;
  if (w.creditorEea !== undefined && !inEea(ctx.creditorCountry, w.creditorEea)) return false;
  if (w.debtorAgentEea !== undefined && !inEea(ctx.debtorAgentCountry, w.debtorAgentEea))
    return false;
  return true;
}

/**
 * Whether a known country's EEA membership equals `want`. A country that is absent or not an ISO
 * 3166-1 alpha-2 code is unknown: false either way.
 */
function inEea(country: string | undefined, want: boolean): boolean {
  if (country === undefined || !ISO_3166_ALPHA2.has(country)) return false;
  return EEA_COUNTRIES.has(country) === want;
}

/**
 * Findings for one party's address. Throws `TypeError` when the pack does not declare `version`
 * (callers check `pack.messageVersions` first) or a rule's params fail its check's schema (the
 * loader rejects such packs, so this means a pack was built around the loader).
 */
export function evaluate(
  pack: EvaluablePack,
  version: MessageVersion,
  party: PartyRole,
  address: RuleAddress,
  context: EvaluationContext,
): RuleFinding[] {
  if (!isMessageVersion(version) || pack.messageVersions[version] === undefined) {
    throw new TypeError(`${pack.id}@${pack.version} does not declare ${String(version)}`);
  }
  const findings: RuleFinding[] = [];
  for (const rule of pack.rules) {
    if (!applies(rule, party, context, address)) continue;
    const check = VOCABULARY[rule.check];
    const parsed = check.params.safeParse(rule.params);
    if (!parsed.success) throw new TypeError(`rule ${rule.id}: params invalid for ${rule.check}`);
    for (const v of check.run({ address, version, packCharset: pack.charset }, parsed.data)) {
      const f: RuleFinding = {
        ruleId: rule.id,
        check: rule.check,
        severity: rule.severity,
        messageKey: check.messageKey,
        params: Object.freeze({ ...v.params }),
        ...(v.element === undefined ? {} : { element: v.element }),
      };
      findings.push(Object.freeze(f));
    }
  }
  return findings;
}

export const CHECKED_AGAINST_KEY = "rules.checked_against";

/** Label params for "checked against <pack>@<version>" (never "the bank will accept"). */
export function checkedAgainst(pack: { readonly id: string; readonly version: string }): {
  key: typeof CHECKED_AGAINST_KEY;
  params: { pack: string; version: string };
} {
  return { key: CHECKED_AGAINST_KEY, params: { pack: pack.id, version: pack.version } };
}
