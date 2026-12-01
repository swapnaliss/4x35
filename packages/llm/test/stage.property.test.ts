/**
 * Properties P3 and P4 of `.kiro/specs/llm-labeller/design.md` (M2-14), each also run against a
 * planted bug it must catch, plus the caps (AC 6) at the stage level.
 *
 * P3: a response that fails the zod schema, a timeout, a provider failure or a reached cap leaves
 *     the record with its deterministic partial (fields equal to the run without the LLM) and the
 *     finding `llm.unavailable` (so the job sets needs_review); nothing throws.
 * P4: the same (record hash, prompt version, model) returns the cached response with no provider
 *     call, and every cache hit is a usage row.
 */
import { CORE_MINIMAL, LLM_UNAVAILABLE, type LlmPort, runPipeline } from "@4x35/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  AnthropicLabeller,
  createLlmStage,
  type LlmCacheStore,
  LlmError,
  type LlmStage,
  llmPort,
  type MessagesClient,
  memoryCache,
  memoryUsage,
  PROMPT_VERSION,
  utcDay,
} from "../src/index.js";
import {
  CAPS,
  constructed,
  type Fixture,
  MODEL,
  recorded,
  recordOf,
  replayClient,
} from "./replay.js";

const NUM_RUNS = 200;
const FIXTURES = recorded();
const FIXTURE = fc.constantFrom(...FIXTURES);

type Failure = "malformed" | "schema" | "timeout" | "http5xx" | "cap.batch" | "cap.daily";
const FAILURE = fc.constantFrom<Failure>(
  "malformed",
  "schema",
  "timeout",
  "http5xx",
  "cap.batch",
  "cap.daily",
);

function failingClient(kind: Failure, base: Fixture): MessagesClient {
  const bad = (text: string) => ({ ...base.response, content: [{ type: "text", text }] });
  switch (kind) {
    case "malformed":
      return { create: async () => bad('{"fields":[') };
    case "schema":
      return { create: async () => bad('{"fields":[{"label":"Ctry","substring":"X"}]}') };
    case "timeout":
      return { create: async () => Promise.reject(new LlmError("timeout", "no response")) };
    case "http5xx":
      return { create: async () => Promise.reject(Object.assign(new Error("x"), { status: 503 })) };
    default:
      return replayClient(base);
  }
}

type MakeStage = (kind: Failure, f: Fixture) => LlmStage;

const realStage: MakeStage = (kind, f) => {
  const usage = memoryUsage();
  const day = utcDay(new Date());
  if (kind === "cap.batch") usage.rows.push(row("b1", day, 2_000_000, 0));
  if (kind === "cap.daily") usage.rows.push(row("other", day, 0, 1));
  return createLlmStage({
    labeller: new AnthropicLabeller({
      client: failingClient(kind, f),
      model: MODEL,
      sleep: async () => {},
    }),
    promptVersion: PROMPT_VERSION,
    cache: memoryCache(),
    usage,
    caps: CAPS,
  });
};

function row(batchId: string, day: string, tokens: number, cost: number) {
  return {
    batchId,
    day,
    model: MODEL,
    promptVersion: PROMPT_VERSION,
    cacheHit: false,
    outcome: "ok" as const,
    inputTokens: tokens,
    outputTokens: 0,
    costUsd: cost,
    latencyMs: 1,
  };
}

function p3(make: MakeStage) {
  return fc.asyncProperty(FIXTURE, FAILURE, async (f, kind) => {
    const base = await runPipeline(recordOf(f), { pack: CORE_MINIMAL, charset: null });
    let r: Awaited<ReturnType<typeof runPipeline>>;
    try {
      r = await runPipeline(recordOf(f), {
        pack: CORE_MINIMAL,
        charset: null,
        llm: llmPort(make(kind, f), { batchId: "b1" }),
      });
    } catch {
      return false; // nothing may reach the job runner
    }
    if (!r.llmCalled) return true; // nothing was missing: the LLM is not asked
    return (
      JSON.stringify(r.proposal.fields) === JSON.stringify(base.proposal.fields) &&
      r.proposal.findings.some((x) => x.ruleId === LLM_UNAVAILABLE)
    );
  });
}

