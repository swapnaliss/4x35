/**
 * `npm run eval:live` (M3-11, `.kiro/specs/llm-labeller/` R19, R20, ADR 0020): the span labeller
 * against the real model, to catch drift between recorded and live behaviour and to measure real
 * cost and latency. CI never runs it (CI replays recordings: `npm run eval`).
 *
 *   npm run eval:live -- --max-usd 1     # LIVE: spends real tokens (owner approval on #60 first)
 *   npm run eval:live -- --replay        # offline: answers from fixtures/v1, network guard on
 *   npm run eval:live -- --out <dir>
 *
 * Cases: the 50 v1 recordings (`packages/llm/fixtures/v1/`) plus the hand-labelled v1 records
 * (M3-06) for which the deterministic pipeline calls the LLM port. Each request is built the way the
 * product builds it: `buildRequest(labellerInput(...))` through `AnthropicLabeller` (20 s timeout,
 * 2 retries).
 *
 * P-LLM-2 (the spend cap): before every provider attempt, retries included, the capped client
 * reserves the attempt's upper bound (request UTF-8 bytes + 64 input tokens, MAX_TOKENS output
 * tokens, at the model's price; a token is at least one byte, so the bytes bound the input tokens).
 * If the reserve would pass `--max-usd` (or `LLM_BATCH_TOKEN_CAP` in tokens), no attempt is made and
 * the run stops. A response replaces its reserve with its billed usage; an attempt that ends without
 * usage keeps its reserve. So the reported spend is an upper bound and never passes the cap.
 *
 * P-LLM-1 (no value outside the input): every label's substring is located in the NFC input lines
 * (exactly once: located; zero: not_located; more: ambiguous), and the pipeline's fields with the
 * live labels are re-checked by the provenance checker (`inventedOf`). `invented` must be 0.
 *
 * The live run writes `evals/reports/llm-live.{json,md}`; `--replay` writes under `evals/out/` only,
 * so a replay can never stand in for the live report. The API key is read from the environment by
 * the product's `labellerFromEnv` and is never printed or written.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CORE_MINIMAL, type LlmPort, nfc, occurrences, runPipeline } from "@4x35/core";
import {
  AnthropicLabeller,
  capsFromEnv,
  costUsd,
  type Label,
  type LabelInput,
  type LabellerRequest,
  LlmError,
  labellerFromEnv,
  labellerInput,
  MAX_TOKENS,
  type MessagesClient,
  PRICES,
  PROMPT_VERSION,
  type ProviderMessage,
  parseOutput,
  type SpanLabeller,
  sdkClient,
} from "@4x35/llm";
import { HAND_LABELLED_PATH, loadHandLabelled } from "./accuracy/score.js";
import {
  FIXTURES_LABEL,
  loadRecordings,
  modelOf,
  newCounters,
  type Recording,
  ROOT,
  replayClient,
} from "./harness.js";
import { installNetworkGuard } from "./network.js";
import { inventedOf, type Rate, rate } from "./score.js";

/** The hard per-run cap (ticket M3-11 scope 2): `--max-usd` may lower it, never raise it. */
export const HARD_CAP_USD = 1;
/** Input tokens added to the request's byte count for message framing. */
export const FRAMING_TOKENS = 64;
export const REPORT_DIR = "evals/reports";
export const REPLAY_OUT = "evals/out/live";
export const BEDROCK_STATUS =
  "not run: the owner skipped the Bedrock eu-central-1 probe (P-08, owner decision on issue #2), so no Bedrock adapter exists";

// ---------------------------------------------------------------- cases

export interface LiveCase {
  readonly id: string;
  readonly source: "v1-recording" | "hand-labelled";
  /** The labeller input exactly as the product sends it. */
  readonly input: LabelInput;
  /** The record as the pipeline sees it, for the provenance re-check. */
  readonly record: {
    readonly lines: readonly string[];
    readonly partyName?: string;
    readonly mtOptionF?: boolean;
  };
  readonly recording?: Recording;
}

