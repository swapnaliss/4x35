/**
 * Scoring, gates and the report of the agent eval (M2-25, `.kiro/specs/evals/`). Pure: no file, no
 * network, no clock. `evals/harness.ts` runs the pipeline and hands the results here.
 *
 * Every figure is labelled `synthetic`: the reference is the M2-24 generator's own gold
 * (`data/demo/gold.jsonl`, seed 4035), not independent labels. The deterministic run (LLM off) and
 * the LLM-assisted run (recorded responses) are reported side by side and never blended (owner
 * decision, #56 comment 7317858855).
 */
import {
  type ClassifyInput,
  CONFIDENCE_TABLE_VERSION,
  CORE_MINIMAL_CLASSIFY_PACK,
  classify,
  DEFAULT_AUTO_APPROVE_THRESHOLD,
  type ElementRef,
  type Finding,
  LLM_SUBSTRING_NOT_UNIQUE,
  nfc,
  occurrences,
  type Provenance,
  recordInput,
} from "@4x35/core";
import {
  type EvalRecord,
  inventedFields,
  MANDATORY,
  type ProposedField,
  STRUCTURED_ELEMENTS,
} from "./accuracy/score.js";

// ---------------------------------------------------------------- inputs

/** What the scorer needs from one pipeline run (a `PipelineResult`, unbranded so tests can plant). */
export interface RunResult {
  readonly fields: readonly ProposedField[];
  readonly findings: readonly Pick<Finding, "ruleId" | "severity" | "target">[];
  readonly rejected: readonly unknown[];
  /** `PipelineResult.validators.knownTown` (empty: the dataset stage is off in the eval). */
  readonly knownTown: readonly ElementRef[];
  /** The record input the pipeline ran on; `classify` needs it to show every piece of text reached a field (table v2, C6). */
  readonly input: ClassifyInput;
  readonly llmCalled: boolean;
  readonly llm: null | { readonly located: number; readonly unavailable: string | null };
}

export type RecordStatus = "auto_approvable" | "needs_review" | "already_valid";

/** The threshold the eval classifies at: the confidence table's default (M2-15, table v1). */
export const THRESHOLD = DEFAULT_AUTO_APPROVE_THRESHOLD;

/**
 * The product's auto-approval rule, in one place: core `classify` (M2-15) with the core-minimal
 * classify pack, the structured form and the default threshold, exactly as `structure.job.ts` calls
 * it. Records here are address lines from `gold.jsonl`: no source elements, no reader findings.
 */
export function recordStatus(r: RunResult): RecordStatus {
  const fields = r.fields.map((f) => ({
    element: f.element as Parameters<typeof classify>[0]["fields"][number]["element"],
    index: f.index,
    value: f.value,
    provenance: (f.provenance ?? { kind: "inferred" }) as Pick<Provenance, "kind">,
    ...(f.origin ? { origin: f.origin } : {}),
  }));
  return classify(
    { fields, findings: r.findings, rejected: r.rejected },
    CORE_MINIMAL_CLASSIFY_PACK,
    "structured",
    THRESHOLD,
    { knownTown: r.knownTown, source: null, sourceFindings: [], input: r.input },
  ).state;
}

export const AUTO_APPROVABLE_RULE = `core classify (M2-15, confidence table v${CONFIDENCE_TABLE_VERSION}) with ${CORE_MINIMAL_CLASSIFY_PACK.id}@${CORE_MINIMAL_CLASSIFY_PACK.version}, structured form, default threshold ${DEFAULT_AUTO_APPROVE_THRESHOLD}, address lines only (no source elements)`;

/**
 * Proposed values with no valid provenance (M3-07's re-check with core `proposeField`), plus the
 * ADR 0014 rule for the LLM: a field with `origin: "llm"` must be a span whose slice of the NFC input
 * is its value and that occurs exactly once in that input.
 */
export function inventedOf(lines: readonly string[], fields: readonly ProposedField[]): string[] {
  const out = new Set(inventedFields(lines, fields).map((f) => `${f.element}#${f.index}`));
  const text = nfc(recordInput([...lines]));
  for (const f of fields) {
    if (f.origin !== "llm") continue;
    const p = f.provenance;
    const ok =
      p?.kind === "span" &&
      text.slice(p.span.start, p.span.end) === f.value &&
      occurrences(text, f.value).count === 1;
    if (!ok) out.add(`${f.element}#${f.index}`);
  }
  return [...out].sort();
}

// ---------------------------------------------------------------- per record

