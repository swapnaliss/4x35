/**
 * The accuracy eval (M3-07, `.kiro/specs/accuracy-eval/` "Scoring and report"). `npm run eval:accuracy`
 * runs core's structuring pipeline on its deterministic path (LLM off, so CI spends nothing; dataset
 * stage off, since it needs Postgres and the gold credits no dataset value) over the hand-labelled
 * set v1 and the M2-24 synthetic set, per target form, and writes `evals/reports/accuracy.json` and
 * `evals/reports/accuracy.md`.
 *
 * P-ACC-1: the same sets, code and pack versions give identical report bytes. Records are sorted by
 * id, countries by code, keys are written in a fixed order, rates are rounded to one decimal, and the
 * date is the HEAD commit's date, never the wall clock.
 * P-ACC-2: `invented` counts proposed values with no valid provenance, re-checked independently with
 * core's `proposeField` against the record input. The CLI exits 1 when it is above 0 in either set.
 *
 * The M2-25 harness (`evals/run.ts`) does not exist yet; `scoreSets` is pure and exported for it.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONFIDENCE_TABLE_VERSION,
  CORE_MINIMAL,
  CORE_MINIMAL_CLASSIFY_PACK,
  CORE_MINIMAL_REF,
  classify,
  DEFAULT_AUTO_APPROVE_THRESHOLD,
  type Element,
  type Finding,
  nfc,
  type Provenance,
  proposeField,
  recordInput,
  runPipeline,
} from "../../packages/core/src/index.js";
import { TRANSFORM_TABLE_VERSION } from "../../packages/core/src/transforms/table.js";
import { type RenderOp, surfaceForm } from "../../packages/synth/src/render.js";
import {
  type AccuracyReport,
  type Block,
  type CountryNote,
  type CountryRow,
  type FormResult,
  HAND_LABELLED_REFERENCE,
  LLM_ASSISTED_LABEL,
  type Metrics,
  type Rate,
  type SetReport,
  SMALL_SAMPLE_BELOW,
  type TargetForm,
} from "./report.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const HAND_LABELLED_PATH = "evals/hand-labelled/v1/gold.jsonl";
export const SYNTHETIC_PATH = "data/demo/gold.jsonl";
export const REPORT_DIR = "evals/reports";

/** Structured elements a label may carry (the pain.001.001.09 PostalAddress24 set, no AdrLine). */
export const STRUCTURED_ELEMENTS = [
  "StrtNm",
  "BldgNb",
  "BldgNm",
  "Flr",
  "PstBx",
  "Room",
  "PstCd",
  "TwnNm",
  "TwnLctnNm",
  "DstrctNm",
  "CtrySubDvsn",
  "Ctry",
] as const satisfies readonly Element[];
/** The structured part of a hybrid address in the hand-labelled gold (M3-06 handoff). */
export const HYBRID_ELEMENTS = ["PstCd", "TwnNm", "CtrySubDvsn", "Ctry"] as const;
/** core-minimal@0.1.0's mandatory elements. */
export const MANDATORY = ["TwnNm", "Ctry"] as const;

/** Hand-labelled countries whose postcodes in v1 are partial (BL-01 7307012748). */
const PARTIAL_POSTCODE = new Set(["CA", "GB", "NL"]);

/** One record to score, whatever set it came from. */
export interface EvalRecord {
  readonly id: string;
  readonly country: string;
  readonly name: string;
  readonly lines: readonly string[];
  readonly labelledBy: string;
  /** The reference value of each element, per target form; a missing element must stay empty. */
  readonly expected: Partial<Record<TargetForm, Readonly<Record<string, string>>>>;
}

/** A proposed field as the scorer sees it: not branded, so a test can feed any value (P-ACC-2). */
export interface ProposedField {
  readonly element: string;
  readonly index: number;
  readonly value: string;
  readonly provenance: Provenance | undefined;
  readonly origin?: "llm";
}