/** Planted bug for P3: a stage that keeps whatever the model said when its output is invalid. */
const trustsInvalidOutput: MakeStage = (kind, f) => {
  const real = realStage(kind, f);
  return {
    label: async (req) => {
      const out = await real.label(req);
      if (out.kind === "unavailable" && (kind === "malformed" || kind === "schema")) {
        return {
          kind: "labels",
          labels: [{ element: "TwnNm", substring: req.input.lines[0] ?? "" }],
          cacheHit: false,
        };
      }
      return out;
    },
  };
};

function p4(cacheOf: () => LlmCacheStore) {
  return fc.asyncProperty(FIXTURE, fc.integer({ min: 2, max: 4 }), async (f, runs) => {
    const client = replayClient(f);
    const usage = memoryUsage();
    const stage = createLlmStage({
      labeller: new AnthropicLabeller({ client, model: MODEL }),
      promptVersion: PROMPT_VERSION,
      cache: cacheOf(),
      usage,
      caps: CAPS,
    });
    const port: LlmPort = llmPort(stage, { batchId: "b1" });
    const outs: string[] = [];
    for (let i = 0; i < runs; i += 1) {
      const r = await runPipeline(recordOf(f), { pack: CORE_MINIMAL, charset: null, llm: port });
      outs.push(JSON.stringify(r.proposal));
      if (!r.llmCalled) return client.calls() === 0;
    }
    const hits = usage.rows.filter((x) => x.cacheHit).length;
    return client.calls() === 1 && new Set(outs).size === 1 && hits === runs - 1;
  });
}

/** Planted bug for P4: a cache that never keeps anything. */
const forgetful = (): LlmCacheStore => ({ get: async () => undefined, put: async () => {} });

describe("LLM stage properties (M2-14)", () => {
  it("P3: schema failure, timeout, provider failure or a cap leaves the deterministic partial and needs_review", async () => {
    await fc.assert(p3(realStage), { numRuns: NUM_RUNS });
  });

  it("P4: the same key returns the cached response with no provider call; hits are usage rows", async () => {
    await fc.assert(p4(memoryCache), { numRuns: NUM_RUNS });
  });

  it("P3 catches the planted bug: invalid model output is trusted", async () => {
    const r = await fc.check(p3(trustsInvalidOutput), { numRuns: NUM_RUNS, seed: 1403 });
    expect(r.failed).toBe(true);
  });

  it("P4 catches the planted bug: a cache that forgets", async () => {
    const r = await fc.check(p4(forgetful), { numRuns: NUM_RUNS, seed: 1404 });
    expect(r.failed).toBe(true);
  });
});

describe("AC 6 at the stage: a reached cap skips the call", () => {
  it("per-batch tokens and daily spend, each with small caps", async () => {
    const f = FIXTURES[0] as Fixture;
    const client = replayClient(f);
    const usage = memoryUsage();
    const stage = createLlmStage({
      labeller: new AnthropicLabeller({ client, model: MODEL }),
      promptVersion: PROMPT_VERSION,
      cache: memoryCache(),
      usage,
      caps: { batchTokenCap: 10, dailySpendCapUsd: 1 },
    });
    const a = await stage.label({ input: { lines: ["A 1", "X"] }, batchId: "b1" });
    expect(a.kind).toBe("labels"); // the first call is under the cap
    const b = await stage.label({ input: { lines: ["B 2", "Y"] }, batchId: "b1" });
    expect(b).toMatchObject({ kind: "unavailable", reason: "cap.batch_tokens" });
    expect(client.calls()).toBe(1);

    const daily = createLlmStage({
      labeller: new AnthropicLabeller({ client, model: MODEL }),
      promptVersion: PROMPT_VERSION,
      cache: memoryCache(),
      usage,
      caps: { batchTokenCap: 1e9, dailySpendCapUsd: 0.0000001 },
    });
    const c = await daily.label({ input: { lines: ["C 3", "Z"] }, batchId: "b2" });
    expect(c).toMatchObject({ kind: "unavailable", reason: "cap.daily_spend" });
    expect(client.calls()).toBe(1);
  });

  it("the constructed fixtures are not used as recorded data", () => {
    expect(constructed().every((x) => x.constructed === true)).toBe(true);
  });
});
