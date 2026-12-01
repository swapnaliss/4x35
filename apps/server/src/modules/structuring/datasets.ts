// The dataset stage's server adapter (M2-11; architecture §9 degradation). It implements core's
// `DatasetLookup` port over the read-only dataset repository with one query per chunk: every record
// of a chunk (≤ 200) asks within the same tick while the job runs the chunk's pipelines together,
// and the first ask schedules a single `lookupChunk` for all their keys, bounded by a 5 s statement
// timeout inside a savepoint. A missing dataset table, a dataset with no loaded version, a timeout
// or any other failure turns that dataset off for the chunk with one logged warning, never an
// error: the records then carry the deterministic partial (no dataset values, no dataset findings).
import type { DatasetHits, DatasetKeys, DatasetLookup } from "@4x35/core";
import {
  DATASET_LOOKUP_TIMEOUT_MS,
  type DatasetChunkKeys,
  type DatasetChunkRows,
  type DatasetRepository,
} from "@4x35/db";

/** Why the stage is off for a chunk (the warning carries only this, never content). */
export type DatasetsOffReason =
  | "geonames-postal not loaded"
  | "japanpost-roman not loaded"
  | "lookup timed out"
  | "dataset table missing"
  | "lookup failed";

export interface ChunkDatasetOptions {
  readonly timeoutMs?: number;
  /** Called once per reason per chunk. */
  readonly onOff?: (reason: DatasetsOffReason, err?: unknown) => void;
}

interface Pending {
  readonly keys: DatasetKeys;
  readonly resolve: (hits: DatasetHits) => void;
}

function offReason(err: unknown): DatasetsOffReason {
  const code =
    typeof err === "object" && err !== null
      ? ((err as { code?: unknown; cause?: { code?: unknown } }).code ??
        (err as { cause?: { code?: unknown } }).cause?.code)
      : undefined;
  if (code === "57014") return "lookup timed out";
  if (code === "42P01") return "dataset table missing";
  return "lookup failed";
}

/**
 * A `DatasetLookup` for one chunk. Create one per chunk (per job transaction); it never rejects.
 * `queries` counts the `lookupChunk` calls it made (one per chunk when the records ask together).
 */
export function chunkDatasetLookup(
  repo: DatasetRepository,
  options: ChunkDatasetOptions = {},
): DatasetLookup & { readonly queries: () => number } {
  let pending: Pending[] = [];
  let scheduled = false;
  let queries = 0;
  const reported = new Set<DatasetsOffReason>();
  const off = (reason: DatasetsOffReason, err?: unknown) => {
    if (reported.has(reason)) return;
    reported.add(reason);
    options.onOff?.(reason, err);
  };

  const flush = async (): Promise<void> => {
    const batch = pending;
    pending = [];
    scheduled = false;
    const geonames = new Map<string, { country: string; postcodeKey: string }>();
    const jp = new Set<string>();
    for (const p of batch) {
      if (p.keys.geonames) {
        geonames.set(`${p.keys.geonames.country}\t${p.keys.geonames.postcodeKey}`, p.keys.geonames);
      }
      if (p.keys.jpPost) jp.add(p.keys.jpPost);
    }
    const keys: DatasetChunkKeys = { geonames: [...geonames.values()], jpPost: [...jp] };
    let rows: DatasetChunkRows;
    try {
      queries += 1;
      rows = await repo.lookupChunk(keys, options.timeoutMs ?? DATASET_LOOKUP_TIMEOUT_MS);
    } catch (err) {
      off(offReason(err), err);
      for (const p of batch) p.resolve({ geonames: null, jpPost: null });
      return;
    }
    const gnOn = rows.versions.some((v) => v.dataset === "geonames-postal");
    const jpOn = rows.versions.some((v) => v.dataset === "japanpost-roman");
    for (const p of batch) {
      const g = p.keys.geonames;
      if (g && !gnOn) off("geonames-postal not loaded");
      if (p.keys.jpPost && !jpOn) off("japanpost-roman not loaded");
      p.resolve({
        geonames:
          g && gnOn
            ? rows.geonames.filter(
                (r) => r.country === g.country && r.postcodeKey === g.postcodeKey,
              )
            : null,
        jpPost:
          p.keys.jpPost && jpOn ? rows.jpPost.filter((r) => r.postcode === p.keys.jpPost) : null,
      });
    }
  };

  return {
    queries: () => queries,
    lookup: (keys) =>
      new Promise<DatasetHits>((resolve) => {
        pending.push({ keys, resolve });
        if (!scheduled) {
          scheduled = true;
          setImmediate(() => {
            void flush();
          });
        }
      }),
  };
}
