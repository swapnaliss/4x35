// The health report's arithmetic (M2-16, property H1 in .kiro/specs/health-report/design.md): pure
// over one row per record. Every group of the totals sums to the record count, and each total equals
// the sum of that field over the per-country rows, for any batch. No I/O.
import type { HealthFinding } from "../packs/batch-pack.js";

export const REVIEW_BUCKETS = [
  "auto_approvable",
  "needs_review",
  "already_valid",
  "reviewed",
  "pending",
] as const;
export type ReviewBucket = (typeof REVIEW_BUCKETS)[number];

/** A record's review bucket from `records.status`. */
export function reviewBucketOf(status: string): ReviewBucket {
  switch (status) {
    case "auto_approvable":
    case "needs_review":
    case "already_valid":
      return status;
    case "approved":
    case "edited":
    case "unknown":
      return "reviewed";
    default:
      return "pending";
  }
}

export interface HealthRow {
  /** The Proposal's Ctry, or null (no proposal yet, or no country). */
  readonly country: string | null;
  readonly before: "pass" | "fail";
  readonly after: "pass" | "fail" | "pending";
  readonly review: ReviewBucket;
  readonly beforeFindings: readonly HealthFinding[];
  /** Empty while the record has no Proposal. */
  readonly afterFindings: readonly HealthFinding[];
}

export interface Counts {
  records: number;
  before: { pass: number; fail: number };
  after: { pass: number; fail: number; pending: number };
  review: Record<ReviewBucket, number>;
}

export interface CountryRow extends Counts {
  readonly country: string | null;
}

export interface RuleRow {
  readonly ruleId: string;
  readonly check: string | null;
  readonly severity: HealthFinding["severity"];
  readonly messageKey: string;
  /** Records with the rule's finding on the original lines. */
  before: number;
  /** Records with the rule's finding on their Proposal. */
  after: number;
}

export interface HealthSummary {
  readonly totals: Counts;
  /** Sorted by before-fail desc, then after-fail desc, then code; null (no country) last. */
  readonly byCountry: CountryRow[];
  /** At most `TOP_RULES`, sorted by before desc, after desc, rule id. */
  readonly topRules: RuleRow[];
}

/** Rules of severity reject or strip only ("top failing rules"); the screen shows 10 and expands. */
export const TOP_RULES = 50;

const zero = (): Counts => ({
  records: 0,
  before: { pass: 0, fail: 0 },
  after: { pass: 0, fail: 0, pending: 0 },
  review: { auto_approvable: 0, needs_review: 0, already_valid: 0, reviewed: 0, pending: 0 },
});

function add(c: Counts, r: HealthRow): void {
  c.records += 1;
  c.before[r.before] += 1;
  c.after[r.after] += 1;
  c.review[r.review] += 1;
}

export function summariseHealth(rows: readonly HealthRow[]): HealthSummary {
  const totals = zero();
  const countries = new Map<string | null, Counts>();
  const rules = new Map<string, RuleRow>();
  const tally = (findings: readonly HealthFinding[], side: "before" | "after") => {
    const seen = new Set<string>();
    for (const f of findings) {
      if (f.severity === "warn" || seen.has(f.ruleId)) continue;
      seen.add(f.ruleId);
      let row = rules.get(f.ruleId);
      if (!row) {
        row = {
          ruleId: f.ruleId,
          check: f.check,
          severity: f.severity,
          messageKey: f.messageKey,
          before: 0,
          after: 0,
        };
        rules.set(f.ruleId, row);
      }
      row[side] += 1;
    }
  };
  for (const r of rows) {
    add(totals, r);
    let c = countries.get(r.country);
    if (!c) {
      c = zero();
      countries.set(r.country, c);
    }
    add(c, r);
    tally(r.beforeFindings, "before");
    tally(r.afterFindings, "after");
  }
  const byCountry = [...countries.entries()]
    .map(([country, c]) => ({ country, ...c }))
    .sort(
      (a, b) =>
        Number(a.country === null) - Number(b.country === null) ||
        b.before.fail - a.before.fail ||
        b.after.fail - a.after.fail ||
        (a.country ?? "").localeCompare(b.country ?? ""),
    );
  const topRules = [...rules.values()]
    .sort((a, b) => b.before - a.before || b.after - a.after || a.ruleId.localeCompare(b.ruleId))
    .slice(0, TOP_RULES);
  return { totals, byCountry, topRules };
}
