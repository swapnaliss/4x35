// Pure helpers of the review queue (M2-18, docs/design/screens/review-queue.md): URL filters to API
// queries, status badges, confidence bands, element labels, finding and reason copy, and the row
// rules (open, decided, needs individual approval). No I/O.
import { i18n, type MessageKey } from "../../i18n";
import {
  type ProposalField,
  type ProposalFinding,
  type QueueItem,
  type QueueQuery,
  RECORD_STATUSES,
  type RecordStatus,
} from "../../lib/api";
import type { Status } from "../StatusBadge";

/** The search params the screen reads (M2-16 links: `status`, `country`, `ruleId`, `sort`). */
export interface ReviewSearch {
  status?: string;
  country?: string;
  ruleId?: string;
  sort?: string;
}

export function readSearch(s: Record<string, unknown>): ReviewSearch {
  const out: ReviewSearch = {};
  for (const k of ["status", "country", "ruleId", "sort"] as const) {
    const v = s[k];
    if (typeof v === "string" && v.length > 0 && v.length <= 100) out[k] = v;
  }
  return out;
}

/** Health report buckets the queue filters in the browser (the API filters one record status). */
const CLIENT_STATUS: Record<string, readonly RecordStatus[]> = {
  reviewed: ["approved", "edited", "unknown"],
  pending: ["pending", "proposed"],
};

export type FilterParam = "status" | "country" | "ruleId";

export interface QueueFilter {
  /** Sent to the records API. */
  query: Omit<QueueQuery, "cursor" | "limit">;
  /** Applied to each loaded row (browser-side buckets and `country=none`). */
  keep: (row: QueueItem) => boolean;
  /** A browser filter is active: every page is read before "no match" is shown. */
  browser: boolean;
  /** Every URL filter, applied or not, in URL order, for the chips. */
  chips: { param: FilterParam; value: string; applied: boolean }[];
}

export function toFilter(s: ReviewSearch): QueueFilter {
  const query: QueueFilter["query"] = {};
  const tests: ((r: QueueItem) => boolean)[] = [];
  const chips: QueueFilter["chips"] = [];
  if (s.status) {
    if (s.status !== "pending" && (RECORD_STATUSES as readonly string[]).includes(s.status)) {
      query.status = s.status as RecordStatus;
      chips.push({ param: "status", value: s.status, applied: true });
    } else if (CLIENT_STATUS[s.status]) {
      const states = CLIENT_STATUS[s.status] ?? [];
      tests.push((r) => states.includes(r.status));
      chips.push({ param: "status", value: s.status, applied: true });
    } else {
      chips.push({ param: "status", value: s.status, applied: false });
    }
  }
  if (s.country) {
    if (/^[A-Z]{2}$/.test(s.country)) {
      query.country = s.country;
      chips.push({ param: "country", value: s.country, applied: true });
    } else if (s.country === "none") {
      tests.push((r) => r.country === null);
      chips.push({ param: "country", value: s.country, applied: true });
    } else {
      chips.push({ param: "country", value: s.country, applied: false });
    }
  }
  if (s.ruleId) {
    query.ruleId = s.ruleId;
    chips.push({ param: "ruleId", value: s.ruleId, applied: true });
  }
  return {
    query,
    keep: (r) => tests.every((f) => f(r)),
    browser: tests.length > 0,
    chips,
  };
}

export const OPEN: readonly RecordStatus[] = ["auto_approvable", "needs_review"];
export const DECIDED: readonly RecordStatus[] = ["approved", "edited", "unknown"];
export const isOpen = (s: RecordStatus) => OPEN.includes(s);