export interface ProposalView {
  readonly fields: readonly ProposedField[];
  readonly findings: readonly Pick<Finding, "ruleId" | "severity" | "target">[];
  readonly rejected: readonly unknown[];
}

/**
 * The rule the structuring job applies: core's `classify` on the Proposal for the form, against
 * core-minimal at the default threshold, with the record input as evidence (dataset off, so no
 * known-town confirmation).
 */
export const AUTO_APPROVABLE_RULE = `classify, confidence table v${CONFIDENCE_TABLE_VERSION}`;

export type Pipeline = (record: EvalRecord) => Promise<ProposalView>;

/** Core's pipeline on the deterministic path: core-minimal, no charset, no dataset, no LLM port. */
export const deterministicPipeline: Pipeline = async (record) => {
  const { proposal } = await runPipeline(
    { id: record.id, originalLines: [...record.lines], partyName: record.name },
    { pack: CORE_MINIMAL, charset: null },
  );
  return { fields: proposal.fields, findings: proposal.findings, rejected: proposal.rejected };
};

// ---------------------------------------------------------------- loading

const readJsonl = (path: string): unknown[] =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as unknown);

interface HandGold {
  id: string;
  country: string;
  name: string;
  lines: string[];
  labelledBy: string;
  structured: Record<string, string>;
  hybrid: { fields: Record<string, string>; adrLine: string[] };
}

export function loadHandLabelled(path = join(ROOT, HAND_LABELLED_PATH)): EvalRecord[] {
  return (readJsonl(path) as HandGold[]).map((g) => ({
    id: g.id,
    country: g.country,
    name: g.name,
    lines: g.lines,
    labelledBy: g.labelledBy,
    expected: { structured: g.structured, hybrid: g.hybrid.fields },
  }));
}

interface SynthGold {
  id: string;
  country: string;
  name: string;
  lines: string[];
  elements: Record<string, string>;
  renderOps: RenderOp[];
}

/**
 * The M2-24 gold: a value's expected form is its surface form in the lines (after `abbrev` and
 * `upper`); Ctry is the ISO code.
 */
export function loadSynthetic(path = join(ROOT, SYNTHETIC_PATH)): EvalRecord[] {
  return (readJsonl(path) as SynthGold[]).map((g) => {
    const structured: Record<string, string> = {};
    for (const [e, v] of Object.entries(g.elements)) {
      structured[e] =
        e === "Ctry" ? v : surfaceForm(e as Parameters<typeof surfaceForm>[0], v, g.renderOps);
    }
    return {
      id: g.id,
      country: g.country,
      name: g.name,
      lines: g.lines,
      labelledBy: "generator",
      expected: { structured },
    };
  });
}

// ---------------------------------------------------------------- scoring

const rate = (count: number, of: number): Rate => ({
  count,
  of,
  pct: of === 0 ? null : Math.round((count / of) * 1000) / 10,
});

/** Fields with no valid provenance: what `proposeField` rejects against the record input (P-ACC-2). */
export function inventedFields(
  lines: readonly string[],
  fields: readonly ProposedField[],
): ProposedField[] {
  const input = recordInput([...lines]);
  const present = new Set(fields.map((f) => `${f.element}#${f.index}`));
  return fields.filter((f) => {
    if (f.provenance === undefined || f.provenance === null) return true;
    const r = proposeField(
      input,
      { element: f.element as Element, index: f.index },
      f.value,
      f.provenance,
    );
    if (!r.ok) return true;
    const p = r.field.provenance;
    if (p.kind === "inferred" && "field" in p.from) {
      return !present.has(`${p.from.field.element}#${p.from.field.index}`);
    }
    return false;
  });
}

/** The first occurrence's value of each element, NFC. */
function valuesOf(fields: readonly ProposedField[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of [...fields].sort((a, b) => a.index - b.index)) {
    if (!out.has(f.element) && f.value.length > 0) out.set(f.element, nfc(f.value));
  }
  return out;
}

