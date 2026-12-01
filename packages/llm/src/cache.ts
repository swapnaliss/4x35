/**
 * Read-through response cache (M2-14, ADR 0014 "Determinism"). The key is (record hash, prompt
 * version, model). The record hash is the sha256 of the NFC address lines joined with "\n", then
 * NUL, then the country hint: both go into the prompt, so both are in the key. The cache is global:
 * the key holds no workspace data, and addresses carry no names. The stored value is the validated
 * label list with the tokens and cost of the call that produced it.
 *
 * `LlmCacheStore` is the storage port: the server implements it on the `llm_cache` table, tests on
 * memory. A cached value that no longer parses is treated as a miss, never trusted.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { type Label, type LabelInput, LabelSchema } from "./labeller.js";

export interface CacheKey {
  readonly recordHash: string;
  readonly promptVersion: string;
  readonly model: string;
}

export interface CachedLabels {
  readonly labels: readonly Label[];
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
}

export interface LlmCacheStore {
  get(
    key: CacheKey,
  ): Promise<({ readonly response: unknown } & Omit<CachedLabels, "labels">) | undefined>;
  /** Stores the value; an existing value for the key is kept. */
  put(
    key: CacheKey,
    value: { readonly response: unknown } & Omit<CachedLabels, "labels">,
  ): Promise<void>;
}

/** sha256 hex over the NFC lines and the country hint. */
export function recordHash(input: LabelInput): string {
  const lines = input.lines.map((l) => l.normalize("NFC")).join("\n");
  return createHash("sha256")
    .update(`${lines}\u0000${input.countryHint ?? ""}`, "utf8")
    .digest("hex");
}

export function cacheKey(input: LabelInput, promptVersion: string, model: string): CacheKey {
  return { recordHash: recordHash(input), promptVersion, model };
}

const StoredLabels = z.array(LabelSchema);

/** Reads a cached entry; undefined on a miss or on a value that does not parse. */
export async function readCache(
  store: LlmCacheStore,
  key: CacheKey,
): Promise<CachedLabels | undefined> {
  const hit = await store.get(key);
  if (!hit) return undefined;
  const labels = StoredLabels.safeParse(hit.response);
  if (!labels.success) return undefined;
  return {
    labels: labels.data,
    inputTokens: hit.inputTokens,
    outputTokens: hit.outputTokens,
    costUsd: hit.costUsd,
  };
}

export async function writeCache(
  store: LlmCacheStore,
  key: CacheKey,
  value: CachedLabels,
): Promise<void> {
  await store.put(key, {
    response: value.labels.map((l) => ({ element: l.element, substring: l.substring })),
    inputTokens: value.inputTokens,
    outputTokens: value.outputTokens,
    costUsd: value.costUsd,
  });
}

/** An in-memory store (tests and the recorder). */
export function memoryCache(): LlmCacheStore & { readonly size: () => number } {
  const map = new Map<string, { response: unknown } & Omit<CachedLabels, "labels">>();
  const k = (key: CacheKey) => `${key.recordHash}|${key.promptVersion}|${key.model}`;
  return {
    size: () => map.size,
    get: async (key) => map.get(k(key)),
    put: async (key, value) => {
      if (!map.has(k(key))) map.set(k(key), structuredClone(value));
    },
  };
}