/** Record status → StatusBadge vocabulary and queue label (review-queue.md "Status in the queue"). */
export function badgeOf(s: RecordStatus): { status: Status; key: MessageKey } {
  switch (s) {
    case "auto_approvable":
      return { status: "review", key: "reviewQueue.status.autoApprovable" };
    case "needs_review":
      return { status: "review", key: "reviewQueue.status.needsReview" };
    case "already_valid":
      return { status: "pass", key: "reviewQueue.status.alreadyValid" };
    case "approved":
      return { status: "approved", key: "reviewQueue.status.approved" };
    case "edited":
      return { status: "approved", key: "reviewQueue.status.edited" };
    case "unknown":
      return { status: "empty", key: "reviewQueue.status.unknown" };
    default:
      return { status: "running", key: "reviewQueue.status.pending" };
  }
}

/** Filter chip labels of the `status` values (`reviewQueue.filters.statusValue.*`). */
export const STATUS_VALUE: Readonly<Record<string, MessageKey>> = {
  before_pass: "reviewQueue.filters.statusValue.beforePass",
  before_fail: "reviewQueue.filters.statusValue.beforeFail",
  after_pass: "reviewQueue.filters.statusValue.afterPass",
  after_fail: "reviewQueue.filters.statusValue.afterFail",
  pending: "reviewQueue.filters.statusValue.pending",
  proposed: "reviewQueue.filters.statusValue.proposed",
  auto_approvable: "reviewQueue.filters.statusValue.autoApprovable",
  needs_review: "reviewQueue.filters.statusValue.needsReview",
  already_valid: "reviewQueue.filters.statusValue.alreadyValid",
  reviewed: "reviewQueue.filters.statusValue.reviewed",
  approved: "reviewQueue.filters.statusValue.approved",
  edited: "reviewQueue.filters.statusValue.edited",
  unknown: "reviewQueue.filters.statusValue.unknown",
};

/**
 * Confidence is an ordinal score, shown only as a band word. High starts at the confidence table's
 * default auto-approve threshold (0.8), Medium at 0.5; null is "Not scored". The cut points only
 * group the score for scanning; they are not accuracy.
 */
export const BAND_CUTS = { high: 0.8, medium: 0.5 } as const;
export type Band = "high" | "medium" | "low" | "none";
export function bandOf(c: number | null): Band {
  if (c === null) return "none";
  if (c >= BAND_CUTS.high) return "high";
  if (c >= BAND_CUTS.medium) return "medium";
  return "low";
}
export const BAND_KEY: Readonly<Record<Band, MessageKey>> = {
  high: "reviewQueue.grid.confidenceHigh",
  medium: "reviewQueue.grid.confidenceMedium",
  low: "reviewQueue.grid.confidenceLow",
  none: "reviewQueue.grid.confidenceNone",
};

/** Provenance kinds a person approves one by one (CLAUDE.md: never auto-approvable). */
export const INDIVIDUAL: ReadonlySet<string> = new Set(["dataset", "inferred", "external"]);

export function individualFields(fields: readonly ProposalField[]): ProposalField[] {
  return fields.filter((f) => INDIVIDUAL.has(f.provenance.kind));
}

/**
 * ISO element order and maximum lengths, mirroring core `ELEMENT_MAX_LENGTH`
 * (packages/core/src/elements.ts; the web app does not depend on core).
 */
export const ELEMENT_MAX: Readonly<Record<string, number>> = {
  StrtNm: 70,
  BldgNb: 16,
  BldgNm: 35,
  Flr: 70,
  PstBx: 16,
  Room: 70,
  PstCd: 16,
  TwnNm: 35,
  TwnLctnNm: 35,
  DstrctNm: 35,
  CtrySubDvsn: 35,
  Ctry: 2,
  AdrLine: 70,
};
const ISO_ORDER = Object.keys(ELEMENT_MAX);

/** The plain label of an ISO element (`reviewQueue.element.<lowerCamel>`); unknown → the code. */
export function elementLabel(element: string, index: number): string {
  const key = `reviewQueue.element.${element.charAt(0).toLowerCase()}${element.slice(1)}`;
  return i18n.exists(key) ? i18n.t(key, { n: index + 1 }) : element;
}

