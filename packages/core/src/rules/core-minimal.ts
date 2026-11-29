/**
 * `core-minimal@0.1.0` (M1-07): two structural checks, no bank rules. ISO 20022 needs `TwnNm` and
 * `Ctry` in a hybrid address, and a structured address names both too, so both checks run for
 * either form. M2-06 moves this pack under the rule-pack schema; until then it lives in core as
 * plain data plus one pure function.
 */
import type { Element } from "../elements.js";
import type { TARGET_FORMS } from "../entities/index.js";
import type { PackRef } from "../proposal.js";

export type TargetForm = (typeof TARGET_FORMS)[number];

export const CORE_MINIMAL: PackRef & { readonly description: string } = Object.freeze({
  id: "core-minimal",
  version: "0.1.0",
  description: "structural checks only; no bank rules",
});

/** `<id>@<version>`: the reference every screen and report prints ("checked against …"). */
export const CORE_MINIMAL_REF = `${CORE_MINIMAL.id}@${CORE_MINIMAL.version}`;

export interface RuleCheck {
  readonly id: string;
  /** The element the check is about. */
  readonly element: Element;
  /** One plain sentence in our own words. */
  readonly description: string;
}

export const CORE_MINIMAL_CHECKS: readonly RuleCheck[] = Object.freeze([
  Object.freeze({
    id: "ctry.missing",
    element: "Ctry",
    description: "The address has no country (Ctry).",
  }),
  Object.freeze({
    id: "twnnm.missing",
    element: "TwnNm",
    description: "The address has no town name (TwnNm).",
  }),
] satisfies RuleCheck[]);

export type CoreMinimalCheckId = "ctry.missing" | "twnnm.missing";

export interface CheckFinding {
  readonly ruleId: CoreMinimalCheckId;
  readonly element: Element;
}

/**
 * The findings of `core-minimal@0.1.0` for one record's proposed fields (element names with a
 * non-empty value), in check order. A record passes when the list is empty.
 */
export function checkCoreMinimal(
  fields: readonly { readonly element: string; readonly value: string }[],
  _form: TargetForm,
): CheckFinding[] {
  const present = new Set(fields.filter((f) => f.value.length > 0).map((f) => f.element));
  const out: CheckFinding[] = [];
  if (!present.has("Ctry")) out.push({ ruleId: "ctry.missing", element: "Ctry" });
  if (!present.has("TwnNm")) out.push({ ruleId: "twnnm.missing", element: "TwnNm" });
  return out;
}
