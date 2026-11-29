// Parsing off the event loop (M1-08 scope 4, `.kiro/specs/security-baseline/`). An uploaded file is
// checked and parsed inside a `worker_threads` Worker with V8 heap limits and a wall-clock timeout,
// so a hostile or pathological file can neither block the API nor exhaust the process's memory:
//   resourceLimits   maxOldGenerationSizeMb 256, maxYoungGenerationSizeMb 32
//   timeout          30 s, then `worker.terminate()`
//   concurrency      one parse at a time per process (FIFO)
// These are the M0-09 measured values (docs/evidence/load-spike.md §5, BL-01 7137512027), inside the
// ticket's 512 MB / 60 s. A timed-out check or parse resolves `parse.timeout`, a crashed or
// out-of-memory one `parse.crashed`; the process keeps serving either way.
//
// The worker runs M2-01's pure `checkCsv` (`./csv.ts`: detect, decode, parse, ≤ 20,000 data rows):
// the upload route asks for the verdict only (`check`), the parse job for the table too (`parse`).
// The same file is the worker's entry. It imports Node built-ins only and loads the CSV module by a
// dynamic import with its own extension, so it runs as built JavaScript (dist) and as TypeScript
// source under Node's type stripping (tests).
import { extname } from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import type { CsvCheck } from "./csv.js";

export const PARSE_LIMITS = Object.freeze({
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 32,
  timeoutMs: 30_000,
});

export interface ParseLimits {
  readonly maxOldGenerationSizeMb: number;
  readonly maxYoungGenerationSizeMb: number;
  readonly timeoutMs: number;
}

export const PARSE_FAILURES = {
  timeout: "parse.timeout",
  crashed: "parse.crashed",
} as const;

type CsvFormatOf = Extract<CsvCheck, { ok: true }>["format"];

/** The upload's verdict: the check without the table (only its row count crosses back). */
export type CsvVerdict =
  | { readonly ok: true; readonly format: CsvFormatOf; readonly rows: number }
  | { readonly ok: false; readonly format?: CsvFormatOf; readonly reason: string };

type Mode = "check" | "parse";
interface Job {
  readonly mode: Mode;
  readonly bytes: Uint8Array;
}

// ---- worker side ----------------------------------------------------------------------------------

async function runInWorker(job: Job): Promise<CsvCheck | CsvVerdict> {
  const ext = extname(new URL(import.meta.url).pathname) || ".js";
  const csv = (await import(
    new URL(`./csv${ext}`, import.meta.url).href
  )) as typeof import("./csv.js");
  const check = csv.checkCsv(job.bytes);
  if (job.mode === "parse") return check;
  if (!check.ok) {
    return { ok: false, reason: check.reason, ...(check.format ? { format: check.format } : {}) };
  }
  return { ok: true, format: check.format, rows: check.table.rows.length };
}

if (!isMainThread && parentPort && (workerData as { parseJob?: Job } | null)?.parseJob) {
  const port = parentPort;
  runInWorker((workerData as { parseJob: Job }).parseJob).then(
    (outcome) => port.postMessage(outcome),
    // The class only: an error message can quote the file.
    () => port.postMessage({ ok: false, reason: PARSE_FAILURES.crashed }),
  );
}

// ---- host side ------------------------------------------------------------------------------------

let limits: ParseLimits = PARSE_LIMITS;

/** Test seam: replaces the limits; returns a function that restores the previous ones. */
export function configureParseWorker(next: Partial<ParseLimits>): () => void {
  const previous = limits;
  limits = { ...limits, ...next };
  return () => {
    limits = previous;
  };
}

/** The FIFO: each parse starts after the previous one settled. */
let tail: Promise<unknown> = Promise.resolve();
let running = 0;

/** Parses currently running in a worker (0 or 1). */
export function parsesRunning(): number {
  return running;
}

type Failure = { readonly ok: false; readonly reason: string };

function spawn<T>(job: Job, l: ParseLimits): Promise<T | Failure> {
  return new Promise<T | Failure>((resolve) => {
    let settled = false;
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { parseJob: job },
      resourceLimits: {
        maxOldGenerationSizeMb: l.maxOldGenerationSizeMb,
        maxYoungGenerationSizeMb: l.maxYoungGenerationSizeMb,
      },
      stdout: true,
      stderr: true,
    });
    const finish = (outcome: T | Failure) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(outcome);
    };
    const timer = setTimeout(
      () => finish({ ok: false, reason: PARSE_FAILURES.timeout }),
      l.timeoutMs,
    );
    worker.once("message", (m: T) => finish(m));
    worker.once("error", () => finish({ ok: false, reason: PARSE_FAILURES.crashed }));
    worker.once("exit", () => finish({ ok: false, reason: PARSE_FAILURES.crashed }));
  });
}

function enqueue<T>(job: Job): Promise<T | Failure> {
  const run = tail.then(async () => {
    running += 1;
    try {
      return await spawn<T>(job, limits);
    } finally {
      running -= 1;
    }
  });
  tail = run.catch(() => undefined);
  return run;
}

/** The upload's check in a resource-limited worker; never rejects. */
export async function checkCsvInWorker(bytes: Uint8Array): Promise<CsvVerdict> {
  return enqueue<CsvVerdict>({ mode: "check", bytes });
}

/** The parse job's check and table in a resource-limited worker; never rejects. */
export async function parseCsvInWorker(bytes: Uint8Array): Promise<CsvCheck> {
  const r = await enqueue<CsvCheck>({ mode: "parse", bytes });
  if (r.ok) return r;
  return "findings" in r ? r : { ok: false, reason: r.reason, findings: [] };
}
