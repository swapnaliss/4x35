/**
 * The rule pack schema (ADR 0009). A pack is JSON data: where its rules come from, when they take
 * effect, which message versions and forms it allows, and rules that reference the fixed
 * vocabulary in `@4x35/core`. Rules carry no copied guide text: `note` is our own paraphrase.
 */
import {
  ADDRESS_FORMS,
  CHARSET_IDS,
  CHECK_IDS,
  MESSAGE_VERSIONS,
  PARTY_ROLES,
  RULE_FORMS,
  SEVERITIES,
} from "@4x35/core";
import { z } from "zod";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/;
/** Pack ids are kebab-case; a leading `_` marks a pack used only by tests. */
const PACK_ID = /^_?[a-z0-9]+(-[a-z0-9]+)*$/;
const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const isRealDate = (s: string) =>
  ISO_DATE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
/** Month precision, for a source that names a month and no day (a day is never invented). */
const ISO_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const packIdSchema = z.string().regex(PACK_ID);
export const semverSchema = z.string().regex(SEMVER);
export const isoDateSchema = z.string().refine(isRealDate, "an ISO date YYYY-MM-DD");

/** `<id>@<version>`, e.g. `cbpr-generic@1.0.0`. */
export const packRefSchema = z.string().refine((s) => {
  const at = s.lastIndexOf("@");
  return at > 0 && PACK_ID.test(s.slice(0, at)) && SEMVER.test(s.slice(at + 1));
}, "<id>@<semver>");

export const sourceSchema = z.strictObject({
  /** What a rule's `sourceRef` names (before any `#locator`). */
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  url: z.url(),
  title: z.string().min(1),
  docVersion: z.string().min(1),
  retrieved: isoDateSchema,
  /** A path into `docs/evidence/`, optionally `#<id>` (e.g. `docs/evidence/sources.json#nordea-…`). */
  evidence: z.string().regex(/^docs\/evidence\/[^\s#]+(#[^\s]+)?$/),
});

export const statedDateSchema = z.strictObject({
  /** `YYYY-MM-DD`, or `YYYY-MM` when the source gives no day. */
  date: z.union([isoDateSchema, z.string().regex(ISO_MONTH)]),
  scope: z.string().min(1),
  sourceRef: z.string().min(1),
  /** `predates_deferral`: stated before Swift's 27 Aug 2026 deferral, so possibly stale. */
  status: z.enum(["confirmed", "predates_deferral"]),
});

export const conditionSchema = z.strictObject({
  form: z.array(z.enum(RULE_FORMS)).min(1).optional(),
  serviceLevel: z.array(z.string().min(1)).min(1).optional(),
  crossBorder: z.boolean().optional(),
  party: z.array(z.enum(PARTY_ROLES)).min(1).optional(),
  currency: z
    .array(z.string().regex(/^[A-Z]{3}$/))
    .min(1)
    .optional(),
  debtorCountry: z
    .array(z.string().regex(/^[A-Z]{2}$/))
    .min(1)
    .optional(),
  partyBic: z.boolean().optional(),
  creditorCountry: z
    .array(z.string().regex(/^[A-Z]{2}$/))
    .min(1)
    .optional(),
  notServiceLevel: z.array(z.string().min(1)).min(1).optional(),
  creditorEea: z.boolean().optional(),
  debtorAgentEea: z.boolean().optional(),
});

export const ruleSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+([.-][a-z0-9]+)*$/),
  check: z.enum(CHECK_IDS),
  params: z.record(z.string(), z.unknown()).default({}),
  parties: z.array(z.enum(PARTY_ROLES)).min(1),
  when: conditionSchema.optional(),
  severity: z.enum(SEVERITIES),
  /** `<source id>` or `<source id>#<locator>`; must name a source of this pack or an ancestor. */
  sourceRef: z.string().min(1),
  /** Our own one-line paraphrase; never guide text. */
  note: z.string().min(1).max(200),
});

export const messageVersionPolicySchema = z.strictObject({
  forms: z.array(z.enum(ADDRESS_FORMS)).min(1),
  adrLineOverflow: z.boolean(),
});

export const packSchema = z.strictObject({
  id: packIdSchema,
  version: semverSchema,
  title: z.string().min(1),
  extends: packRefSchema.optional(),
  sources: z.array(sourceSchema).min(1),
  effective_from: z.union([isoDateSchema, z.literal("not_set")]),
  stated_dates: z.array(statedDateSchema).default([]),
  messageVersions: z.partialRecord(z.enum(MESSAGE_VERSIONS), messageVersionPolicySchema),
  charset: z.enum(CHARSET_IDS),
  rules: z.array(ruleSchema),
});

export type Pack = z.infer<typeof packSchema>;
export type PackRule = z.infer<typeof ruleSchema>;
export type PackSource = z.infer<typeof sourceSchema>;