interface RecordScore {
  country: string;
  fieldsScored: number;
  fieldsExact: number;
  mandatoryCorrect: boolean;
  autoApprovable: boolean;
  fullyCorrect: boolean;
  invented: number;
}

function scoreRecord(
  record: EvalRecord,
  proposal: ProposalView,
  form: TargetForm,
  elements: readonly string[],
  invented: number,
): RecordScore {
  const expected = record.expected[form] ?? {};
  const got = valuesOf(proposal.fields);
  let scored = 0;
  let exact = 0;
  const match = (e: string) => (got.get(e) ?? "") === nfc(expected[e] ?? "");
  for (const e of elements) {
    if ((expected[e] ?? "") === "" && !got.has(e)) continue;
    scored += 1;
    if (match(e)) exact += 1;
  }
  // A field with no provenance is invented (P-ACC-2 fails the run); it is never auto-approvable.
  const fields = proposal.fields.flatMap((f) =>
    f.provenance ? [{ ...f, element: f.element as Element, provenance: f.provenance }] : [],
  );
  const autoApprovable =
    fields.length === proposal.fields.length &&
    classify(
      { fields, findings: proposal.findings, rejected: proposal.rejected },
      CORE_MINIMAL_CLASSIFY_PACK,
      form,
      DEFAULT_AUTO_APPROVE_THRESHOLD,
      { input: { originalLines: record.lines, partyName: record.name } },
    ).state === "auto_approvable";
  return {
    country: record.country,
    fieldsScored: scored,
    fieldsExact: exact,
    mandatoryCorrect: MANDATORY.every(match),
    autoApprovable,
    fullyCorrect: scored === exact,
    invented,
  };
}

function metrics(scores: readonly RecordScore[]): Metrics {
  const auto = scores.filter((s) => s.autoApprovable);
  const n = scores.length;
  return {
    n,
    smallSample: n < SMALL_SAMPLE_BELOW,
    fieldExact: rate(
      scores.reduce((a, s) => a + s.fieldsExact, 0),
      scores.reduce((a, s) => a + s.fieldsScored, 0),
    ),
    allMandatoryCorrect: rate(scores.filter((s) => s.mandatoryCorrect).length, n),
    autoApprovable: rate(auto.length, n),
    autoApprovablePrecision: rate(auto.filter((s) => s.fullyCorrect).length, auto.length),
    invented: scores.reduce((a, s) => a + s.invented, 0),
  };
}

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function formResult(
  form: TargetForm,
  scores: readonly RecordScore[],
  notes: (country: string) => CountryNote[],
): FormResult {
  const countries = [...new Set(scores.map((s) => s.country))].sort(byCode);
  return {
    form,
    elements: form === "structured" ? [...STRUCTURED_ELEMENTS] : [...HYBRID_ELEMENTS],
    notScored: form === "hybrid" ? ["AdrLine"] : [],
    total: metrics(scores),
    countries: countries.map(
      (country): CountryRow => ({
        country,
        notes: notes(country),
        ...metrics(scores.filter((s) => s.country === country)),
      }),
    ),
  };
}

const notMeasured = (labelledBy: readonly string[]): Block => ({
  mode: "llm-assisted",
  status: "not-measured",
  labelledBy,
  forms: [],
});

