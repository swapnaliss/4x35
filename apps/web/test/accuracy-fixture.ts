// The replayed `GET /api/v1/accuracy` body (M3-07): the committed report, read from disk on every
// call, so the page tests always run against the real `evals/reports/accuracy.json` and never a copy.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Accuracy, AccuracyReport } from "../src/lib/api";

const REPORT = join(import.meta.dirname, "..", "..", "..", "evals", "reports", "accuracy.json");

/** The committed report, parsed fresh (tests may change their copy). */
export function committedReport(): AccuracyReport {
  return JSON.parse(readFileSync(REPORT, "utf8")) as AccuracyReport;
}

/** The response body the server sends for the committed report, before M3-08 measures time. */
export function accuracyResponse(): Accuracy {
  return { report: committedReport(), timeToClear500Rows: null };
}
