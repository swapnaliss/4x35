/**
 * Log-content checks for tests that prove no address text reaches the logs (M2-14 AC 10).
 *
 * Each JSON log line is parsed, and only the values of content-bearing fields are searched. A
 * closed list of known non-content fields is skipped: the timestamp, the level, ids, durations and
 * counts. Searching the raw line instead let an address token such as the building number `962`
 * match the milliseconds of `"time":"…T03:36:59.962Z"` (BL-01 7334212311). Short and numeric tokens
 * are still searched in every other field, and a line that is not JSON is searched whole.
 */

/** Field names that never carry content, at any depth. */
export const NON_CONTENT_FIELDS: ReadonlySet<string> = new Set([
  "time",
  "level",
  "pid",
  "hostname",
  "requestId",
  "correlationId",
  "workspaceId",
  "batchId",
  "jobId",
  "recordId",
  "latencyMs",
  "durationMs",
  "inputTokens",
  "outputTokens",
  "costUsd",
  "cacheHit",
  "labels",
  "count",
]);

/** The values of a log line's content-bearing fields, as strings. */
export function contentValues(line: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return [line];
  }
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") out.push(v);
    else if (typeof v === "number" || typeof v === "boolean") out.push(String(v));
    else if (Array.isArray(v)) for (const x of v) walk(x);
    else if (typeof v === "object" && v !== null) {
      for (const [k, x] of Object.entries(v)) if (!NON_CONTENT_FIELDS.has(k)) walk(x);
    }
  };
  walk(parsed);
  return out;
}

/** Whether any log line holds `needle` in a content-bearing field. */
export function logsContain(lines: readonly string[], needle: string): boolean {
  return lines
    .flatMap((chunk) => chunk.split("\n"))
    .filter((l) => l.trim().length > 0)
    .some((l) => contentValues(l).some((v) => v.includes(needle)));
}
