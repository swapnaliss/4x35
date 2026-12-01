/**
 * The LLM stage (M2-14): cache → caps → provider → usage → cache, behind core's `LlmPort`.
 *
 *   1. Read-through cache by (record hash, prompt version, model). A hit records a usage row
 *      (`cache_hit`, 0 tokens, 0 cost) and makes no provider call (P4).
 *   2. Caps (per-batch tokens, daily spend), checked before the call. A reached cap, or a usage
 *      store that cannot answer, skips the call.
 *   3. The provider call (20 s timeout, 2 retries, in the labeller). Its usage is recorded; a valid
 *      response is cached.
 * Every failure becomes `{kind: "unavailable", reason}`: nothing reaches the job runner (P3). One
 * log line per record: outcome, cache hit, tokens, cost, latency, correlation id, batch id. Never
 * a line of the address, a substring or a provider message.
 */
import type { LlmOutcome, LlmPort, LlmRequest } from "@4x35/core";
import { cacheKey, type LlmCacheStore, readCache, writeCache } from "./cache.js";
import { capReached, type LlmCaps, type LlmUsageStore, type UsageRow, utcDay } from "./caps.js";
import { type LabelInput, LlmError, type SpanLabeller } from "./labeller.js";

/**
 * The subset of a pino logger the stage uses. Every line is `{ llm: {...} }` with scalar fields
 * only: event, model, promptVersion, batchId, correlationId, outcome, cacheHit, inputTokens,
 * outputTokens, costUsd, latencyMs, labels (a count), reason (our fixed text), err (a class name).
 */
export interface StageLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface LlmStageOptions {
  readonly labeller: SpanLabeller;
  readonly promptVersion: string;
  readonly cache: LlmCacheStore;
  readonly usage: LlmUsageStore;
  readonly caps: LlmCaps;
  readonly log?: StageLogger;
  readonly now?: () => Date;
}

export interface StageRequest {
  readonly input: LabelInput;
  readonly batchId: string | null;
  readonly correlationId?: string;
}

export type StageOutcome = LlmOutcome & { readonly cacheHit: boolean };

export interface LlmStage {
  label(request: StageRequest): Promise<StageOutcome>;
}