export function recordedCases(recordings: readonly Recording[]): LiveCase[] {
  return recordings.map((r) => ({
    id: r.case,
    source: "v1-recording",
    input: labellerInput(r.input),
    record: {
      lines: r.input.lines,
      ...(r.input.name ? { partyName: r.input.name } : {}),
      ...(r.input.mtOptionF ? { mtOptionF: true } : {}),
    },
    recording: r,
  }));
}

/** Hand-labelled records the deterministic pipeline leaves needing the LLM, with the input it sends. */
export async function handLabelledCases(): Promise<LiveCase[]> {
  const out: LiveCase[] = [];
  for (const g of loadHandLabelled()) {
    let input: LabelInput | null = null;
    const probe: LlmPort = {
      label: async (request) => {
        input = request.country
          ? { lines: [...request.lines], countryHint: request.country }
          : { lines: [...request.lines] };
        return { kind: "labels", labels: [] };
      },
    };
    await runPipeline(
      { id: g.id, originalLines: [...g.lines], partyName: g.name },
      { pack: CORE_MINIMAL, charset: null, llm: probe },
    );
    if (input === null) continue;
    out.push({
      id: g.id,
      source: "hand-labelled",
      input,
      record: { lines: g.lines, partyName: g.name },
    });
  }
  return out;
}

// ---------------------------------------------------------------- P-LLM-2: the capped client

/** `bound_violated`: a response billed more input tokens than its bound (the cost argument failed). */
export type StopReason = "cap.usd" | "cap.batch_tokens" | "bound_violated";

export interface Ledger {
  /** Billed cost plus the reserve of every attempt that ended without usage (an upper bound). */
  spentUsd: number;
  /** Tokens on the same basis. */
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  attempts: number;
  timeouts: number;
  /** Why the run stopped early, or null. */
  stopped: StopReason | null;
}

export const newLedger = (): Ledger => ({
  spentUsd: 0,
  tokens: 0,
  inputTokens: 0,
  outputTokens: 0,
  attempts: 0,
  timeouts: 0,
  stopped: null,
});

/** The most one attempt of `body` can bill. */
export function attemptBound(
  body: LabellerRequest,
  model: string,
): { inputTokens: number; outputTokens: number; usd: number; tokens: number } {
  const inputTokens = Buffer.byteLength(JSON.stringify(body), "utf8") + FRAMING_TOKENS;
  const outputTokens = Math.max(body.max_tokens, MAX_TOKENS);
  return {
    inputTokens,
    outputTokens,
    tokens: inputTokens + outputTokens,
    usd: costUsd(model, inputTokens, outputTokens),
  };
}

/** Thrown instead of an attempt that could pass a cap. Not an HTTP error, so it is not retried. */
export class CapStop extends Error {
  readonly reason: StopReason;
  constructor(reason: StopReason) {
    super(`live eval stopped: the next attempt could pass ${reason}`);
    this.name = "CapStop";
    this.reason = reason;
  }
}

export function cappedClient(
  inner: MessagesClient,
  o: {
    readonly model: string;
    readonly maxUsd: number;
    readonly batchTokenCap: number;
    readonly ledger: Ledger;
  },
): MessagesClient {
  const { ledger } = o;
  return {
    create: async (body, options) => {
      const bound = attemptBound(body, o.model);
      const reason: StopReason | null =
        ledger.spentUsd + bound.usd > o.maxUsd
          ? "cap.usd"
          : ledger.tokens + bound.tokens > o.batchTokenCap
            ? "cap.batch_tokens"
            : null;
      if (reason !== null || ledger.stopped !== null) {
        ledger.stopped ??= reason;
        throw new CapStop(ledger.stopped ?? "cap.usd");
      }
      // Reserve first: a late answer to an aborted attempt can never be missed by the next check.
      ledger.spentUsd += bound.usd;
      ledger.tokens += bound.tokens;
      ledger.attempts += 1;
      let message: ProviderMessage;
      try {
        message = await inner.create(body, options);
      } catch (err) {
        if (options.signal.aborted) ledger.timeouts += 1;
        throw err; // the reserve stays: the attempt may have been billed
      }
      const used = message.usage;
      if (used.input_tokens > bound.inputTokens || used.output_tokens > bound.outputTokens) {
        ledger.stopped ??= "bound_violated";
      }
      ledger.spentUsd += costUsd(o.model, used.input_tokens, used.output_tokens) - bound.usd;
      ledger.tokens += used.input_tokens + used.output_tokens - bound.tokens;
      ledger.inputTokens += used.input_tokens;
      ledger.outputTokens += used.output_tokens;
      return message;
    },
  };
}

