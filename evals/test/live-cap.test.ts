/**
 * M3-11 AC 3 (P-LLM-2, `.kiro/specs/llm-labeller/` R20): the live runner stops before its spend
 * passes the cap. Fixture-driven: the client answers with a v1 recording's response (real usage
 * figures) or fails, never the network. Plus the P-LLM-1 and drift helpers on recorded responses.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AnthropicLabeller,
  buildRequest,
  costUsd,
  labellerInput,
  type MessagesClient,
  type ProviderMessage,
} from "@4x35/llm";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { loadRecordings, modelOf } from "../harness.js";
import {
  agreement,
  attemptBound,
  buildReport,
  CapStop,
  cappedClient,
  decide,
  HARD_CAP_USD,
  inventedWith,
  type Ledger,
  type LiveCase,
  locateCounts,
  newLedger,
  parseArgs,
  percentile,
  recordedCases,
  recordedLabels,
  runLive,
} from "../live.js";

const recordings = loadRecordings();
const MODEL = modelOf(recordings);
const FIXTURE = recordings[0];
if (!FIXTURE) throw new Error("no v1 recordings");
const CASE = recordedCases([FIXTURE])[0] as LiveCase;
const BOUND = attemptBound(buildRequest(CASE.input, MODEL), MODEL);
const ACTUAL = FIXTURE.response.usage;
const ACTUAL_USD = costUsd(MODEL, ACTUAL.input_tokens, ACTUAL.output_tokens);

const cases = (n: number): LiveCase[] =>
  Array.from({ length: n }, (_, i) => ({ ...CASE, id: `${CASE.id}#${i}` }));

function harness(
  inner: MessagesClient,
  maxUsd: number,
  batchTokenCap = Number.MAX_SAFE_INTEGER,
): { ledger: Ledger; calls: () => number; labeller: AnthropicLabeller } {
  const ledger = newLedger();
  let calls = 0;
  const counting: MessagesClient = {
    create: (body, options) => {
      calls += 1;
      return inner.create(body, options);
    },
  };
  const client = cappedClient(counting, { model: MODEL, maxUsd, batchTokenCap, ledger });
  const labeller = new AnthropicLabeller({ client, model: MODEL, sleep: async () => {} });
  return { ledger, calls: () => calls, labeller };
}

const answering: MessagesClient = { create: async () => FIXTURE.response };
const failing500: MessagesClient = {
  create: async () => {
    throw Object.assign(new Error("server error"), { status: 500 });
  },
};

describe("P-LLM-2 the live run stops before its spend exceeds the configured cap", () => {
  it("the bound is a real upper bound of the recorded usage", () => {
    expect(BOUND.inputTokens).toBeGreaterThanOrEqual(ACTUAL.input_tokens);
    expect(BOUND.outputTokens).toBeGreaterThanOrEqual(ACTUAL.output_tokens);
    expect(BOUND.usd).toBeGreaterThan(ACTUAL_USD);
  });

  it("a tiny cap allows exactly the calls whose bound still fits, then stops", async () => {
    // Cap = one bound + 2.5 answers: calls 1, 2 and 3 fit (spent before call k is (k-1)·actual);
    // call 4 would need 3·actual + bound > cap.
    const maxUsd = BOUND.usd + 2.5 * ACTUAL_USD;
    const h = harness(answering, maxUsd);
    const results = await runLive({ cases: cases(6), labeller: h.labeller, ledger: h.ledger });
    expect(h.calls()).toBe(3);
    expect(h.ledger.stopped).toBe("cap.usd");
    expect(h.ledger.spentUsd).toBeLessThanOrEqual(maxUsd);
    expect(h.ledger.spentUsd + BOUND.usd).toBeGreaterThan(maxUsd); // the next call could pass it
    expect(results.map((r) => r.outcome)).toEqual([
      "ok",
      "ok",
      "ok",
      "not_sent",
      "not_sent",
      "not_sent",
    ]);
    expect(results.slice(3).every((r) => r.attempts === 0 && r.costUsd === 0)).toBe(true);
  });

  it("a cap below one attempt's bound makes no call at all", async () => {
    const h = harness(answering, BOUND.usd * 0.99);
    const results = await runLive({ cases: cases(3), labeller: h.labeller, ledger: h.ledger });
    expect(h.calls()).toBe(0);
    expect(h.ledger.spentUsd).toBe(0);
    expect(results.every((r) => r.outcome === "not_sent")).toBe(true);
  });

  it("failed attempts keep their reserve, retries included", async () => {
    // 2.5 bounds: attempt 1 and its first retry fit, the second retry does not.
    const maxUsd = BOUND.usd * 2.5;
    const h = harness(failing500, maxUsd);
    const results = await runLive({ cases: cases(2), labeller: h.labeller, ledger: h.ledger });
    expect(h.calls()).toBe(2);
    expect(h.ledger.spentUsd).toBeCloseTo(2 * BOUND.usd, 12);
    expect(h.ledger.stopped).toBe("cap.usd");
    expect(results.map((r) => r.outcome)).toEqual(["not_sent", "not_sent"]);
  });

  it("a timed-out attempt is counted and keeps its reserve", async () => {
    const ledger = newLedger();
    const silent: MessagesClient = {
      create: (_b, { signal }) =>
        new Promise<ProviderMessage>((_, reject) =>
          signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }),
        ),
    };
    const client = cappedClient(silent, {
      model: MODEL,
      maxUsd: HARD_CAP_USD,
      batchTokenCap: Number.MAX_SAFE_INTEGER,
      ledger,
    });
    const labeller = new AnthropicLabeller({
      client,
      model: MODEL,
      timeoutMs: 5,
      sleep: async () => {},
    });
    const [r] = await runLive({ cases: cases(1), labeller, ledger });
    expect(r?.outcome).toBe("timeout");
    expect(r?.attempts).toBe(3);
    // The abort lands after the labeller has moved on; let the rejections settle.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ledger.timeouts).toBe(3);
    expect(ledger.spentUsd).toBeCloseTo(3 * BOUND.usd, 12);
  });

  it("the batch token cap stops the run the same way", async () => {
    const tokens = ACTUAL.input_tokens + ACTUAL.output_tokens;
    const h = harness(answering, HARD_CAP_USD, BOUND.tokens + tokens);
    await runLive({ cases: cases(4), labeller: h.labeller, ledger: h.ledger });
    expect(h.calls()).toBe(2);
    expect(h.ledger.stopped).toBe("cap.batch_tokens");
    expect(h.ledger.tokens).toBeLessThanOrEqual(BOUND.tokens + tokens);
  });

  it("property: for any responses and any cap, spent ≤ cap and a stop means the next bound did not fit", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.double({ min: 0, max: 6, noNaN: true }),
        fc.array(
          fc.oneof(
            fc.record({
              ok: fc.constant(true as const),
              input: fc.integer({ min: 0, max: BOUND.inputTokens }),
              output: fc.integer({ min: 0, max: BOUND.outputTokens }),
            }),
            fc.record({ ok: fc.constant(false as const), status: fc.constantFrom(429, 500, 503) }),
          ),
          { minLength: 1, maxLength: 12 },
        ),
        async (bounds, script) => {
          const maxUsd = bounds * BOUND.usd;
          let i = 0;
          const scripted: MessagesClient = {
            create: async () => {
              const step = script[i % script.length];
              i += 1;
              if (!step?.ok) {
                throw Object.assign(new Error("x"), {
                  status: step && !step.ok ? step.status : 500,
                });
              }
              return {
                ...FIXTURE.response,
                usage: { input_tokens: step.input, output_tokens: step.output },
              };
            },
          };
          const h = harness(scripted, maxUsd);
          await runLive({ cases: cases(script.length), labeller: h.labeller, ledger: h.ledger });
          expect(h.ledger.spentUsd).toBeLessThanOrEqual(maxUsd + 1e-12);
          if (h.ledger.stopped !== null) {
            expect(h.ledger.spentUsd + BOUND.usd).toBeGreaterThan(maxUsd - 1e-12);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("CapStop is never retried by the labeller", async () => {
    const h = harness(answering, 0.0000001);
    await expect(h.labeller.label(CASE.input)).rejects.toThrow();
    expect(h.calls()).toBe(0);
    expect(new CapStop("cap.usd").reason).toBe("cap.usd");
  });

  it("--max-usd above the hard cap, zero or not a number is refused", () => {
    expect(parseArgs(["--max-usd", "1"]).maxUsd).toBe(1);
    expect(parseArgs([]).maxUsd).toBe(HARD_CAP_USD);
    for (const bad of ["1.01", "0", "-1", "x"]) {
      expect(() => parseArgs(["--max-usd", bad])).toThrow(/--max-usd/);
    }
  });
});

describe("P-LLM-1 and drift on recorded responses", () => {
  it("replaying every v1 recording: nothing invented, full agreement, no drift", async () => {
    const ledger = newLedger();
    const index = new Map(
      recordings.map((r) => [JSON.stringify(buildRequest(labellerInput(r.input), MODEL)), r]),
    );
    const client = cappedClient(
      {
        create: async (body) => {
          const hit = index.get(JSON.stringify(body));
          if (!hit) throw new Error("no recording");
          return hit.response;
        },
      },
      { model: MODEL, maxUsd: HARD_CAP_USD, batchTokenCap: Number.MAX_SAFE_INTEGER, ledger },
    );
    const labeller = new AnthropicLabeller({ client, model: MODEL, sleep: async () => {} });
    const results = await runLive({ cases: recordedCases(recordings), labeller, ledger });
    const report = buildReport({
      mode: "replay",
      date: "2026-12-03",
      model: MODEL,
      maxUsd: HARD_CAP_USD,
      batchTokenCap: Number.MAX_SAFE_INTEGER,
      results,
      ledger,
      recorded: recordings.length,
      handLabelled: 0,
      handLabelledNote: "test",
    });
    expect(report.invented).toBe(0);
    expect(report.drift).toEqual([]);
    expect(report.agreement.count).toBe(report.agreement.of);
    expect(report.costUsd).toBeLessThanOrEqual(HARD_CAP_USD);
    expect(report.set.run).toBe(recordings.length);
  });

  it("locateCounts: once is located, absent is not located, twice is ambiguous", () => {
    const lines = ["12 Rue de Lyon", "69003 Lyon"];
    expect(
      locateCounts(lines, [
        { element: "PstCd", substring: "69003" },
        { element: "TwnNm", substring: "Paris" },
        { element: "StrtNm", substring: "Lyon" },
        { element: "BldgNb", substring: "12 Rue de Lyon\n69003" },
      ]),
    ).toEqual({ located: 1, notLocated: 2, ambiguous: 1 });
  });

  it("agreement and decide: refresh only when the live answer passes P-LLM-1 and locates at least as much", () => {
    const rec = [
      { element: "PstCd" as const, substring: "69003" },
      { element: "TwnNm" as const, substring: "Lyon" },
    ];
    expect(agreement(rec, rec).pct).toBe(100);
    expect(agreement([rec[0] as (typeof rec)[0]], rec)).toMatchObject({ count: 1, of: 2 });
    const ok = { located: 2, notLocated: 0, ambiguous: 0 };
    expect(decide(ok, 0, ok)).toBe("refresh");
    expect(decide({ located: 1, notLocated: 0, ambiguous: 0 }, 0, ok)).toBe("keep");
    expect(decide({ located: 2, notLocated: 0, ambiguous: 1 }, 0, ok)).toBe("keep");
    expect(decide(ok, 1, ok)).toBe("keep");
    expect(recordedLabels(FIXTURE).length).toBeGreaterThan(0);
  });

  it("percentile is nearest-rank", () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([30, 10, 20], 50)).toBe(20);
    expect(
      percentile(
        Array.from({ length: 20 }, (_, i) => i + 1),
        95,
      ),
    ).toBe(19);
  });
});

describe("P-LLM-1 no value outside the input: every labelled value is a located substring", () => {
  const piece = fc.constantFrom(
    "Rue",
    "de",
    "Lyon",
    "69003",
    "東京都",
    "渋谷区",
    "मुंबई",
    "Москва",
    "دبي",
    "Zürich",
    "Zürich",
    " ",
    "\t",
    "   ",
    "12",
  );
  const line = fc.array(piece, { minLength: 1, maxLength: 6 }).map((p) => p.join(" ").slice(0, 35));
  const element = fc.constantFrom("StrtNm", "BldgNb", "PstCd", "TwnNm", "CtrySubDvsn" as const);

  it("counts match occurrences and the pipeline invents nothing, for any labels", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(line, { minLength: 1, maxLength: 4 }),
        fc.array(fc.record({ element, substring: fc.oneof(piece, line, fc.string()) }), {
          maxLength: 8,
        }),
        async (lines, labels) => {
          const c: LiveCase = {
            id: "p",
            source: "hand-labelled",
            input: labellerInput({ lines }),
            record: { lines },
          };
          const counts = locateCounts(c.input.lines, labels);
          expect(counts.located + counts.notLocated + counts.ambiguous).toBe(labels.length);
          expect(await inventedWith(c, labels)).toEqual([]);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("a response billing more than its bound stops the run (bound_violated)", async () => {
    const over: MessagesClient = {
      create: async () => ({
        ...FIXTURE.response,
        usage: { input_tokens: BOUND.inputTokens + 1, output_tokens: 1 },
      }),
    };
    const h = harness(over, HARD_CAP_USD);
    const results = await runLive({ cases: cases(3), labeller: h.labeller, ledger: h.ledger });
    expect(h.calls()).toBe(1);
    expect(h.ledger.stopped).toBe("bound_violated");
    expect(results.map((r) => r.outcome)).toEqual(["ok", "not_sent", "not_sent"]);
  });
});

describe("eval:live --replay (CLI)", () => {
  it("writes only under the out dir, makes no provider call and holds no key-like string", () => {
    const ROOT = join(import.meta.dirname, "..", "..");
    const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "m3-11-live-"));
    const env: NodeJS.ProcessEnv = { ...process.env, LLM_PROVIDER: "anthropic" };
    delete env.ANTHROPIC_API_KEY;
    const r = spawnSync(
      join(ROOT, "node_modules", ".bin", "tsx"),
      ["evals/live.ts", "--replay", "--out", out],
      { cwd: ROOT, env, encoding: "utf8", timeout: 120_000 },
    );
    expect(r.status, r.stderr).toBe(0);
    const text = readFileSync(join(out, "llm-live.json"), "utf8");
    const report = JSON.parse(text) as { mode: string; invented: number; drift: unknown[] };
    expect(report.mode).toBe("replay");
    expect(report.invented).toBe(0);
    expect(report.drift).toEqual([]);
    expect(text).not.toMatch(/sk-ant-|x-api-key|authorization/i);
  }, 150_000);

  it("refuses a provider other than anthropic before any attempt", () => {
    const ROOT = join(import.meta.dirname, "..", "..");
    const env: NodeJS.ProcessEnv = { ...process.env, LLM_PROVIDER: "bedrock" };
    delete env.ANTHROPIC_API_KEY;
    const r = spawnSync(join(ROOT, "node_modules", ".bin", "tsx"), ["evals/live.ts"], {
      cwd: ROOT,
      env,
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/LLM_PROVIDER must be anthropic/);
  }, 90_000);
});