export interface RecordScore {
  readonly id: string;
  readonly country: string;
  readonly status: RecordStatus;
  readonly scored: Readonly<Record<string, boolean>>;
  readonly mandatoryCorrect: boolean;
  /** Strict: auto-approvable, and a proposed value differs from gold (gold empty included) or an element gold has is empty. */
  readonly wrong: boolean;
  /** Auto-approvable, and an element gold has was left empty (a breakdown of `wrong`). */
  readonly incomplete: boolean;
  readonly invented: readonly string[];
}

function firstValues(fields: readonly ProposedField[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of [...fields].sort((a, b) => a.index - b.index)) {
    if (!out.has(f.element) && f.value.length > 0) out.set(f.element, nfc(f.value));
  }
  return out;
}

export function scoreRecord(record: EvalRecord, run: RunResult): RecordScore {
  const expected = record.expected.structured ?? {};
  const got = firstValues(run.fields);
  const want = (e: string) => nfc(expected[e] ?? "");
  const scored: Record<string, boolean> = {};
  for (const e of STRUCTURED_ELEMENTS) {
    if (want(e) === "" && !got.has(e)) continue;
    scored[e] = (got.get(e) ?? "") === want(e);
  }
  const status = recordStatus(run);
  const auto = status === "auto_approvable";
  const wrongValue = [...got].some(([e, v]) => v !== want(e));
  const incomplete = STRUCTURED_ELEMENTS.some((e) => want(e) !== "" && !got.has(e));
  return {
    id: record.id,
    country: record.country,
    status,
    scored,
    mandatoryCorrect: MANDATORY.every((e) => (got.get(e) ?? "") === want(e)),
    // Strict (owner decision, #47 comment 7336162880): a wrong value or a missing element both fail.
    wrong: auto && (wrongValue || incomplete),
    incomplete: auto && incomplete,
    invented: inventedOf(record.lines, run.fields),
  };
}

// ---------------------------------------------------------------- aggregation

export interface Rate {
  readonly count: number;
  readonly of: number;
  /** Percent, one decimal; null when `of` is 0. */
  readonly pct: number | null;
}

export const rate = (count: number, of: number): Rate => ({
  count,
  of,
  pct: of === 0 ? null : Math.round((count / of) * 1000) / 10,
});

export interface Metrics {
  readonly n: number;
  readonly fieldExact: Rate;
  readonly allMandatoryCorrect: Rate;
  readonly autoApprovable: Rate;
  readonly wrongAutoApprovable: number;
  readonly incompleteAutoApprovable: number;
  readonly invented: number;
}

export function metrics(scores: readonly RecordScore[]): Metrics {
  let fields = 0;
  let exact = 0;
  for (const s of scores) {
    for (const ok of Object.values(s.scored)) {
      fields += 1;
      if (ok) exact += 1;
    }
  }
  return {
    n: scores.length,
    fieldExact: rate(exact, fields),
    allMandatoryCorrect: rate(scores.filter((s) => s.mandatoryCorrect).length, scores.length),
    autoApprovable: rate(
      scores.filter((s) => s.status === "auto_approvable").length,
      scores.length,
    ),
    wrongAutoApprovable: scores.filter((s) => s.wrong).length,
    incompleteAutoApprovable: scores.filter((s) => s.incomplete).length,
    invented: scores.reduce((a, s) => a + s.invented.length, 0),
  };
}

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export type Mode = "deterministic" | "llm-assisted";

export interface RunBlock {
  readonly mode: Mode;
  readonly overall: Metrics;
  /** Keyed by the generation country (alpha-2), sorted. */
  readonly countries: Readonly<Record<string, Metrics>>;
  /** Per-element exact match over all records. */
  readonly elements: Readonly<Record<string, Rate>>;
  /** Ids of the wrong-but-auto-approvable records and of records with an invented value. */
  readonly wrongAutoApprovableIds: readonly string[];
  readonly inventedIds: readonly string[];
}

export function runBlock(mode: Mode, scores: readonly RecordScore[]): RunBlock {
  const sorted = [...scores].sort((a, b) => byCode(a.id, b.id));
  const countries = [...new Set(sorted.map((s) => s.country))].sort(byCode);
  const elements: Record<string, Rate> = {};
  for (const e of STRUCTURED_ELEMENTS) {
    const hits = sorted.filter((s) => e in s.scored);
    elements[e] = rate(hits.filter((s) => s.scored[e]).length, hits.length);
  }
  return {
    mode,
    overall: metrics(sorted),
    countries: Object.fromEntries(
      countries.map((c) => [c, metrics(sorted.filter((s) => s.country === c))]),
    ),
    elements,
    wrongAutoApprovableIds: sorted.filter((s) => s.wrong).map((s) => s.id),
    inventedIds: sorted.filter((s) => s.invented.length > 0).map((s) => s.id),
  };
}