// ---------------------------------------------------------------- P-LLM-1: locating

export interface LabelCounts {
  located: number;
  notLocated: number;
  ambiguous: number;
}

/** Same rule as core's `locateLabels`: NFC, within one line, exactly one occurrence. */
export function locateCounts(lines: readonly string[], labels: readonly Label[]): LabelCounts {
  const text = nfc(lines.join("\n"));
  const c: LabelCounts = { located: 0, notLocated: 0, ambiguous: 0 };
  for (const l of labels) {
    const needle = nfc(l.substring);
    const n = /[\n\r]/.test(needle) || needle.trim() === "" ? 0 : occurrences(text, needle).count;
    if (n === 1) c.located += 1;
    else if (n === 0) c.notLocated += 1;
    else c.ambiguous += 1;
  }
  return c;
}

/** Invented values when the pipeline structures the record with these labels (must be none). */
export async function inventedWith(c: LiveCase, labels: readonly Label[]): Promise<string[]> {
  const port: LlmPort = { label: async () => ({ kind: "labels", labels: [...labels] }) };
  const r = await runPipeline(
    {
      id: c.id,
      originalLines: [...c.record.lines],
      ...(c.record.partyName ? { partyName: c.record.partyName } : {}),
      ...(c.record.mtOptionF ? { mtOptionF: true } : {}),
    },
    { pack: CORE_MINIMAL, charset: null, llm: port },
  );
  return inventedOf(c.record.lines, r.proposal.fields);
}

// ---------------------------------------------------------------- agreement and drift

const keyOf = (labels: readonly Label[]) =>
  new Map(labels.map((l) => [l.element as string, nfc(l.substring)] as const));

/** Per-element agreement: elements on which live and recorded give the same substring, of the union. */
export function agreement(live: readonly Label[], recorded: readonly Label[]): Rate {
  const a = keyOf(live);
  const b = keyOf(recorded);
  const union = new Set([...a.keys(), ...b.keys()]);
  let same = 0;
  for (const e of union) if (a.get(e) === b.get(e)) same += 1;
  return rate(same, union.size);
}

export type Decision = "refresh" | "keep";

/**
 * (a) refresh: the live answer passes P-LLM-1 (nothing invented, every label located once) and
 * locates at least as many labels as the recording; (b) keep: anything else, logged to BL-01.
 */
export function decide(live: LabelCounts, invented: number, recorded: LabelCounts): Decision {
  return invented === 0 &&
    live.notLocated === 0 &&
    live.ambiguous === 0 &&
    live.located >= recorded.located
    ? "refresh"
    : "keep";
}

// ---------------------------------------------------------------- the run

export type CaseOutcome = "ok" | "timeout" | "provider_error" | "invalid_response" | "not_sent";

export interface CaseResult {
  readonly id: string;
  readonly source: LiveCase["source"];
  readonly outcome: CaseOutcome;
  readonly labels: number;
  readonly counts: LabelCounts;
  readonly invented: readonly string[];
  /** Null for a case with no recording (hand-labelled) or no live answer. */
  readonly agreement: Rate | null;
  readonly drift: boolean;
  readonly decision: Decision | null;
  readonly attempts: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly latencyMs: number | null;
  /** The live answer and the recorded one (labels only), for the drift list. */
  readonly liveLabels: readonly Label[];
  readonly recordedLabels: readonly Label[];
}

