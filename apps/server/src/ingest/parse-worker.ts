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
// M2-03: the same worker runs the pure pain.001 check (`./pain001.ts`, `readPain001`) for
// `format: "pain001"` jobs. M2-04: and the pure MT101 check (`./mt101.ts`, `checkMt101`: messages,
// fields 50a/59a, ≤ 20,000 parties) for `format: "mt101"` jobs. M2-02: and the pure XLSX check
// (`./xlsx.ts`, `parseXlsx`: the default sheet, ≤ 20,000 data rows) for `format: "xlsx"` jobs.
// The same file is the worker's entry. It imports Node built-ins only and loads the CSV module by a
// dynamic import with its own extension, so it runs as built JavaScript (dist) and as TypeScript
// source under Node's type stripping (tests).
import { extname } from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import type { CsvCheck } from "./csv.js";
import type { Mt101Check } from "./mt101.js";
import type { Pain001Check } from "./pain001.js";
import type { XlsxCheck } from "./xlsx.js";

type Mt101Eol = Extract<Mt101Check, { ok: true }>["eol"];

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

/** The upload's pain.001 verdict: the check without the records (only their count crosses back). */
export type Pain001Verdict =
  | {
      readonly ok: true;
      readonly eol: Extract<Pain001Check, { ok: true }>["eol"];
      readonly parties: number;
    }
  | { readonly ok: false; readonly reason: string };

/** The MT101 upload's verdict: the EOL and the party count (the parties stay in the worker). */
export type Mt101Verdict =
  | { readonly ok: true; readonly eol: Mt101Eol; readonly rows: number }
  | { readonly ok: false; readonly reason: string; readonly eol?: Mt101Eol };

/** The XLSX upload's verdict: the sheet read and its data row count (the table stays in the worker). */
export type XlsxVerdict =
  | { readonly ok: true; readonly sheet: string; readonly rows: number }
  | { readonly ok: false; readonly reason: string };

/**
 * The mapping screen's preview (M2-05): headers, the first rows' cells and the row count of a CSV
 * or of one XLSX sheet (with the workbook's sheet names). Only these cross back from the worker.
 */
export type TablePreview =
  | {
      readonly ok: true;
      readonly headers: readonly string[];
      readonly rows: readonly (readonly string[])[];
      readonly rowCount: number;
      readonly sheets?: readonly string[];
      readonly sheet?: string;
    }
  | { readonly ok: false; readonly reason: string };

/** Rows a preview carries back (detection reads 50; the screen shows 5). */
export const PREVIEW_ROWS = 50;

type Mode = "check" | "parse" | "preview";
type Format = "csv" | "pain001" | "mt101" | "xlsx";
interface Job {
  readonly format: Format;
  readonly mode: Mode;
  readonly bytes: Uint8Array;
  /** XLSX only: the sheet to read instead of the default one (M2-05). */
  readonly sheet?: string;
}

// ---- worker side ----------------------------------------------------------------------------------

async function runInWorker(
  job: Job,
): Promise<
  | CsvCheck
  | CsvVerdict
  | Pain001Check
  | Pain001Verdict
  | Mt101Check
  | Mt101Verdict
  | XlsxCheck
  | XlsxVerdict
  | TablePreview