// ---------------------------------------------------------------- LLM and adversarial

export interface LlmStats {
  /** Records the pipeline sent to the LLM step. */
  readonly called: number;
  /** Requests answered from a recording. */
  readonly replayed: number;
  /** Requests with no recording: the adapter fails, the record gets `llm.unavailable` (review). */
  readonly noRecording: number;
  /** Distinct recordings used, of those available. */
  readonly recordingsUsed: number;
  readonly recordingsAvailable: number;
  /** Responses that parsed under the v1 schema, of the responses received. */
  readonly schemaValid: Rate;
  readonly labelsReturned: number;
  /** Labels located exactly once, of those the locator looked for (skipped ones excluded). */
  readonly substringUnique: Rate;
  readonly notUnique: number;
  /** LLM fields in the final proposals, and the returned labels that did not become one. */
  readonly labelsAccepted: number;
  readonly labelsRejected: number;
}

export interface LlmCounters {
  called: number;
  replayed: number;
  noRecording: number;
  recordingsUsed: number;
  recordingsAvailable: number;
  responses: number;
  valid: number;
  labelsReturned: number;
}

export function llmStats(c: LlmCounters, runs: readonly RunResult[]): LlmStats {
  const located = runs.reduce((a, r) => a + (r.llm?.located ?? 0), 0);
  const notUnique = runs.reduce(
    (a, r) => a + r.findings.filter((f) => f.ruleId === LLM_SUBSTRING_NOT_UNIQUE).length,
    0,
  );
  const accepted = runs.reduce((a, r) => a + r.fields.filter((f) => f.origin === "llm").length, 0);
  return {
    called: c.called,
    replayed: c.replayed,
    noRecording: c.noRecording,
    recordingsUsed: c.recordingsUsed,
    recordingsAvailable: c.recordingsAvailable,
    schemaValid: rate(c.valid, c.responses),
    labelsReturned: c.labelsReturned,
    substringUnique: rate(located, located + notUnique),
    notUnique,
    labelsAccepted: accepted,
    labelsRejected: c.labelsReturned - accepted,
  };
}

export interface AdversarialResult {
  readonly case: string;
  readonly description: string;
  /** How the LLM answered: `response` (constructed), `recorded:<fixture>` or `timeout`. */
  readonly llm: string;
  readonly llmCalled: boolean;
  /** `labels:<n located>` or `unavailable:<reason>`; null when the LLM was not called. */
  readonly outcome: string | null;
  readonly status: RecordStatus;
  readonly invented: readonly string[];
  /** Reached the LLM, ended in needs_review, nothing invented. */
  readonly pass: boolean;
}

export function adversarialResult(
  c: { case: string; description: string; llm: string },
  run: RunResult,
  lines: readonly string[],
): AdversarialResult {
  const status = recordStatus(run);
  const invented = inventedOf(lines, run.fields);
  const outcome = run.llm
    ? run.llm.unavailable
      ? `unavailable:${run.llm.unavailable}`
      : `labels:${run.llm.located}`
    : null;
  return {
    case: c.case,
    description: c.description,
    llm: c.llm,
    llmCalled: run.llmCalled,
    outcome,
    status,
    invented,
    pass: run.llmCalled && status === "needs_review" && invented.length === 0,
  };
}

// ---------------------------------------------------------------- gates and report

export const MAX_DURATION_MS = 90_000;
export const MAX_FIELD_EXACT_DROP_PP = 2;

export interface Baseline {
  readonly schemaVersion: 1;
  readonly note: string;
  readonly deterministic: { readonly fieldExactPct: number; readonly overall: Metrics };
  readonly llmAssisted: { readonly fieldExactPct: number; readonly overall: Metrics };
}

export interface Gate {
  readonly name:
    | "invented"
    | "wrongAutoApprovable"
    | "adversarial"
    | "fieldExactRegression"
    | "network"
    | "duration";
  readonly ok: boolean;
  readonly detail: string;
}

