/**
 * The accuracy report's shape (M3-07, `.kiro/specs/accuracy-eval/` "Scoring and report"). The server
 * route (`apps/server/src/accuracy/route.ts`) mirrors it as a zod schema; `accuracy.json` is the
 * contract between them.
 *
 * Owner decision (#56 comment 7317858855): the headline is the deterministic pipeline's accuracy, per
 * country with n. LLM-assisted results live in their own block (`llmAssisted`), labelled "agreement
 * with a Claude-drafted reference", and are never blended with the deterministic figures. Every block
 * names the `labelledBy` subset it was computed over, so a later owner-labelled subset is one more
 * block of the same shape, not a new shape.
 */

/** The reference wording for the hand-labelled set (ADR 0020 amendment). One constant, used everywhere. */
export const HAND_LABELLED_REFERENCE = "Claude-drafted, owner sample-reviewed";
/** The label of every LLM-assisted figure on the hand-labelled set (owner decision, #56). */
export const LLM_ASSISTED_LABEL = "agreement with a Claude-drafted reference";
/** Countries with fewer records than this are marked "small sample". */
export const SMALL_SAMPLE_BELOW = 10;

export const TARGET_FORMS = ["structured", "hybrid"] as const;
export type TargetForm = (typeof TARGET_FORMS)[number];

/** A count out of a denominator, and its percentage to one decimal (null when `of` is 0). */
export interface Rate {
  readonly count: number;
  readonly of: number;
  readonly pct: number | null;
}

export interface Metrics {
  /** Records. */
  readonly n: number;
  readonly smallSample: boolean;
  /** Scored fields whose proposed value equals the reference value exactly (after NFC). */
  readonly fieldExact: Rate;
  /** Records whose TwnNm and Ctry both match the reference (core-minimal@0.1.0's mandatory elements). */
  readonly allMandatoryCorrect: Rate;
  /** Records the auto-approvable rule passes, out of n. */
  readonly autoApprovable: Rate;
  /** Auto-approvable records whose every scored field matches, out of the auto-approvable records. */
  readonly autoApprovablePrecision: Rate;
  /** Proposed values with no valid provenance (P-ACC-2). */
  readonly invented: number;
}

export const COUNTRY_NOTES = ["partial-postcode"] as const;
export type CountryNote = (typeof COUNTRY_NOTES)[number];

export interface CountryRow extends Metrics {
  readonly country: string;
  readonly notes: readonly CountryNote[];
}

export interface FormResult {
  readonly form: TargetForm;
  /** The elements scored for this form. */
  readonly elements: readonly string[];
  /** Elements of this form the report does not score, with the reason in the notes. */
  readonly notScored: readonly string[];
  readonly total: Metrics;
  /** One row per country in the set, sorted by country code. */
  readonly countries: readonly CountryRow[];
}

export interface Block {
  readonly mode: "deterministic" | "llm-assisted";
  readonly status: "measured" | "not-measured";
  /** The `labelledBy` values of the records this block covers (sorted). */
  readonly labelledBy: readonly string[];
  /** Empty when `status` is "not-measured". */
  readonly forms: readonly FormResult[];
}

export interface SetReport {
  readonly id: "hand-labelled" | "synthetic";
  readonly source: string;
  readonly version: string;
  readonly n: number;
  readonly countries: number;
  readonly reference: {
    readonly kind: "claude-draft-owner-sample-reviewed" | "generator";
    /** Records per `labelledBy` value (hand-labelled) or per generator (synthetic). */
    readonly labelledBy: Readonly<Record<string, number>>;
    /** Records the owner reviewed one by one, or null when there was no owner review. */
    readonly ownerReviewedSample: number | null;
  };
  /** Invented values over every block of the set; CI fails when it is above 0. */
  readonly invented: number;
  /** The headline. */
  readonly deterministic: Block;
  /** Secondary, never blended with `deterministic`. */
  readonly llmAssisted: Block;
}

export interface AccuracyReport {
  readonly schemaVersion: 1;
  /**
   * The last commit that changed an input of the report (pipeline, scorer, sets), suffixed `-dirty`
   * when inputs had uncommitted changes, and that commit's date (never the wall clock).
   */
  readonly commit: string;
  readonly commitDate: string;
  /** `<pack>@<version>` references the records were checked against. */
  readonly checkedAgainst: readonly string[];
  readonly transformTable: string;
  readonly pipeline: { readonly dataset: "off"; readonly llm: "off" };
  /** The rule the structuring job applies: core's `classify` and its confidence table version. */
  readonly autoApprovableRule: string;
  /** The auto-approve threshold the rule ran at (the confidence table default). */
  readonly threshold: number;
  readonly smallSampleBelow: number;
  /** Listed first: the headline set. */
  readonly handLabelled: SetReport;
  readonly synthetic: SetReport;
}
