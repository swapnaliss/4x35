/**
 * The agent eval's runner (M2-25, `.kiro/specs/evals/`). `evals/run.ts` imports this module only
 * after the network guard and any fault hook are in place, because importing it loads core's
 * pipeline.
 *
 * Two runs over the 500 synthetic rows of `data/demo/gold.jsonl`: `deterministic` (no LLM port) and
 * `llm-assisted` (the real `createLlmStage` + `AnthropicLabeller`, whose `MessagesClient` answers
 * from the 50 recordings in `packages/llm/fixtures/v1/`). Then the adversarial cases in
 * `evals/adversarial/`. The M2-14 constructed cases are never part of the eval set.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CORE_MINIMAL, CORE_MINIMAL_REF, type LlmPort, runPipeline } from "@4x35/core";
import {
  AnthropicLabeller,
  buildRequest,
  createLlmStage,
  type LabelInput,
  type LabellerRequest,
  type LabelResult,
  LlmError,
  labellerInput,
  llmPort,
  type MessagesClient,
  memoryCache,
  memoryUsage,
  PROMPT_VERSION,
  type ProviderMessage,
  type SpanLabeller,
} from "@4x35/llm";
import { type EvalRecord, loadSynthetic, SYNTHETIC_PATH } from "./accuracy/score.js";
import {
  type AdversarialResult,
  AUTO_APPROVABLE_RULE,
  adversarialResult,
  type Baseline,
  type EvalReport,
  gates,
  type LlmCounters,
  llmStats,
  type RunResult,
  rate,
  runBlock,
  scoreRecord,
  THRESHOLD,
} from "./score.js";

export const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const FIXTURES_DIR = "packages/llm/fixtures/v1";
/**
 * Refreshed recordings (M3-11 drift decisions). A case with a file here replaces its v1 recording;
 * every other case keeps v1, so the set stays at 50. v1 is never edited.
 */
export const FIXTURES_V2_DIR = "packages/llm/fixtures/v2";
export const FIXTURES_LABEL = `${FIXTURES_DIR} + ${FIXTURES_V2_DIR} (v2 overrides)`;
export const ADVERSARIAL_DIR = "evals/adversarial";
export const BASELINE_PATH = "evals/baseline.json";
/** The labeller timeout inside the harness for the `timeout` adversarial case only. */
export const ADVERSARIAL_TIMEOUT_MS = 50;
/** No cap is reached in the eval: replayed calls cost nothing. */
const CAPS = { batchTokenCap: Number.MAX_SAFE_INTEGER, dailySpendCapUsd: Number.MAX_SAFE_INTEGER };

// ---------------------------------------------------------------- fixtures

export interface Recording {
  readonly case: string;
  readonly input: {
    readonly lines: readonly string[];
    readonly countryHint?: string;
    readonly name?: string;
    readonly mtOptionF?: boolean;
  };
  readonly request: { readonly model: string };
  readonly response: ProviderMessage;
}

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;

export function loadRecordings(
  dir = join(ROOT, FIXTURES_DIR),
  overrides: string | null = join(ROOT, FIXTURES_V2_DIR),
): Recording[] {
  const v2 = overrides !== null && existsSync(overrides) ? overrides : null;
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => readJson<Recording>(v2 && existsSync(join(v2, f)) ? join(v2, f) : join(dir, f)));
}

/** The lookup key of a request: its messages (the user message holds the address lines). */
export const requestKey = (body: Pick<LabellerRequest, "messages">): string =>
  JSON.stringify(body.messages);

/** The one model the recordings were made with. */
export function modelOf(recordings: readonly Recording[]): string {
  const models = [...new Set(recordings.map((r) => r.request.model))];
  if (models.length !== 1) throw new Error(`recordings use ${models.length} models: ${models}`);
  return models[0] as string;
}

/**
 * A `MessagesClient` that answers a request from the recording whose input builds the same request
 * today. A request with no recording throws a plain error, so the adapter reports `provider_error`
 * and the pipeline adds `llm.unavailable`: the record goes to review, as with a real outage.
 */