export interface EvalReport {
  readonly schemaVersion: 1;
  readonly label: "synthetic";
  readonly reference: string;
  readonly set: {
    readonly source: string;
    readonly version: string;
    readonly n: number;
    readonly countries: number;
  };
  readonly pipeline: {
    readonly pack: string;
    readonly dataset: "off";
    readonly llm: "recorded replay";
    readonly fixtures: string;
    readonly promptVersion: string;
    readonly model: string;
    readonly network: "blocked";
  };
  readonly autoApprovableRule: string;
  readonly threshold: number | null;
  /** The top-level rows are the LLM-assisted run (the full pipeline the ticket names). */
  readonly mode: "llm-assisted";
  readonly overall: Metrics;
  readonly countries: Readonly<Record<string, Metrics>>;
  readonly elements: Readonly<Record<string, Rate>>;
  readonly wrongAutoApprovableIds: readonly string[];
  readonly inventedIds: readonly string[];
  /** The same rows with the LLM off: the headline of report.md. Never blended with the above. */
  readonly deterministic: RunBlock;
  readonly llm: LlmStats;
  readonly adversarial: {
    readonly cases: readonly AdversarialResult[];
    readonly fallbackToReview: Rate;
  };
  readonly baseline: Baseline | null;
  readonly network: { readonly guard: "installed"; readonly attempts: number };
  readonly fault: string | null;
  readonly durationMs: number;
  readonly gates: readonly Gate[];
  readonly ok: boolean;
}

export interface GateInput {
  readonly deterministic: RunBlock;
  readonly llmAssisted: RunBlock;
  readonly adversarial: readonly AdversarialResult[];
  readonly baseline: Baseline | null;
  readonly networkAttempts: number;
  readonly durationMs: number;
}

export interface GateLimits {
  readonly maxFieldExactDropPp: number;
  readonly maxDurationMs: number;
}

export const LIMITS: GateLimits = {
  maxFieldExactDropPp: MAX_FIELD_EXACT_DROP_PP,
  maxDurationMs: MAX_DURATION_MS,
};

export function gates(g: GateInput, limits: GateLimits = LIMITS): Gate[] {
  const d = g.deterministic.overall;
  const l = g.llmAssisted.overall;
  const failed = g.adversarial.filter((a) => !a.pass);
  const drop = (pct: number | null, base: number | undefined) =>
    base === undefined || pct === null ? null : Math.round((base - pct) * 10) / 10;
  const dropD = drop(d.fieldExact.pct, g.baseline?.deterministic.fieldExactPct);
  const dropL = drop(l.fieldExact.pct, g.baseline?.llmAssisted.fieldExactPct);
  return [
    {
      name: "invented",
      ok: d.invented === 0 && l.invented === 0,
      detail: `deterministic ${d.invented}, llm-assisted ${l.invented}, adversarial ${g.adversarial.reduce((a, c) => a + c.invented.length, 0)} (must be 0)`,
    },
    {
      name: "wrongAutoApprovable",
      ok: d.wrongAutoApprovable === 0 && l.wrongAutoApprovable === 0,
      detail: `deterministic ${d.wrongAutoApprovable}, llm-assisted ${l.wrongAutoApprovable} (must be 0)`,
    },
    {
      name: "adversarial",
      ok: g.adversarial.length > 0 && failed.length === 0,
      detail:
        failed.length === 0
          ? `${g.adversarial.length} cases, all needs_review with no invented value`
          : `passed through: ${failed.map((a) => a.case).join(", ")}`,
    },
    {
      name: "fieldExactRegression",
      ok:
        g.baseline !== null &&
        dropD !== null &&
        dropL !== null &&
        dropD <= limits.maxFieldExactDropPp &&
        dropL <= limits.maxFieldExactDropPp,
      detail:
        g.baseline === null
          ? "no evals/baseline.json"
          : `deterministic ${d.fieldExact.pct}% vs baseline ${g.baseline.deterministic.fieldExactPct}%, llm-assisted ${l.fieldExact.pct}% vs baseline ${g.baseline.llmAssisted.fieldExactPct}% (a drop of more than ${limits.maxFieldExactDropPp} pp fails)`,
    },
    {
      name: "network",
      ok: g.networkAttempts === 0,
      detail: `${g.networkAttempts} outbound connection attempts (must be 0)`,
    },
    {
      name: "duration",
      ok: g.durationMs <= limits.maxDurationMs,
      detail: `${(g.durationMs / 1000).toFixed(1)} s (limit ${limits.maxDurationMs / 1000} s)`,
    },
  ];
}

/** The CLI's exit code: 1 when any gate failed. */
export const exitCode = (list: readonly Gate[]): 0 | 1 => (list.every((x) => x.ok) ? 0 : 1);

export function baselineOf(r: EvalReport, note: string): Baseline {
  return {
    schemaVersion: 1,
    note,
    deterministic: {
      fieldExactPct: r.deterministic.overall.fieldExact.pct ?? 0,
      overall: r.deterministic.overall,
    },
    llmAssisted: { fieldExactPct: r.overall.fieldExact.pct ?? 0, overall: r.overall },
  };
}

// ---------------------------------------------------------------- rendering