async function scoreSet(
  id: SetReport["id"],
  records: readonly EvalRecord[],
  forms: readonly TargetForm[],
  pipeline: Pipeline,
): Promise<SetReport> {
  const sorted = [...records].sort((a, b) => byCode(a.id, b.id));
  const proposals = await Promise.all(sorted.map((r) => pipeline(r)));
  const invented = sorted.map((r, i) => inventedFields(r.lines, proposals[i]?.fields ?? []).length);
  const notes = (country: string): CountryNote[] =>
    id === "hand-labelled" && PARTIAL_POSTCODE.has(country) ? ["partial-postcode"] : [];
  const labelledBy: Record<string, number> = {};
  for (const r of sorted) labelledBy[r.labelledBy] = (labelledBy[r.labelledBy] ?? 0) + 1;
  const subsets = Object.keys(labelledBy).sort(byCode);
  const results = forms.map((form) =>
    formResult(
      form,
      sorted.map((r, i) =>
        scoreRecord(
          r,
          proposals[i] as ProposalView,
          form,
          form === "structured" ? STRUCTURED_ELEMENTS : HYBRID_ELEMENTS,
          invented[i] ?? 0,
        ),
      ),
      notes,
    ),
  );
  return {
    id,
    source: id === "hand-labelled" ? HAND_LABELLED_PATH : SYNTHETIC_PATH,
    version: id === "hand-labelled" ? "v1" : "seed-4035",
    n: sorted.length,
    countries: new Set(sorted.map((r) => r.country)).size,
    reference: {
      kind: id === "hand-labelled" ? "claude-draft-owner-sample-reviewed" : "generator",
      labelledBy: Object.fromEntries(subsets.map((k) => [k, labelledBy[k] as number])),
      // The owner reviewed a seeded 20-record sample, one per country (#55 comment 7317487349).
      ownerReviewedSample: id === "hand-labelled" ? 20 : null,
    },
    invented: invented.reduce((a, b) => a + b, 0),
    deterministic: {
      mode: "deterministic",
      status: "measured",
      labelledBy: subsets,
      forms: results,
    },
    llmAssisted: notMeasured(subsets),
  };
}

export interface CommitStamp {
  readonly commit: string;
  readonly commitDate: string;
}

/** Pure scoring of both sets: the same inputs always give the same report (P-ACC-1). */
export async function scoreSets(input: {
  handLabelled: readonly EvalRecord[];
  synthetic: readonly EvalRecord[];
  at: CommitStamp;
  pipeline?: Pipeline;
}): Promise<AccuracyReport> {
  const pipeline = input.pipeline ?? deterministicPipeline;
  return {
    schemaVersion: 1,
    commit: input.at.commit,
    commitDate: input.at.commitDate,
    checkedAgainst: [CORE_MINIMAL_REF],
    transformTable: TRANSFORM_TABLE_VERSION,
    pipeline: { dataset: "off", llm: "off" },
    autoApprovableRule: AUTO_APPROVABLE_RULE,
    threshold: DEFAULT_AUTO_APPROVE_THRESHOLD,
    smallSampleBelow: SMALL_SAMPLE_BELOW,
    handLabelled: await scoreSet(
      "hand-labelled",
      input.handLabelled,
      ["structured", "hybrid"],
      pipeline,
    ),
    synthetic: await scoreSet("synthetic", input.synthetic, ["structured"], pipeline),
  };
}

// ---------------------------------------------------------------- rendering

export const reportJson = (r: AccuracyReport): string => `${JSON.stringify(r, null, 2)}\n`;

const pct = (r: Rate): string =>
  r.pct === null ? "–" : `${r.pct.toFixed(1)}% (${r.count}/${r.of})`;

const NOTE_TEXT: Record<CountryNote, string> = {
  "partial-postcode": "postcodes in this set are partial",
};

function table(result: FormResult, caption: string): string {
  const head =
    "| Country | n | Field exact match | All mandatory correct | Auto-approvable | Precision | Invented | Note |\n" +
    "|---|--:|--:|--:|--:|--:|--:|---|";
  const row = (label: string, m: Metrics, notes: readonly CountryNote[]) => {
    const note = [
      ...(m.smallSample ? ["small sample"] : []),
      ...notes.map((n) => NOTE_TEXT[n]),
    ].join("; ");
    return `| ${label} | ${m.n} | ${pct(m.fieldExact)} | ${pct(m.allMandatoryCorrect)} | ${pct(m.autoApprovable)} | ${pct(m.autoApprovablePrecision)} | ${m.invented} | ${note} |`;
  };
  return [
    `**${caption}**`,
    "",
    head,
    row("**All**", result.total, []),
    ...result.countries.map((c) => row(c.country, c, c.notes)),
  ].join("\n");
}