export interface RunOptions {
  readonly cases: readonly LiveCase[];
  /** The labeller over a `cappedClient` that shares `ledger`. */
  readonly labeller: SpanLabeller;
  readonly ledger: Ledger;
  readonly now?: () => number;
}

export async function runLive(o: RunOptions): Promise<CaseResult[]> {
  const now = o.now ?? (() => performance.now());
  const out: CaseResult[] = [];
  for (const c of o.cases) {
    const before = { ...o.ledger };
    const started = now();
    const base = { id: c.id, source: c.source };
    const empty: LabelCounts = { located: 0, notLocated: 0, ambiguous: 0 };
    if (o.ledger.stopped !== null) {
      out.push({
        ...base,
        outcome: "not_sent",
        labels: 0,
        counts: empty,
        invented: [],
        agreement: null,
        drift: false,
        decision: null,
        attempts: 0,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        latencyMs: null,
        liveLabels: [],
        recordedLabels: [],
      });
      continue;
    }
    let labels: readonly Label[] | null = null;
    let outcome: CaseOutcome = "ok";
    let latencyMs: number | null = null;
    try {
      const r = await o.labeller.label(c.input);
      labels = r.labels;
      latencyMs = r.usage.latencyMs;
    } catch (err) {
      outcome =
        o.ledger.stopped !== null && before.stopped === null
          ? "not_sent"
          : err instanceof LlmError
            ? err.kind
            : "provider_error";
      latencyMs = outcome === "not_sent" ? null : Math.round(now() - started);
    }
    const counts = labels ? locateCounts(c.input.lines, labels) : empty;
    const invented = labels ? await inventedWith(c, labels) : [];
    let agree: Rate | null = null;
    let decision: Decision | null = null;
    const recorded = c.recording ? recordedLabels(c.recording) : [];
    // A schema-invalid live answer to a recorded case is drift that fails P-LLM-1: keep v1.
    if (!labels && c.recording && outcome === "invalid_response") decision = "keep";
    if (labels && c.recording) {
      agree = agreement(labels, recorded);
      if (agree.count !== agree.of) {
        decision = decide(counts, invented.length, locateCounts(c.input.lines, recorded));
      }
    }
    out.push({
      ...base,
      outcome,
      labels: labels?.length ?? 0,
      counts,
      invented,
      agreement: agree,
      drift: decision !== null,
      decision,
      attempts: o.ledger.attempts - before.attempts,
      inputTokens: o.ledger.inputTokens - before.inputTokens,
      outputTokens: o.ledger.outputTokens - before.outputTokens,
      costUsd: o.ledger.spentUsd - before.spentUsd,
      latencyMs,
      liveLabels: labels ?? [],
      recordedLabels: recorded,
    });
  }
  return out;
}