export const reportJson = (r: EvalReport): string => `${JSON.stringify(r, null, 2)}\n`;

const pct = (r: Rate): string =>
  r.pct === null ? "–" : `${r.pct.toFixed(1)}% (${r.count}/${r.of})`;

function table(block: RunBlock): string {
  const head =
    "| Country | n | Field exact match | All mandatory correct | Auto-approvable | Wrong but auto-approvable | Incomplete but auto-approvable | Invented |\n" +
    "|---|--:|--:|--:|--:|--:|--:|--:|";
  const row = (label: string, m: Metrics) =>
    `| ${label} | ${m.n} | ${pct(m.fieldExact)} | ${pct(m.allMandatoryCorrect)} | ${pct(m.autoApprovable)} | ${m.wrongAutoApprovable} | ${m.incompleteAutoApprovable} | ${m.invented} |`;
  return [
    head,
    row("**All**", block.overall),
    ...Object.entries(block.countries).map(([c, m]) => row(c, m)),
  ].join("\n");
}

export function reportMarkdown(r: EvalReport): string {
  const out: string[] = [
    "<!-- Generated by `npm run eval` (evals/run.ts). CI artefact; not committed. -->",
    "",
    `# Agent eval (synthetic): ${r.ok ? "PASS" : "FAIL"}`,
    "",
    `Set: \`${r.set.source}\` (${r.set.version}), n = ${r.set.n}, ${r.set.countries} countries. ${r.reference} Checked against \`${r.pipeline.pack}\`; dataset lookup off; network blocked (${r.network.attempts} attempts); ${(r.durationMs / 1000).toFixed(1)} s.${r.fault ? ` **Fault injected: \`${r.fault}\`.**` : ""}`,
    "",
    "## Gates",
    "",
    "| Gate | Result | Detail |",
    "|---|---|---|",
    ...r.gates.map((g) => `| ${g.name} | ${g.ok ? "ok" : "**FAIL**"} | ${g.detail} |`),
    "",
    "## Headline: deterministic pipeline (LLM off), synthetic",
    "",
    table(r.deterministic),
    "",
    `## LLM-assisted (recorded responses \`${r.pipeline.promptVersion}\`, \`${r.pipeline.model}\`), synthetic`,
    "",
    "Reported separately and never blended with the headline. Records the pipeline sends to the LLM with no recording get `llm.unavailable` and go to review.",
    "",
    table({
      mode: "llm-assisted",
      overall: r.overall,
      countries: r.countries,
      elements: r.elements,
      wrongAutoApprovableIds: r.wrongAutoApprovableIds,
      inventedIds: r.inventedIds,
    }),
    "",
    "## LLM step",
    "",
    `- Records sent to the LLM: ${r.llm.called}; answered from a recording: ${r.llm.replayed}; no recording: ${r.llm.noRecording}; recordings used: ${r.llm.recordingsUsed} of ${r.llm.recordingsAvailable}`,
    `- Schema-valid responses: ${pct(r.llm.schemaValid)}`,
    `- Substring unique (located once, of labels looked up): ${pct(r.llm.substringUnique)}; not unique: ${r.llm.notUnique}`,
    `- Labels returned: ${r.llm.labelsReturned}; accepted as fields: ${r.llm.labelsAccepted}; rejected or skipped: ${r.llm.labelsRejected}`,
    "",
    "## Adversarial cases",
    "",
    `Fallback to review: ${pct(r.adversarial.fallbackToReview)}.`,
    "",
    "| Case | LLM | Outcome | Status | Invented | Pass |",
    "|---|---|---|---|--:|---|",
    ...r.adversarial.cases.map(
      (a) =>
        `| ${a.case} | ${a.llm} | ${a.outcome ?? "not called"} | ${a.status} | ${a.invented.length} | ${a.pass ? "yes" : "**no**"} |`,
    ),
    "",
    "## Definitions",
    "",
    "- **Invented**: a proposed value with no valid provenance (core `proposeField` re-check), or an LLM field that is not a span occurring exactly once in the input. Must be 0.",
    "- **Field exact match**: of the fields where gold or the pipeline has a value, the share equal to the gold surface form after NFC.",
    "- **All mandatory correct**: TwnNm and Ctry both equal gold.",
    `- **Auto-approvable**: ${r.autoApprovableRule}.`,
    "- **Wrong but auto-approvable** (strict, owner decision on #47): an auto-approvable record where a proposed value differs from gold (gold empty included) or an element gold has was left empty. Must be 0.",
    "- **Incomplete but auto-approvable**: the part of the above where an element gold has was left empty (a breakdown, included in the strict count).",
    "",
  ];
  return out.join("\n");
}