export function createLlmStage(options: LlmStageOptions): LlmStage {
  const { labeller, promptVersion, cache, usage, caps } = options;
  const now = options.now ?? (() => new Date());
  const model = labeller.model;

  const row = (r: Omit<UsageRow, "model" | "promptVersion">): UsageRow => ({
    ...r,
    model,
    promptVersion,
  });
  const meta = (request: StageRequest) => ({
    event: "llm.label",
    model,
    promptVersion,
    batchId: request.batchId,
    ...(request.correlationId ? { correlationId: request.correlationId } : {}),
  });
  /** One line, every field under `llm` (the server's logger allow-lists exactly those fields). */
  const emit = (level: "info" | "warn", fields: Record<string, unknown>, msg: string) =>
    options.log?.[level]({ llm: fields }, msg);
  /** A usage row that cannot be written is logged, never thrown (the outcome stands). */
  const record = async (request: StageRequest, r: UsageRow) => {
    try {
      await usage.record(r);
    } catch (err) {
      emit(
        "warn",
        { ...meta(request), err: err instanceof Error ? err.name : "unknown" },
        "llm: usage row not recorded",
      );
    }
  };

  return {
    async label(request) {
      const at = now();
      const day = utcDay(at);
      const key = cacheKey(request.input, promptVersion, model);

      // 1. Cache.
      let cached: Awaited<ReturnType<typeof readCache>>;
      try {
        cached = await readCache(cache, key);
      } catch {
        cached = undefined; // an unreadable cache is a miss
      }
      if (cached) {
        await record(
          request,
          row({
            batchId: request.batchId,
            day,
            cacheHit: true,
            outcome: "cache_hit",
            inputTokens: 0,
            outputTokens: 0,
            costUsd: 0,
            latencyMs: 0,
          }),
        );
        emit(
          "info",
          { ...meta(request), outcome: "cache_hit", cacheHit: true, labels: cached.labels.length },
          "llm: cache hit",
        );
        return { kind: "labels", labels: cached.labels, cacheHit: true };
      }

      // 2. Caps.
      let cap: Awaited<ReturnType<typeof capReached>>;
      try {
        cap = await capReached(caps, usage, { batchId: request.batchId, day });
      } catch {
        emit("warn", { ...meta(request), outcome: "usage_unavailable" }, "llm: call skipped");
        return { kind: "unavailable", reason: "usage_unavailable", cacheHit: false };
      }
      if (cap) {
        emit("info", { ...meta(request), outcome: cap, cacheHit: false }, "llm: call skipped");
        return { kind: "unavailable", reason: cap, cacheHit: false };
      }

      // 3. Provider.
      const started = now().getTime();
      try {
        const result = await labeller.label(request.input);
        const u = result.usage;
        await record(
          request,
          row({
            batchId: request.batchId,
            day,
            cacheHit: false,
            outcome: "ok",
            inputTokens: u.inputTokens,
            outputTokens: u.outputTokens,
            costUsd: u.costUsd,
            latencyMs: u.latencyMs,
          }),
        );
        try {
          await writeCache(cache, key, { labels: result.labels, ...u });
        } catch (err) {
          emit(
            "warn",
            { ...meta(request), err: err instanceof Error ? err.name : "unknown" },
            "llm: response not cached",
          );
        }
        emit(
          "info",
          {
            ...meta(request),
            outcome: "ok",
            cacheHit: false,
            inputTokens: u.inputTokens,
            outputTokens: u.outputTokens,
            costUsd: u.costUsd,
            latencyMs: u.latencyMs,
            labels: result.labels.length,
          },
          "llm: labelled",
        );
        return { kind: "labels", labels: result.labels, cacheHit: false };
      } catch (err) {
        const kind = err instanceof LlmError ? err.kind : "provider_error";
        const billed = err instanceof LlmError ? err.usage : null;
        const latencyMs = Math.max(0, now().getTime() - started);
        await record(
          request,
          row({
            batchId: request.batchId,
            day,
            cacheHit: false,
            outcome: kind,
            inputTokens: billed?.inputTokens ?? 0,
            outputTokens: billed?.outputTokens ?? 0,
            costUsd: billed?.costUsd ?? 0,
            latencyMs,
          }),
        );
        emit(
          "warn",
          {
            ...meta(request),
            outcome: kind,
            cacheHit: false,
            latencyMs,
            // Our own fixed text (status code at most); never a provider message.
            reason: err instanceof LlmError ? err.message : "unexpected error",
          },
          "llm: call failed",
        );
        return { kind: "unavailable", reason: kind, cacheHit: false };
      }
    },
  };
}

/** Runs at most `limit` tasks at once, in arrival order. */
export function limiter(limit: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0;
  const queue: (() => void)[] = [];
  const release = () => {
    active -= 1;
    queue.shift()?.();
  };
  return (task) =>
    new Promise((resolve, reject) => {
      const run = () => {
        active += 1;
        task().then(resolve, reject).finally(release);
      };
      if (active < limit) run();
      else queue.push(run);
    });
}

/** Records labelled at once per chunk: bounds provider load and cap overshoot. */
export const STAGE_CONCURRENCY = 4;

/**
 * Core's `LlmPort` over the stage for one batch chunk: the request's (name-free) lines and
 * country become the labeller input. Never rejects.
 */
export function llmPort(
  stage: LlmStage,
  context: {
    readonly batchId: string | null;
    readonly correlationId?: string;
    readonly concurrency?: number;
  },
): LlmPort & { readonly calls: () => number } {
  const run = limiter(context.concurrency ?? STAGE_CONCURRENCY);
  let calls = 0;
  return {
    calls: () => calls,
    label: (request: LlmRequest) => {
      calls += 1;
      const input: LabelInput = request.country
        ? { lines: request.lines, countryHint: request.country }
        : { lines: request.lines };
      return run(async (): Promise<LlmOutcome> => {
        try {
          const out = await stage.label({
            input,
            batchId: context.batchId,
            ...(context.correlationId ? { correlationId: context.correlationId } : {}),
          });
          return out.kind === "labels"
            ? { kind: "labels", labels: out.labels }
            : { kind: "unavailable", reason: out.reason };
        } catch {
          return { kind: "unavailable", reason: "provider_error" };
        }
      });
    },
  };
}
