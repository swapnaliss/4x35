/**
 * Zod input and output schemas of the four tools (M3-02). `tools/list` publishes the JSON Schemas the
 * SDK derives from them. Where the API or the domain already has a schema, it is reused, not
 * redefined: core's `ProvenanceSchema`, `ElementSchema`, `CountryCodeSchema`, `TARGET_FORMS`,
 * `MESSAGE_VERSIONS`, `SEVERITIES` and `PARTY_ROLES`, and the rule-pack `conditionSchema`. No API
 * endpoint structures a single address or pre-flights a local file (M3-01 handoff), so the tool
 * envelopes themselves are defined here.
 */
import {
  CountryCodeSchema,
  ElementSchema,
  MESSAGE_VERSIONS,
  PARTY_ROLES,
  ProvenanceSchema,
  SEVERITIES,
  TARGET_FORMS,
} from "@4x35/core";
import { conditionSchema } from "@4x35/rulepacks";
import { z } from "zod";

const PACK_ID_INPUT =
  /^_?[a-z0-9]+(-[a-z0-9]+)*(@(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?)?$/;

/** A pack as `<id>` (its offered version) or `<id>@<version>`. */
export const PackIdInput = z
  .string()
  .regex(PACK_ID_INPUT, "a pack id, or <id>@<version>")
  .describe(
    "A bundled rule pack: `<id>` (its offered version, as in list_packs) or `<id>@<version>`. See list_packs.",
  );

export const MessageVersionSchema = z.enum(MESSAGE_VERSIONS);
export const FormSchema = z.enum(TARGET_FORMS);
const SeveritySchema = z.enum(SEVERITIES);
const Params = z.record(z.string(), z.union([z.string(), z.number()]));

/** `checked against <pack>@<version>`: the only claim a result makes about a pack. */
const CheckedAgainst = z.string().regex(/^checked against \S+@\S+$/);
const PackRefOut = z.object({ id: z.string(), version: z.string() });

export const FindingOut = z.object({
  /** Which step raised it: the input (`countryHint`), structuring, placement into the version, or a pack rule. */
  stage: z.enum(["input", "structuring", "placement", "rules"]),
  /** The core finding code, the placement code, or the pack rule id. */
  code: z.string(),
  severity: SeveritySchema,
  element: z.string().nullable(),
  /** The web app's i18n key, when the finding has one. */
  messageKey: z.string().nullable(),
  params: Params,
  /** Our own text: the core message, or the pack rule's note. Never copied guide text. */
  message: z.string().nullable(),
});
export type FindingOut = z.infer<typeof FindingOut>;

// ---- list_packs

export const ListPacksInput = z.object({});

export const ListPacksOutput = z.object({
  packs: z.array(
    z.object({
      id: z.string(),
      version: z.string(),
      title: z.string(),
      /** `<id>@<version>` from this pack up to its root ancestor. */
      chain: z.array(z.string()),
      sources: z.array(
        z.object({ id: z.string(), title: z.string(), url: z.string(), retrieved: z.string() }),
      ),
      /** An ISO date, or `not_set` while the source states none. */
      effective_from: z.string(),
      messageVersions: z.array(
        z.object({
          version: MessageVersionSchema,
          forms: z.array(FormSchema),
          adrLineOverflow: z.boolean(),
        }),
      ),
      rules: z.number().int().nonnegative(),
    }),
  ),
});
export type ListPacksOutput = z.infer<typeof ListPacksOutput>;

// ---- structure_address

/** Longer lines are rejected, never cut: 280 is eight 35-character MT lines. */
export const LINE_MAX = 280;

export const StructureAddressInput = z.object({
  lines: z
    .array(z.string().max(LINE_MAX))
    .min(1)
    .max(4)
    .describe("The free-text address: 1 to 4 lines, exactly as written (4 x 35 in MT messages)."),
  countryHint: CountryCodeSchema.optional().describe(
    "ISO 3166-1 alpha-2 country the caller expects. It never becomes a value: it only marks an input line naming that country.",
  ),
  packId: PackIdInput,
  form: FormSchema.describe(
    "Target form: structured, or hybrid (TwnNm + Ctry, at most 2 AdrLine).",
  ),
  messageVersion: MessageVersionSchema.describe(
    "pain.001 version the address is placed into (ADR 0009 element map).",
  ),
});
export type StructureAddressInput = z.infer<typeof StructureAddressInput>;

export const StructureAddressOutput = z.object({
  checkedAgainst: CheckedAgainst,
  pack: PackRefOut,
  messageVersion: MessageVersionSchema,
  form: FormSchema,
  /** The party role the pack's rules were evaluated for. */
  party: z.enum(PARTY_ROLES),
  country: z.object({ outcome: z.string(), code: z.string().nullable() }),
  fields: z.array(
    z.object({
      element: ElementSchema,
      index: z.number().int().min(0).max(6),
      value: z.string().min(1),
      provenance: ProvenanceSchema,
      /** The confidence-table score (M2-15 `classify`): an ordinal score, not accuracy. */
      confidence: z.number().min(0).max(1).nullable(),
      /** The element this value came from when the version lacks it and it went to an AdrLine. */
      placedFrom: ElementSchema.nullable(),
    }),
  ),
  findings: z.array(FindingOut),
  rejected: z.array(z.object({ element: z.string().nullable(), reason: z.string() })),
  needsReview: z.boolean(),
});
export type StructureAddressOutput = z.infer<typeof StructureAddressOutput>;

// ---- preflight_pain001

export const PreflightInput = z.object({
  path: z
    .string()
    .min(1)
    .max(4096)
    .describe("Path to a local pain.001 XML file (read only, never written)."),
  packId: PackIdInput,
});
export type PreflightInput = z.infer<typeof PreflightInput>;

const PreflightStatusOut = z.enum(["red", "amber", "green"]);

const Counts = z.object({
  reject: z.number().int().nonnegative(),
  strip: z.number().int().nonnegative(),
  warn: z.number().int().nonnegative(),
});

export const PreflightOutput = z.object({
  checkedAgainst: CheckedAgainst,
  pack: PackRefOut,
  file: z.object({
    messageVersion: MessageVersionSchema,
    signed: z.boolean(),
    parties: z.number().int().nonnegative(),
  }),
  /** One entry per `CdtTrfTxInf`, as core `runPreflight` (M2-21) checks it. */
  transactions: z.array(
    z.object({
      /** 0-based `PmtInf` index. */
      pmtInfIndex: z.number().int().nonnegative(),
      /** 0-based `CdtTrfTxInf` index within its `PmtInf`. */
      txIndex: z.number().int().nonnegative(),
      /** `<pmtInfIndex>:<txIndex>`, unique in the file (the hosted run's `txId`). */
      txId: z.string(),
      endToEndId: z.string().nullable(),
      /** red = any reject; amber = strip or warn only; green = no finding. */
      status: PreflightStatusOut,
      /** The PmtInf's parties (debtor side), then the transaction's own, in file order. */
      parties: z.array(
        z.object({
          role: z.string(),
          xpath: z.string(),
          form: z.enum(["structured", "hybrid", "unstructured"]),
          /** Always true: only parties a pack rule can address are listed. */
          evaluated: z.boolean(),
          findings: z.array(FindingOut),
        }),
      ),
      counts: Counts,
    }),
  ),
  summary: Counts.extend({
    transactions: z.number().int().nonnegative(),
    withFindings: z.number().int().nonnegative(),
    /** Transactions per status. */
    status: z.object({
      red: z.number().int().nonnegative(),
      amber: z.number().int().nonnegative(),
      green: z.number().int().nonnegative(),
    }),
  }),
});
export type PreflightOutput = z.infer<typeof PreflightOutput>;

// ---- explain_rule

export const ExplainRuleInput = z.object({
  packId: PackIdInput,
  ruleId: z
    .string()
    .regex(/^[a-z0-9]+([.-][a-z0-9]+)*$/, "a rule id")
    .describe("A rule id from the pack, as findings report it in `code`."),
});
export type ExplainRuleInput = z.infer<typeof ExplainRuleInput>;

export const ExplainRuleOutput = z.object({
  pack: PackRefOut,
  rule: z.object({
    id: z.string(),
    check: z.string(),
    severity: SeveritySchema,
    parties: z.array(z.enum(PARTY_ROLES)),
    when: conditionSchema.nullable(),
    /** Our own one-line paraphrase of the source; never guide text. */
    note: z.string(),
    sourceRef: z.string(),
    /** The pack that defines the rule (itself or an `extends` ancestor). */
    origin: z.string(),
  }),
  source: z.object({
    id: z.string(),
    title: z.string(),
    url: z.string(),
    docVersion: z.string(),
    retrieved: z.string(),
    /** The part after `#` in `sourceRef`, or null. */
    locator: z.string().nullable(),
  }),
});
export type ExplainRuleOutput = z.infer<typeof ExplainRuleOutput>;
