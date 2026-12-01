/**
 * The Anthropic adapter (M2-14). AC 4: a malformed response, a 20 s timeout (fake clock) and a
 * provider 5xx after 2 retries each become an `LlmError`, which the stage turns into
 * `unavailable`: the record keeps its deterministic partial, and nothing reaches the job runner.
 * Startup: an unknown or unimplemented LLM_PROVIDER fails with a clear message.
 */
import { CORE_MINIMAL, LLM_UNAVAILABLE, runPipeline } from "@4x35/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AnthropicLabeller,
  createLlmStage,
  LlmError,
  labellerFromEnv,
  llmPort,
  type MessagesClient,
  memoryCache,
  memoryUsage,
  PROMPT_VERSION,
  TIMEOUT_MS,
} from "../src/index.js";
import { CAPS, fixture, MODEL, recordOf, replayClient } from "./replay.js";

const INPUT = { lines: ["Musterweg 4", "Berlin", "GERMANY"], countryHint: "DE" };

/** A 5xx error the way the SDK raises one (an APIError with a numeric status). */
const http = (status: number) => Object.assign(new Error("provider text"), { status });

function failing(err: () => unknown): MessagesClient & { calls: () => number } {
  let n = 0;
  return {
    calls: () => n,
    create: async () => {
      n += 1;
      throw err();
    },
  };
}