const FORM_TITLE: Record<TargetForm, string> = {
  structured: "Structured address",
  hybrid: "Hybrid address (structured part: PstCd, TwnNm, CtrySubDvsn, Ctry; AdrLine not scored)",
};

export function reportMarkdown(r: AccuracyReport): string {
  const h = r.handLabelled;
  const s = r.synthetic;
  const out: string[] = [
    "<!-- Generated by `npm run eval:accuracy` (evals/accuracy/score.ts). Do not edit by hand. -->",
    "",
    // No commit hash or date here: the README copies this file byte for byte, and a squash merge
    // changes the hash, so they live in accuracy.json (and on /accuracy) only.
    `Checked against \`${r.checkedAgainst.join("`, `")}\`. Deterministic pipeline: LLM off, dataset lookup off, transforms \`${r.transformTable}\`. Countries with n < ${r.smallSampleBelow} are marked "small sample". The commit and date of this measurement are in \`evals/reports/accuracy.json\` and on the app's \`/accuracy\` page.`,
    "",
    "### Headline: deterministic pipeline on the hand-labelled set v1",
    "",
    `Reference: ${HAND_LABELLED_REFERENCE}. Claude (Opus 5.5) drafted the ${h.n} labels (${h.countries} countries) from the written rules, without running or reading the pipeline; the owner reviewed a ${h.reference.ownerReviewedSample ?? 0}-record sample, one per country, and made no corrections. The deterministic pipeline uses no LLM, so these figures are not affected by the LLM caveat below.`,
    "",
  ];
  for (const f of h.deterministic.forms) {
    out.push(
      table(
        f,
        `${FORM_TITLE[f.form]}: hand-labelled v1 (${HAND_LABELLED_REFERENCE}), n = ${f.total.n}`,
      ),
      "",
    );
  }
  // The auto-approval rules of confidence table v2 (C6 label words, C7 split signals) were derived
  // from this set's failures, so its precision is in-sample; the synthetic set was not used.
  const synthPrecision = s.deterministic.forms.find((f) => f.form === "structured")?.total
    .autoApprovablePrecision;
  out.push(
    `In-sample: precision on this set. The auto-approval rules of \`${r.autoApprovableRule}\` were tuned on the hand-labelled set's failures, so the precision figures above measure them on the data they were built from. On the synthetic set, which was not used for tuning, the precision of auto-approved structured records is ${synthPrecision ? pct(synthPrecision) : "–"} (generator's gold, see below).`,
    "",
  );
  out.push(
    `### LLM-assisted on the hand-labelled set v1: ${LLM_ASSISTED_LABEL}`,
    "",
    h.llmAssisted.status === "measured"
      ? `Reference: ${HAND_LABELLED_REFERENCE}.`
      : `Not measured here: this eval runs with the LLM off and spends nothing. LLM-assisted results are measured separately and are never blended with the figures above. The optional LLM labeller is also a Claude model, so on this set its accuracy is ${LLM_ASSISTED_LABEL}, not accuracy against human ground truth.`,
    "",
  );
  for (const f of h.llmAssisted.forms) {
    out.push(
      table(f, `${FORM_TITLE[f.form]}: LLM-assisted, ${LLM_ASSISTED_LABEL}, n = ${f.total.n}`),
      "",
    );
  }
  out.push(
    "### Synthetic set (reported separately)",
    "",
    `The M2-24 synthetic set: ${s.n} rows, ${s.countries} countries, generator seed 4035. Its reference is the generator's own gold, so it measures the parsers against the generator's templates, not against independent labels.`,
    "",
  );
  for (const f of s.deterministic.forms) {
    out.push(table(f, `${FORM_TITLE[f.form]}: synthetic set, deterministic, n = ${f.total.n}`), "");
  }
  out.push(
    "### What the columns mean",
    "",
    "- **Field exact match**: of the fields where the reference or the pipeline has a value, the share where the proposed value equals the reference value exactly after Unicode NFC normalisation. An empty field is correct only when the reference is empty too.",
    `- **All mandatory correct**: records whose TwnNm and Ctry (the mandatory elements of \`${r.checkedAgainst[0]}\`) both match the reference.`,
    `- **Auto-approvable**: records the structuring job's rule marks auto-approvable for that form: core's \`classify\` (${r.autoApprovableRule}) against \`${r.checkedAgainst[0]}\` at threshold ${r.threshold ?? "–"}. It needs no blocking finding, no rejected value, provenance that may be auto-approved, agreeing validators and no LLM-labelled field without independent agreement; no address text in the input left out of every field; and, for a structured address, no street, number, floor or room split the parser could only guess. They still need a person to approve them, in bulk. The confidence values behind it are ordinal scores, not accuracy.`,
    "- **Precision**: of the auto-approvable records, the share whose every scored field matches the reference.",
    "- **Invented**: proposed values with no valid provenance. It must be 0; the CI job fails otherwise.",
    "",
  );
  return out.join("\n");
}