export function isoSorted<T extends { element: string; index: number }>(xs: readonly T[]): T[] {
  const rank = (e: string) => {
    const i = ISO_ORDER.indexOf(e);
    return i < 0 ? ISO_ORDER.length : i;
  };
  return [...xs].sort((a, b) => rank(a.element) - rank(b.element) || a.index - b.index);
}

/**
 * A classify reason code's copy key, generically: `classify.reason.<snake>` →
 * `reviewQueue.reason.<lowerCamel>`. A code without a key returns null (the fallback line shows the
 * raw code), so a new code needs only a copy key.
 */
export function reasonKey(code: string): string | null {
  const prefix = "classify.reason.";
  if (!code.startsWith(prefix) || code.length === prefix.length) return null;
  const camel = code
    .slice(prefix.length)
    .replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
  const key = `reviewQueue.reason.${camel}`;
  return i18n.exists(key) ? key : null;
}

const SEVERITY_ORDER = { reject: 0, strip: 1, warn: 2 } as const;

/** Most severe first (reject, strip, warn); ties by rule id. */
export function sortFindings(fs: readonly ProposalFinding[]): ProposalFinding[] {
  return [...fs].sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.ruleId.localeCompare(b.ruleId),
  );
}

/**
 * A finding's text: a pack finding's message key with its params; a core finding's `message` is a
 * sentence the server wrote, shown as data.
 */
export function findingText(f: ProposalFinding): string {
  const key = f.messageKey ?? (/^rules\.[a-z_.]+$/.test(f.message) ? f.message : undefined);
  if (key && i18n.exists(key)) return i18n.t(key, f.params ?? {});
  return f.message;
}

/** Mandatory elements left empty: the pack's `required-elements` findings name them. */
export function emptyMandatory(findings: readonly ProposalFinding[]): string[] {
  const out = new Set<string>();
  for (const f of findings) {
    const el = f.params?.element;
    if (f.check === "required-elements" && typeof el === "string") out.add(el);
  }
  return isoSorted([...out].map((element) => ({ element, index: 0 }))).map((x) => x.element);
}

/** The language a country's non-Latin script implies, with the script that shows it (M3-10, R7). */
const SCRIPT_LANG: Record<string, { lang: string; script: RegExp }> = {
  JP: { lang: "ja", script: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u },
  KR: { lang: "ko", script: /[\p{Script=Hangul}\p{Script=Han}]/u },
  CN: { lang: "zh", script: /\p{Script=Han}/u },
  TW: { lang: "zh", script: /\p{Script=Han}/u },
  SA: { lang: "ar", script: /\p{Script=Arabic}/u },
  AE: { lang: "ar", script: /\p{Script=Arabic}/u },
  EG: { lang: "ar", script: /\p{Script=Arabic}/u },
  QA: { lang: "ar", script: /\p{Script=Arabic}/u },
  IN: { lang: "hi", script: /\p{Script=Devanagari}/u },
  RU: { lang: "ru", script: /\p{Script=Cyrillic}/u },
  UA: { lang: "uk", script: /\p{Script=Cyrillic}/u },
  BG: { lang: "bg", script: /\p{Script=Cyrillic}/u },
};

/**
 * `lang` for name, original-line and value text when the country implies a script. With `text`,
 * only when that script is present (a romanised Japanese address is not `ja`); without it, the
 * CJK countries keep their language (their records are written in it far more often than not).
 */
export function langOf(country: string | null, text?: string): string | undefined {
  const entry = country ? SCRIPT_LANG[country] : undefined;
  if (!entry) return undefined;
  if (text === undefined) return ["ja", "ko", "zh"].includes(entry.lang) ? entry.lang : undefined;
  return entry.script.test(text) ? entry.lang : undefined;
}

/** The next row still needing review below `from`, wrapping to the first above; -1 when none. */
export function nextOpen(rows: readonly QueueItem[], from: number): number {
  for (let i = from + 1; i < rows.length; i++) if (isOpen(rows[i]?.status ?? "approved")) return i;
  for (let i = 0; i < from; i++) if (isOpen(rows[i]?.status ?? "approved")) return i;
  return -1;
}