/** Never answers; rejects when its signal aborts (as the SDK does). */
function hanging(): MessagesClient & { calls: () => number } {
  let n = 0;
  return {
    calls: () => n,
    create: (_body, { signal }) => {
      n += 1;
      return new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")));
      });
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("AnthropicLabeller", () => {
  it("parses a recorded response into labels with usage and cost", async () => {
    const f = fixture("demo-r0007");
    const l = new AnthropicLabeller({ client: replayClient(f), model: MODEL });
    const r = await l.label(INPUT);
    expect(r.labels.length).toBeGreaterThan(0);
    expect(r.usage.inputTokens).toBe(f.response.usage.input_tokens);
    expect(r.usage.costUsd).toBeCloseTo(f.cost_usd ?? 0, 7);
  });

  it("AC 4: a malformed response is invalid_response and is not retried", async () => {
    for (const name of ["malformed-json", "schema-invalid"]) {
      const client = replayClient(fixture(name));
      const l = new AnthropicLabeller({ client, model: MODEL, sleep: async () => {} });
      await expect(l.label(INPUT)).rejects.toMatchObject({ kind: "invalid_response" });
      expect(client.calls(), name).toBe(1);
    }
  });

  it("AC 4: a 20 s timeout on the fake clock, after 2 retries, is a timeout", async () => {
    vi.useFakeTimers();
    const client = hanging();
    const l = new AnthropicLabeller({ client, model: MODEL, random: () => 0.5 });
    const done = l.label(INPUT).then(
      () => "resolved",
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 1);
    expect(client.calls()).toBe(1);
    // Three attempts of 20 s, with jittered waits of 250 ms and 500 ms between them.
    await vi.advanceTimersByTimeAsync(1 + 250 + TIMEOUT_MS + 500 + TIMEOUT_MS);
    const err = await done;
    expect(err).toBeInstanceOf(LlmError);
    expect(err).toMatchObject({ kind: "timeout" });
    expect(client.calls()).toBe(3);
  });

  it("AC 4: a provider 5xx is retried twice, then fails as provider_error with no provider text", async () => {
    const waits: number[] = [];
    const client = failing(() => http(529));
    const l = new AnthropicLabeller({
      client,
      model: MODEL,
      random: () => 0.99,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    const err = await l.label(INPUT).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: "provider_error", message: "provider answered HTTP 529" });
    expect(client.calls()).toBe(3);
    // Full jitter under a cap of 500·2^n ms.
    expect(waits).toEqual([495, 990]);
  });

  it("a 4xx is not retried; a connection error is", async () => {
    const c400 = failing(() => http(400));
    await expect(
      new AnthropicLabeller({ client: c400, model: MODEL }).label(INPUT),
    ).rejects.toMatchObject({ kind: "provider_error" });
    expect(c400.calls()).toBe(1);
    const conn = failing(() => Object.assign(new Error("x"), { name: "APIConnectionError" }));
    await expect(
      new AnthropicLabeller({ client: conn, model: MODEL, sleep: async () => {} }).label(INPUT),
    ).rejects.toMatchObject({ kind: "provider_error" });
    expect(conn.calls()).toBe(3);
  });

  it("AC 4: through the stage and the pipeline each failure leaves the deterministic partial and never throws", async () => {
    vi.useFakeTimers();
    const f = fixture("absent-substring");
    const base = await runPipeline(recordOf(f), { pack: CORE_MINIMAL, charset: null });
    const clients: MessagesClient[] = [
      replayClient(fixture("malformed-json")),
      hanging(),
      failing(() => http(503)),
    ];
    for (const client of clients) {
      const stage = createLlmStage({
        labeller: new AnthropicLabeller({ client, model: MODEL, random: () => 0 }),
        promptVersion: PROMPT_VERSION,
        cache: memoryCache(),
        usage: memoryUsage(),
        caps: CAPS,
      });
      const run = runPipeline(recordOf(f), {
        pack: CORE_MINIMAL,
        charset: null,
        llm: llmPort(stage, { batchId: null }),
      });
      await vi.advanceTimersByTimeAsync(3 * TIMEOUT_MS + 10);
      const r = await run;
      expect(r.proposal.fields).toEqual(base.proposal.fields);
      expect(r.proposal.findings.map((x) => x.ruleId)).toContain(LLM_UNAVAILABLE);
    }
  });
});

describe("labellerFromEnv", () => {
  const ok = {
    LLM_PROVIDER: "anthropic",
    LLM_MODEL: MODEL,
    ANTHROPIC_API_KEY: "test-placeholder",
    LLM_DAILY_SPEND_CAP_USD: "0.32",
    LLM_BATCH_TOKEN_CAP: "1900000",
  };
  const client = () => replayClient(fixture("demo-r0007"));

  it("LLM_PROVIDER unset: no labeller (the step is off everywhere)", () => {
    expect(labellerFromEnv({})).toBeNull();
    expect(labellerFromEnv({ LLM_PROVIDER: " " })).toBeNull();
  });

  it("anthropic with key, priced model and caps: a labeller and the caps", () => {
    const c = labellerFromEnv(ok, { client });
    expect(c?.labeller.model).toBe(MODEL);
    expect(c?.caps).toEqual({ batchTokenCap: 1_900_000, dailySpendCapUsd: 0.32 });
  });

  it("an unknown or unimplemented provider fails at startup with a clear message", () => {
    expect(() => labellerFromEnv({ ...ok, LLM_PROVIDER: "bedrock" })).toThrow(
      "invalid environment: LLM_PROVIDER=bedrock is not implemented (supported: anthropic)",
    );
    expect(() => labellerFromEnv({ ...ok, LLM_PROVIDER: "Some Secret Value!" })).toThrow(
      "LLM_PROVIDER=(an unsupported value) is not implemented",
    );
  });

  it("a missing key, an unpriced model or a missing cap fails naming keys, never values", () => {
    expect(() => labellerFromEnv({ ...ok, ANTHROPIC_API_KEY: "" }, { client })).toThrow(
      "ANTHROPIC_API_KEY not set",
    );
    expect(() => labellerFromEnv({ ...ok, LLM_MODEL: "other-model" }, { client })).toThrow(
      "LLM_MODEL has no price",
    );
    let msg = "";
    try {
      labellerFromEnv(
        { ...ok, LLM_BATCH_TOKEN_CAP: "-1", LLM_DAILY_SPEND_CAP_USD: "" },
        { client },
      );
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toBe(
      "invalid environment: LLM_BATCH_TOKEN_CAP, LLM_DAILY_SPEND_CAP_USD must be set to a positive number",
    );
  });
});