> {
  const ext = extname(new URL(import.meta.url).pathname) || ".js";
  if (job.format === "xlsx") {
    const xlsx = (await import(
      new URL(`./xlsx${ext}`, import.meta.url).href
    )) as typeof import("./xlsx.js");
    const check = xlsx.checkXlsx(job.bytes, job.sheet);
    if (job.mode === "parse") return check;
    if (job.mode === "preview") {
      if (!check.ok) return { ok: false, reason: check.reason };
      return {
        ok: true,
        headers: check.table.headers,
        rows: check.table.rows.slice(0, PREVIEW_ROWS).map((r) => r.cells),
        rowCount: check.table.rows.length,
        sheets: check.sheets,
        sheet: check.table.sheet,
      };
    }
    return check.ok
      ? { ok: true, sheet: check.table.sheet, rows: check.table.rows.length }
      : { ok: false, reason: check.reason };
  }
  if (job.format === "mt101") {
    const mt = (await import(
      new URL(`./mt101${ext}`, import.meta.url).href
    )) as typeof import("./mt101.js");
    const check = mt.checkMt101(job.bytes);
    if (job.mode === "parse") return check;
    return check.ok
      ? { ok: true, eol: check.eol, rows: check.parties.length }
      : { ok: false, reason: check.reason, ...(check.eol ? { eol: check.eol } : {}) };
  }
  if (job.format === "pain001") {
    const xml = (await import(
      new URL(`./pain001${ext}`, import.meta.url).href
    )) as typeof import("./pain001.js");
    const check = xml.checkPain001(job.bytes);
    if (job.mode === "parse" || !check.ok) return check;
    return { ok: true, eol: check.eol, parties: check.records.length };
  }
  const csv = (await import(
    new URL(`./csv${ext}`, import.meta.url).href
  )) as typeof import("./csv.js");
  const check = csv.checkCsv(job.bytes);
  if (job.mode === "parse") return check;
  if (job.mode === "preview") {
    if (!check.ok) return { ok: false, reason: check.reason };
    return {
      ok: true,
      headers: check.table.headers,
      rows: check.table.rows.slice(0, PREVIEW_ROWS).map((r) => r.cells),
      rowCount: check.table.rows.length,
    };
  }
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
  return enqueue<CsvVerdict>({ format: "csv", mode: "check", bytes });
}

/** The MT101 upload's check in a resource-limited worker; never rejects. */
export async function checkMt101InWorker(bytes: Uint8Array): Promise<Mt101Verdict> {
  return enqueue<Mt101Verdict>({ format: "mt101", mode: "check", bytes });
}

/** The MT101 parse job's check and parties in a resource-limited worker; never rejects. */
export async function parseMt101InWorker(bytes: Uint8Array): Promise<Mt101Check> {
  const r = await enqueue<Mt101Check>({ format: "mt101", mode: "parse", bytes });
  if (r.ok) return r;
  return "findings" in r ? r : { ok: false, reason: r.reason, findings: [] };
}

/** The parse job's check and table in a resource-limited worker; never rejects. */
export async function parseCsvInWorker(bytes: Uint8Array): Promise<CsvCheck> {
  const r = await enqueue<CsvCheck>({ format: "csv", mode: "parse", bytes });
  if (r.ok) return r;
  return "findings" in r ? r : { ok: false, reason: r.reason, findings: [] };
}

/** The XLSX upload's check in a resource-limited worker; never rejects. */
export async function checkXlsxInWorker(bytes: Uint8Array): Promise<XlsxVerdict> {
  return enqueue<XlsxVerdict>({ format: "xlsx", mode: "check", bytes });
}

/**
 * The XLSX parse job's check and table in a resource-limited worker (the default sheet, or the one
 * a confirmed mapping chose); never rejects.
 */
export async function parseXlsxInWorker(bytes: Uint8Array, sheet?: string): Promise<XlsxCheck> {
  const r = await enqueue<XlsxCheck>({
    format: "xlsx",
    mode: "parse",
    bytes,
    ...(sheet === undefined ? {} : { sheet }),
  });
  if (r.ok) return r;
  return "findings" in r ? r : { ok: false, reason: r.reason, findings: [] };
}

/** The pain.001 upload's check in a resource-limited worker; never rejects. */
export async function checkPain001InWorker(bytes: Uint8Array): Promise<Pain001Verdict> {
  return enqueue<Pain001Verdict>({ format: "pain001", mode: "check", bytes });
}

/** The pain.001 parse job's check and Record values in a resource-limited worker; never rejects. */
export async function parsePain001InWorker(bytes: Uint8Array): Promise<Pain001Check> {
  return enqueue<Pain001Check>({ format: "pain001", mode: "parse", bytes });
}

/** The mapping screen's preview of a CSV or an XLSX sheet in a resource-limited worker (M2-05). */
export async function previewTableInWorker(
  bytes: Uint8Array,
  format: "csv" | "xlsx",
  sheet?: string,
): Promise<TablePreview> {
  const r = await enqueue<TablePreview>({
    format,
    mode: "preview",
    bytes,
    ...(sheet === undefined ? {} : { sheet }),
  });
  return r.ok ? r : { ok: false, reason: r.reason };
}