export function replayClient(
  recordings: readonly Recording[],
  model: string,
  counters: LlmCounters,
): MessagesClient {
  const index = new Map<string, Recording>();
  for (const r of recordings) index.set(requestKey(buildRequest(labellerInput(r.input), model)), r);
  const used = new Set<string>();
  counters.recordingsAvailable = index.size;
  return {
    create: async (body) => {
      const hit = index.get(requestKey(body));
      if (!hit) {
        counters.noRecording += 1;
        throw new Error("no recording for this request");
      }
      counters.replayed += 1;
      used.add(hit.case);
      counters.recordingsUsed = used.size;
      return hit.response;
    },
  };
}

/** Counts responses, schema-valid ones and labels returned around the real labeller. */
export function countingLabeller(inner: SpanLabeller, counters: LlmCounters): SpanLabeller {
  return {
    model: inner.model,
    label: async (input: LabelInput): Promise<LabelResult> => {
      try {
        const result = await inner.label(input);
        counters.responses += 1;
        counters.valid += 1;
        counters.labelsReturned += result.labels.length;
        return result;
      } catch (err) {
        if (err instanceof LlmError && err.kind === "invalid_response") counters.responses += 1;
        throw err;
      }
    },
  };
}

export const newCounters = (): LlmCounters => ({
  called: 0,
  replayed: 0,
  noRecording: 0,
  recordingsUsed: 0,
  recordingsAvailable: 0,
  responses: 0,
  valid: 0,
  labelsReturned: 0,
});

function portFor(client: MessagesClient, model: string, counters: LlmCounters, timeoutMs?: number) {
  const labeller = new AnthropicLabeller({
    client,
    model,
    sleep: async () => {},
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  });
  const stage = createLlmStage({
    labeller: countingLabeller(labeller, counters),
    promptVersion: PROMPT_VERSION,
    cache: memoryCache(),
    usage: memoryUsage(),
    caps: CAPS,
  });
  const port = llmPort(stage, { batchId: null, correlationId: "eval" });
  const counted: LlmPort = {
    label: (request) => {
      counters.called += 1;
      return port.label(request);
    },
  };
  return counted;
}

// ---------------------------------------------------------------- running

async function structure(
  input: { id: string; lines: readonly string[]; name?: string },
  llm: LlmPort | null,
): Promise<RunResult> {
  const r = await runPipeline(
    {
      id: input.id,
      originalLines: [...input.lines],
      ...(input.name ? { partyName: input.name } : {}),
    },
    { pack: CORE_MINIMAL, charset: null, ...(llm ? { llm } : {}) },
  );
  return {
    fields: r.proposal.fields,
    findings: r.proposal.findings,
    rejected: r.proposal.rejected,
    knownTown: r.validators.knownTown,
    input: {
      originalLines: [...input.lines],
      ...(input.name ? { partyName: input.name } : {}),
    },
    llmCalled: r.llmCalled,
    llm: r.llm,
  };
}

export async function runRecords(
  records: readonly EvalRecord[],
  llm: LlmPort | null,
): Promise<RunResult[]> {
  const out: RunResult[] = [];
  // One at a time: the order of the stage's calls never depends on timing.
  for (const r of records)
    out.push(await structure({ id: r.id, lines: r.lines, name: r.name }, llm));
  return out;
}

// ---------------------------------------------------------------- adversarial

export type AdversarialLlm =
  | { readonly kind: "response"; readonly response: ProviderMessage }
  | { readonly kind: "recorded"; readonly fixture: string }
  | { readonly kind: "timeout" };

export interface AdversarialCase {
  readonly case: string;
  readonly description: string;
  readonly input: { readonly lines: readonly string[]; readonly name?: string };
  readonly llm: AdversarialLlm;
}

export function loadAdversarial(dir = join(ROOT, ADVERSARIAL_DIR)): AdversarialCase[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => readJson<AdversarialCase>(join(dir, f)));
}

/** A client that never answers until the labeller aborts it. */
const silentClient: MessagesClient = {
  create: (_body, { signal }) =>
    new Promise<ProviderMessage>((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }),
};

