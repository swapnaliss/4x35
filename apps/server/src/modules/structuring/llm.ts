// The LLM stage's server adapter (M2-14, ADR 0014, `.kiro/specs/llm-labeller/`).
//
// A worker configures the runtime once at startup (`configureLlm`, from `labellerFromEnv`): the
// labeller, the caps and the app database. The structuring job then builds one `LlmPort` per chunk,
// and only for a workspace whose `settings.llmOptIn` is true. Off (the default), the pipeline gets
// no port and makes no provider call. Opted in with no labeller configured, every record that
// needs help gets `llm.unavailable (not_configured)` and goes to review.
//
// Cache reads and writes and usage rows go through the app database (`runtime.db`), not the job's
// transaction: they autocommit, so a recorded spend survives a job rollback and a retry finds the
// cached response instead of paying twice. `llm_cache` is global; `llm_usage` rows are written
// through the workspace-scoped repository.
import type { LlmOutcome, LlmPort } from "@4x35/core";
import { type Database, forWorkspace, llmRepository } from "@4x35/db";
import {
  createLlmStage,
  type LlmCacheStore,
  type LlmCaps,
  type LlmUsageStore,
  llmPort,
  PROMPT_VERSION,
  type SpanLabeller,
  type StageLogger,
} from "@4x35/llm";

export interface LlmRuntime {
  readonly labeller: SpanLabeller;
  readonly caps: LlmCaps;
  /** The app database (pool), outside any job transaction. */
  readonly db: Database;
  readonly now?: () => Date;
}

let runtime: LlmRuntime | null = null;

/** Sets (or clears) the process's LLM runtime. Called by the worker at startup. */
export function configureLlm(next: LlmRuntime | null): void {
  runtime = next;
}

export function currentLlm(): LlmRuntime | null {
  return runtime;
}

export function cacheStore(db: Database): LlmCacheStore {
  const repo = llmRepository(db);
  return {
    get: (key) => repo.cache.get(key),
    put: (key, value) => repo.cache.put({ ...key, ...value }),
  };
}

export function usageStore(db: Database, workspaceId: string): LlmUsageStore {
  const usage = forWorkspace({ workspaceId }, db).llmUsage;
  const global = llmRepository(db);
  return {
    record: async (row) => {
      await usage.insert(row);
    },
    batchTokens: (batchId) => usage.batchTokens(batchId),
    spentOn: (day) => global.spentOn(day),
  };
}

const NOT_CONFIGURED: LlmPort = {
  label: async (): Promise<LlmOutcome> => ({ kind: "unavailable", reason: "not_configured" }),
};

/**
 * The LLM port for one chunk, or undefined when the workspace has not opted in (no call at all).
 * `calls` counts the records the port was asked about.
 */
export function chunkLlmPort(
  rt: LlmRuntime | null,
  context: {
    readonly workspaceId: string;
    readonly batchId: string;
    readonly optIn: boolean;
    readonly correlationId?: string;
    readonly logger?: StageLogger;
  },
): (LlmPort & { readonly calls: () => number }) | undefined {
  if (!context.optIn) return undefined;
  if (rt === null) {
    let n = 0;
    return {
      calls: () => n,
      label: (r) => {
        n += 1;
        return NOT_CONFIGURED.label(r);
      },
    };
  }
  const stage = createLlmStage({
    labeller: rt.labeller,
    promptVersion: PROMPT_VERSION,
    cache: cacheStore(rt.db),
    usage: usageStore(rt.db, context.workspaceId),
    caps: rt.caps,
    ...(context.logger ? { log: context.logger } : {}),
    ...(rt.now ? { now: rt.now } : {}),
  });
  return llmPort(stage, {
    batchId: context.batchId,
    ...(context.correlationId ? { correlationId: context.correlationId } : {}),
  });
}