// ---------------------------------------------------------------- CLI

/**
 * The paths whose content decides the report: the pipeline, the scorer and both sets. The report
 * files and the README are outputs, so they are not inputs.
 */
export const INPUT_PATHS = [
  "packages/core/src",
  "packages/synth/src",
  "evals/accuracy",
  HAND_LABELLED_PATH,
  SYNTHETIC_PATH,
] as const;

/**
 * The last commit that changed an input, and its date (never the wall clock), so regenerating after
 * a commit that only adds the report gives the same bytes (P-ACC-1). Uncommitted input changes are
 * marked `-dirty`: the figures then come from code that no commit holds.
 */
export function gitAt(cwd: string): CommitStamp {
  try {
    const git = (args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    // Empty when no reachable commit touched an input (a shallow clone): "unknown", never a guess.
    const [commit = "unknown", commitDate = "unknown"] = (
      git(["log", "-1", "--format=%H %cs", "--", ...INPUT_PATHS]) || "unknown unknown"
    ).split(" ");
    const dirty = git(["status", "--porcelain", "--", ...INPUT_PATHS]) !== "";
    return { commit: dirty ? `${commit}-dirty` : commit, commitDate };
  } catch {
    return { commit: "unknown", commitDate: "unknown" };
  }
}

export interface MainOptions {
  readonly outDir?: string;
  readonly pipeline?: Pipeline;
  readonly handLabelled?: readonly EvalRecord[];
  readonly synthetic?: readonly EvalRecord[];
  readonly log?: (line: string) => void;
}

/** Writes both report files; returns the exit code (1 when any value was invented, P-ACC-2). */
export async function main(options: MainOptions = {}): Promise<number> {
  const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const outDir = resolve(options.outDir ?? join(ROOT, REPORT_DIR));
  const report = await scoreSets({
    handLabelled: options.handLabelled ?? loadHandLabelled(),
    synthetic: options.synthetic ?? loadSynthetic(),
    at: gitAt(ROOT),
    ...(options.pipeline ? { pipeline: options.pipeline } : {}),
  });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "accuracy.json"), reportJson(report));
  writeFileSync(join(outDir, "accuracy.md"), reportMarkdown(report));
  const invented = report.handLabelled.invented + report.synthetic.invented;
  log(
    `eval:accuracy: wrote ${join(outDir, "accuracy.json")} and accuracy.md; invented hand-labelled=${report.handLabelled.invented} synthetic=${report.synthetic.invented}`,
  );
  if (invented > 0) {
    log("eval:accuracy: FAIL, proposed values with no valid provenance (P-ACC-2)");
    return 1;
  }
  return 0;
}

function parseArgs(argv: readonly string[]): MainOptions {
  const i = argv.indexOf("--out");
  return i >= 0 && argv[i + 1] ? { outDir: argv[i + 1] as string } : {};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(parseArgs(process.argv.slice(2))).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      process.stderr.write(`eval:accuracy: ${err instanceof Error ? err.stack : String(err)}\n`);
      process.exitCode = 2;
    },
  );
}