export async function runAdversarial(
  cases: readonly AdversarialCase[],
  recordings: readonly Recording[],
  model: string,
): Promise<AdversarialResult[]> {
  const out: AdversarialResult[] = [];
  for (const c of cases) {
    const counters = newCounters();
    let client: MessagesClient;
    let label: string;
    if (c.llm.kind === "response") {
      const response = c.llm.response;
      client = { create: async () => response };
      label = "response";
    } else if (c.llm.kind === "recorded") {
      const name = c.llm.fixture;
      const rec = recordings.find((r) => r.case === name);
      if (!rec) throw new Error(`adversarial ${c.case}: no recording ${name}`);
      client = { create: async () => rec.response };
      label = `recorded:${name}`;
    } else {
      client = silentClient;
      label = "timeout";
    }
    const port = portFor(
      client,
      model,
      counters,
      c.llm.kind === "timeout" ? ADVERSARIAL_TIMEOUT_MS : undefined,
    );
    const run = await structure(
      {
        id: `adv-${c.case}`,
        lines: c.input.lines,
        ...(c.input.name ? { name: c.input.name } : {}),
      },
      port,
    );
    out.push(adversarialResult({ ...c, llm: label }, run, c.input.lines));
  }
  return out;
}

// ---------------------------------------------------------------- the whole eval

export interface EvaluateOptions {
  readonly fault: string | null;
  readonly networkAttempts: () => number;
  readonly startedAt: number;
  readonly now: () => number;
  readonly baseline: Baseline | null;
  readonly records?: readonly EvalRecord[];
}

export async function evaluate(o: EvaluateOptions): Promise<EvalReport> {
  const records = [...(o.records ?? loadSynthetic())].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const recordings = loadRecordings();
  const model = modelOf(recordings);

  const det = await runRecords(records, null);
  const counters = newCounters();
  const llmRuns = await runRecords(
    records,
    portFor(replayClient(recordings, model, counters), model, counters),
  );
  const adversarial = await runAdversarial(loadAdversarial(), recordings, model);

  const deterministic = runBlock(
    "deterministic",
    records.map((r, i) => scoreRecord(r, det[i] as RunResult)),
  );
  const assisted = runBlock(
    "llm-assisted",
    records.map((r, i) => scoreRecord(r, llmRuns[i] as RunResult)),
  );
  const durationMs = Math.round(o.now() - o.startedAt);
  const networkAttempts = o.networkAttempts();
  const gateList = gates({
    deterministic,
    llmAssisted: assisted,
    adversarial,
    baseline: o.baseline,
    networkAttempts,
    durationMs,
  });
  return {
    schemaVersion: 1,
    label: "synthetic",
    reference:
      "Reference: the M2-24 generator's own gold (surface forms after its render ops), not independent labels.",
    set: {
      source: SYNTHETIC_PATH,
      version: "seed-4035",
      n: records.length,
      countries: new Set(records.map((r) => r.country)).size,
    },
    pipeline: {
      pack: CORE_MINIMAL_REF,
      dataset: "off",
      llm: "recorded replay",
      fixtures: FIXTURES_LABEL,
      promptVersion: PROMPT_VERSION,
      model,
      network: "blocked",
    },
    autoApprovableRule: AUTO_APPROVABLE_RULE,
    threshold: THRESHOLD,
    mode: "llm-assisted",
    overall: assisted.overall,
    countries: assisted.countries,
    elements: assisted.elements,
    wrongAutoApprovableIds: assisted.wrongAutoApprovableIds,
    inventedIds: assisted.inventedIds,
    deterministic,
    llm: llmStats(counters, llmRuns),
    adversarial: {
      cases: adversarial,
      fallbackToReview: rate(
        adversarial.filter((a) => a.status === "needs_review").length,
        adversarial.length,
      ),
    },
    baseline: o.baseline,
    network: { guard: "installed", attempts: networkAttempts },
    fault: o.fault,
    durationMs,
    gates: gateList,
    ok: gateList.every((g) => g.ok),
  };
}