export function recordedLabels(r: Recording): Label[] {
  try {
    return parseOutput(r.response, { inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0 });
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- report

/** Nearest-rank percentile; null on no samples. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] as number;
}

export interface LiveReport {
  readonly schemaVersion: 1;
  readonly mode: "live" | "replay";
  readonly date: string;
  readonly provider: string;
  readonly model: string;
  readonly promptVersion: string;
  readonly price: { readonly inputPerMTok: number; readonly outputPerMTok: number };
  /** The batch token cap of a live run comes from `.env`: the report names the key, never its value. */
  readonly caps: {
    readonly maxUsd: number;
    readonly batchTokenCap: number | "LLM_BATCH_TOKEN_CAP";
  };
  readonly set: {
    readonly recorded: number;
    readonly handLabelled: number;
    readonly handLabelledNote: string;
    readonly run: number;
  };
  readonly invented: number;
  readonly labels: LabelCounts;
  readonly agreement: Rate;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly costPerRecordUsd: number | null;
  readonly latencyMs: { readonly p50: number | null; readonly p95: number | null };
  readonly attempts: number;
  readonly timeouts: number;
  readonly retries: number;
  readonly outcomes: Readonly<Record<string, number>>;
  readonly stopped: StopReason | null;
  readonly bedrock: string;
  /** Cases not sent because the run stopped (R20.10). */
  readonly notSent: readonly string[];
  readonly drift: readonly {
    readonly id: string;
    readonly agreement: Rate | null;
    readonly decision: Decision;
    /** Synthetic inputs only: the labels are substrings of synthetic address lines. */
    readonly recorded: readonly Label[];
    readonly live: readonly Label[];
  }[];
  readonly cases: readonly Omit<CaseResult, "liveLabels" | "recordedLabels">[];
}

export function buildReport(input: {
  readonly mode: LiveReport["mode"];
  readonly date: string;
  readonly model: string;
  readonly maxUsd: number;
  readonly batchTokenCap: number | "LLM_BATCH_TOKEN_CAP";
  readonly results: readonly CaseResult[];
  readonly ledger: Ledger;
  readonly recorded: number;
  readonly handLabelled: number;
  readonly handLabelledNote: string;
}): LiveReport {
  const r = input.results;
  const answered = r.filter((c) => c.outcome === "ok");
  const sum = (f: (c: CaseResult) => number) => r.reduce((n, c) => n + f(c), 0);
  const agreeing = r.filter((c) => c.agreement !== null);
  const price = PRICES[input.model] ?? { input: Number.NaN, output: Number.NaN };
  const outcomes: Record<string, number> = {};
  for (const c of r) outcomes[c.outcome] = (outcomes[c.outcome] ?? 0) + 1;
  const ran = r.filter((c) => c.outcome !== "not_sent");
  const latencies = answered.map((c) => c.latencyMs).filter((x): x is number => x !== null);
  return {
    schemaVersion: 1,
    mode: input.mode,
    date: input.date,
    provider: "anthropic",
    model: input.model,
    promptVersion: PROMPT_VERSION,
    price: { inputPerMTok: price.input, outputPerMTok: price.output },
    caps: { maxUsd: input.maxUsd, batchTokenCap: input.batchTokenCap },
    set: {
      recorded: input.recorded,
      handLabelled: input.handLabelled,
      handLabelledNote: input.handLabelledNote,
      run: ran.length,
    },
    invented: sum((c) => c.invented.length),
    labels: {
      located: sum((c) => c.counts.located),
      notLocated: sum((c) => c.counts.notLocated),
      ambiguous: sum((c) => c.counts.ambiguous),
    },
    agreement: rate(
      agreeing.reduce((n, c) => n + (c.agreement?.count ?? 0), 0),
      agreeing.reduce((n, c) => n + (c.agreement?.of ?? 0), 0),
    ),
    inputTokens: input.ledger.inputTokens,
    outputTokens: input.ledger.outputTokens,
    costUsd: Number(input.ledger.spentUsd.toFixed(6)),
    costPerRecordUsd:
      ran.length === 0 ? null : Number((input.ledger.spentUsd / ran.length).toFixed(7)),
    latencyMs: { p50: percentile(latencies, 50), p95: percentile(latencies, 95) },
    attempts: input.ledger.attempts,
    timeouts: input.ledger.timeouts,
    retries: sum((c) => Math.max(0, c.attempts - 1)),
    outcomes,
    stopped: input.ledger.stopped,
    bedrock: BEDROCK_STATUS,
    notSent: r.filter((c) => c.outcome === "not_sent").map((c) => c.id),
    drift: r
      .filter((c) => c.decision !== null)
      .map((c) => ({
        id: c.id,
        agreement: c.agreement,
        decision: c.decision as Decision,
        recorded: c.recordedLabels,
        live: c.liveLabels,
      })),
    cases: r.map(({ liveLabels: _l, recordedLabels: _r, ...c }) => c),
  };
}

const pct = (x: Rate) => (x.pct === null ? "n/a" : `${x.pct}% (${x.count}/${x.of})`);
const usd = (x: number | null) => (x === null ? "n/a" : `$${x.toFixed(6)}`);
const ms = (x: number | null) => (x === null ? "n/a" : `${Math.round(x)} ms`);

export function reportMarkdown(r: LiveReport): string {
  const lines = [
    `# Live LLM eval (${r.mode})`,
    "",
    r.mode === "replay"
      ? "**Replay:** answers come from the v1 recordings with the network blocked. This is not a live measurement."
      : `Measured on ${r.date} against the real model. Quote cost and latency only from this file, with the date and model.`,
    "",
    `- Date: ${r.date}`,
    `- Provider / model: ${r.provider} / \`${r.model}\` (price ${r.price.inputPerMTok} / ${r.price.outputPerMTok} USD per million input / output tokens)`,
    `- Prompt version: \`${r.promptVersion}\``,
    `- Cap: $${r.caps.maxUsd} per run (each attempt reserved at its upper bound first), batch token cap ${r.caps.batchTokenCap}`,
    `- Cases: ${r.set.recorded} v1 recordings + ${r.set.handLabelled} hand-labelled records (${r.set.handLabelledNote}); ${r.set.run} run`,
    `- Bedrock: ${r.bedrock}`,
    "",
    "| Measure | Value |",
    "|---|---|",
    `| Invented values (P-LLM-1, must be 0) | ${r.invented} |`,
    `| Labels located / not located / ambiguous | ${r.labels.located} / ${r.labels.notLocated} / ${r.labels.ambiguous} |`,
    `| Per-field agreement with the recorded responses | ${pct(r.agreement)} |`,
    `| Input / output tokens | ${r.inputTokens} / ${r.outputTokens} |`,
    `| Cost (upper bound, from token counts) | ${usd(r.costUsd)} |`,
    `| Cost per record run | ${usd(r.costPerRecordUsd)} |`,
    `| Latency p50 / p95 (answered cases, retries included) | ${ms(r.latencyMs.p50)} / ${ms(r.latencyMs.p95)} |`,
    `| Attempts / retries / timeouts | ${r.attempts} / ${r.retries} / ${r.timeouts} |`,
    `| Outcomes | ${Object.entries(r.outcomes)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ")} |`,
    `| Stopped by a cap | ${r.stopped ?? "no"}${r.notSent.length > 0 ? ` (not sent: ${r.notSent.join(", ")})` : ""} |`,
    "",
    "## Drift cases",
    "",
    "A drift case is a recorded case whose live labels differ from the recording on any element. Decision rule: **refresh** (re-record into `packages/llm/fixtures/v2/`, never an edit of v1) when the live answer passes P-LLM-1 and locates at least as many labels as the recording; otherwise **keep** v1 and log the regression to BL-01.",
    "",
  ];
  if (r.drift.length === 0) lines.push("None.");
  else {
    const show = (ls: readonly Label[]) =>
      ls.map((l) => `${l.element}=\`${l.substring}\``).join(", ") || "none";
    lines.push("| Case | Agreement | Recorded | Live | Decision |", "|---|---|---|---|---|");
    for (const d of r.drift)
      lines.push(
        `| ${d.id} | ${d.agreement ? pct(d.agreement) : "n/a"} | ${show(d.recorded)} | ${show(d.live)} | ${d.decision} |`,
      );
  }
  lines.push(
    "",
    "## Per case",
    "",
    "| Case | Source | Outcome | Located | Not located | Ambiguous | Invented | Agreement | Tokens in/out | Cost | Latency |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
  );
  for (const c of r.cases)
    lines.push(
      `| ${c.id} | ${c.source} | ${c.outcome} | ${c.counts.located} | ${c.counts.notLocated} | ${c.counts.ambiguous} | ${c.invented.length} | ${c.agreement ? pct(c.agreement) : "n/a"} | ${c.inputTokens}/${c.outputTokens} | ${usd(c.costUsd)} | ${ms(c.latencyMs)} |`,
    );
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------- CLI

interface Args {
  readonly maxUsd: number;
  readonly replay: boolean;
  readonly out: string | null;
}

export function parseArgs(argv: readonly string[]): Args {
  let maxUsd = HARD_CAP_USD;
  let replay = false;
  let out: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--max-usd") maxUsd = Number(argv[++i]);
    else if (a === "--replay") replay = true;
    else if (a === "--out") out = resolve(argv[++i] ?? "");
    else throw new Error(`unknown argument ${a}`);
  }
  if (!Number.isFinite(maxUsd) || maxUsd <= 0 || maxUsd > HARD_CAP_USD) {
    throw new Error(`--max-usd must be a number in (0, ${HARD_CAP_USD}]`);
  }
  return { maxUsd, replay, out };
}

async function main(): Promise<number> {
  const log = (line: string) => process.stderr.write(`${line}\n`);
  const args = parseArgs(process.argv.slice(2));
  const recordings = loadRecordings();
  const ledger = newLedger();
  let labeller: SpanLabeller;
  let model: string;
  let batchTokenCap: number;
  let cases = recordedCases(recordings);
  const hand = await handLabelledCases();
  let handNote = `the deterministic pipeline calls the LLM port for these of ${loadHandLabelled().length} in ${HAND_LABELLED_PATH}`;

  if (args.replay) {
    installNetworkGuard();
    model = modelOf(recordings);
    batchTokenCap = Number.MAX_SAFE_INTEGER;
    const client = cappedClient(replayClient(recordings, model, newCounters()), {
      model,
      maxUsd: args.maxUsd,
      batchTokenCap,
      ledger,
    });
    labeller = new AnthropicLabeller({ client, model, sleep: async () => {} });
    handNote += "; not run in replay: they have no recording";
  } else {
    const provider = process.env.LLM_PROVIDER?.trim() ?? "";
    if (provider !== "anthropic") {
      log(`eval:live: LLM_PROVIDER must be anthropic (Bedrock: ${BEDROCK_STATUS})`);
      return 2;
    }
    model = process.env.LLM_MODEL?.trim() ?? "";
    batchTokenCap = capsFromEnv(process.env).batchTokenCap;
    const cap = batchTokenCap;
    const config = labellerFromEnv(process.env, {
      client: (apiKey) =>
        cappedClient(sdkClient(apiKey), { model, maxUsd: args.maxUsd, batchTokenCap: cap, ledger }),
    });
    if (config === null) return 2;
    labeller = config.labeller;
    cases = [...cases, ...hand];
  }

  const results = await runLive({ cases, labeller, ledger });
  const report = buildReport({
    mode: args.replay ? "replay" : "live",
    date: new Date().toISOString().slice(0, 10),
    model,
    maxUsd: args.maxUsd,
    batchTokenCap: args.replay ? batchTokenCap : "LLM_BATCH_TOKEN_CAP",
    results,
    ledger,
    recorded: recordings.length,
    handLabelled: hand.length,
    handLabelledNote: handNote,
  });
  const out = args.out ?? join(ROOT, args.replay ? REPLAY_OUT : REPORT_DIR);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "llm-live.json"), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(out, "llm-live.md"), reportMarkdown(report));
  log(
    `eval:live (${report.mode}): ${report.set.run} cases, invented ${report.invented}, located ${report.labels.located}/${report.labels.located + report.labels.notLocated + report.labels.ambiguous}, agreement ${pct(report.agreement)}, cost ${usd(report.costUsd)}, p50 ${ms(report.latencyMs.p50)}, p95 ${ms(report.latencyMs.p95)}, drift ${report.drift.length}, stopped ${report.stopped ?? "no"}`,
  );
  log(
    `eval:live: wrote ${join(out, "llm-live.json")} and llm-live.md (fixtures ${FIXTURES_LABEL})`,
  );
  return report.invented === 0 && report.costUsd <= args.maxUsd ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      // Fixed text only: an SDK error message can echo the request.
      process.stderr.write(
        `eval:live: ${err instanceof Error ? `${err.name}: ${err.message}` : "failed"}\n`,
      );
      process.exitCode = 2;
    },
  );
}
