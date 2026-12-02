/**
 * The confidence table (M2-15, `.kiro/specs/confidence/`): a closed, versioned table giving a field
 * confidence per (provenance kind, origin, validators agree). `classify` reads it; nothing else
 * computes a confidence.
 *
 * The values are **ordinal scores**, not measured probabilities. They only order fields and records
 * ("which proposal is reviewed first") and gate auto-approval against a threshold. No screen, README
 * or video may present them as accuracy: accuracy is measured per country with n by M2-25 (synthetic
 * set) and M3-07 (hand-labelled set). Changing any value or the default threshold is a new table
 * version.
 *
 * Fixed by the architecture (§2 Provenance, ADR 0008, ADR 0014): only `span` and `transform` rows
 * whose validators agree are auto-approvable; `dataset`, `inferred`, `external` (and `human`, which
 * the review flow approves) never are, whatever their score.
 */
import { PROVENANCE_KINDS, type ProvenanceKind } from "../provenance.js";

/**
 * "1": M2-15. "2" (owner decisions 2026-12-02, #37 and #47): the scores are unchanged; what makes a
 * record auto-approvable is stricter (C6 incomplete input; C7 structured split signals, in
 * `classify.ts`), so a stored classification says which rules gave it.
 */
export const CONFIDENCE_TABLE_VERSION = "2";

/** The threshold a workspace gets unless `settings.autoApproveThreshold` says otherwise. */
export const DEFAULT_AUTO_APPROVE_THRESHOLD = 0.8;

/** Who produced the value: a deterministic stage, or a span the optional LLM labelled (M2-14). */
export const FIELD_ORIGINS = ["deterministic", "llm"] as const;
export type FieldOrigin = (typeof FIELD_ORIGINS)[number];

export interface ConfidenceRow {
  readonly kind: ProvenanceKind;
  readonly origin: FieldOrigin;
  readonly validatorsAgree: boolean;
  /** An ordinal score in [0, 1]; see the file comment. */
  readonly confidence: number;
  /** Whether a field in this row may ever be approved without a person. */
  readonly autoApprovable: boolean;
}

/** [kind] -> [deterministic agree, deterministic disagree, llm agree, llm disagree]. */
const SCORES: Readonly<Record<ProvenanceKind, readonly [number, number, number, number]>> = {
  span: [0.95, 0.6, 0.85, 0.3],
  transform: [0.9, 0.55, 0.8, 0.25],
  dataset: [0.7, 0.5, 0.4, 0.2],
  inferred: [0.5, 0.3, 0.3, 0.15],
  human: [0.9, 0.6, 0.6, 0.3],
  external: [0.45, 0.25, 0.3, 0.15],
};

const AUTO_KINDS: ReadonlySet<ProvenanceKind> = new Set(["span", "transform"]);

function rows(): ConfidenceRow[] {
  const out: ConfidenceRow[] = [];
  for (const kind of PROVENANCE_KINDS) {
    const s = SCORES[kind];
    for (const [i, origin] of FIELD_ORIGINS.entries()) {
      for (const validatorsAgree of [true, false]) {
        out.push(
          Object.freeze({
            kind,
            origin,
            validatorsAgree,
            confidence: s[i * 2 + (validatorsAgree ? 0 : 1)] as number,
            autoApprovable: AUTO_KINDS.has(kind) && validatorsAgree,
          }),
        );
      }
    }
  }
  return out;
}

export interface ConfidenceTable {
  readonly version: typeof CONFIDENCE_TABLE_VERSION;
  readonly defaultThreshold: number;
  /** Every (kind × origin × agree) combination exactly once: 6 × 2 × 2 = 24 rows. */
  readonly rows: readonly ConfidenceRow[];
}

export const CONFIDENCE_TABLE: ConfidenceTable = Object.freeze({
  version: CONFIDENCE_TABLE_VERSION,
  defaultThreshold: DEFAULT_AUTO_APPROVE_THRESHOLD,
  rows: Object.freeze(rows()),
});

const BY_KEY = new Map(
  CONFIDENCE_TABLE.rows.map((r) => [`${r.kind}|${r.origin}|${r.validatorsAgree}`, r] as const),
);

/** The table row for one field. Total: every combination has a row. */
export function confidenceRow(
  kind: ProvenanceKind,
  origin: FieldOrigin,
  validatorsAgree: boolean,
): ConfidenceRow {
  const row = BY_KEY.get(`${kind}|${origin}|${validatorsAgree}`);
  if (!row) throw new TypeError(`confidence table ${CONFIDENCE_TABLE_VERSION}: no row for ${kind}`);
  return row;
}

/** A threshold is a number in [0, 1]; anything else falls back to the table default. */
export function resolveThreshold(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : DEFAULT_AUTO_APPROVE_THRESHOLD;
}
