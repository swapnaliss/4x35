// The committed accuracy report (M3-07, `.kiro/specs/accuracy-eval/` "Scoring and report"):
//   GET /api/v1/accuracy   public, no session (the report holds no personal data)
// It serves `evals/reports/accuracy.json` as `npm run eval:accuracy` wrote it, and the M3-08 load
// test's `timeToClear500Rows` from `evals/reports/load.json` when that file exists. The schema below
// mirrors `evals/accuracy/report.ts`; a committed report that does not parse is a server error, never
// a silently trimmed page. The files are read on each request: they change only on deploy, and a
// missing file is the page's empty or "not yet measured" state, not an error.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../app.js";
import { API_PREFIX, ProblemSchema } from "../identity/routes.js";

/** `evals/reports/` at the repository root: the same depth from `src/accuracy/` and `dist/accuracy/`. */
export const DEFAULT_REPORTS_DIR = fileURLToPath(
  new URL("../../../../evals/reports/", import.meta.url),
);

const RateSchema = z.object({
  count: z.number().int().nonnegative(),
  of: z.number().int().nonnegative(),
  /** Percentage to one decimal; null when `of` is 0. */
  pct: z.number().min(0).max(100).nullable(),
});

const MetricsShape = {
  n: z.number().int().nonnegative(),
  smallSample: z.boolean(),
  fieldExact: RateSchema,
  allMandatoryCorrect: RateSchema,
  autoApprovable: RateSchema,
  autoApprovablePrecision: RateSchema,
  invented: z.number().int().nonnegative(),
};

const FormResultSchema = z.object({
  form: z.string(),
  elements: z.array(z.string()),
  notScored: z.array(z.string()),
  total: z.object(MetricsShape),
  countries: z.array(
    z.object({ country: z.string(), notes: z.array(z.string()), ...MetricsShape }),
  ),
});

const BlockSchema = z.object({
  mode: z.enum(["deterministic", "llm-assisted"]),
  status: z.enum(["measured", "not-measured"]),
  labelledBy: z.array(z.string()),
  forms: z.array(FormResultSchema),
});

const SetReportSchema = z.object({
  id: z.enum(["hand-labelled", "synthetic"]),
  source: z.string(),
  version: z.string(),
  n: z.number().int().nonnegative(),
  countries: z.number().int().nonnegative(),
  reference: z.object({
    kind: z.string(),
    labelledBy: z.record(z.string(), z.number().int().nonnegative()),
    ownerReviewedSample: z.number().int().nonnegative().nullable(),
  }),
  invented: z.number().int().nonnegative(),
  deterministic: BlockSchema,
  llmAssisted: BlockSchema,
});

export const AccuracyReportSchema = z
  .object({
    schemaVersion: z.literal(1),
    commit: z.string(),
    commitDate: z.string(),
    checkedAgainst: z.array(z.string()),
    transformTable: z.string(),
    pipeline: z.object({ dataset: z.string(), llm: z.string() }),
    autoApprovableRule: z.string(),
    threshold: z.number().nullable(),
    smallSampleBelow: z.number().int().positive(),
    handLabelled: SetReportSchema,
    synthetic: SetReportSchema,
  })
  .openapi("AccuracyReport");

/** A report in a format this server does not know: only its version, so the page can say so. */
export const UnsupportedReportSchema = z
  .object({ schemaVersion: z.number().int() })
  .openapi("AccuracyReportUnsupported");

/** The M3-08 contract: `evals/reports/load.json` carries `timeToClear500Rows.seconds`. */
export const TimeToClearSchema = z
  .object({ seconds: z.number().positive() })
  .openapi("TimeToClear500Rows");

export const AccuracySchema = z
  .object({
    /** Null when no report is committed (the page's empty state). */
    report: z.union([AccuracyReportSchema, UnsupportedReportSchema]).nullable(),
    /** Null until M3-08 commits its load test (the page says "not yet measured"). */
    timeToClear500Rows: TimeToClearSchema.nullable(),
  })
  .openapi("Accuracy");

export type Accuracy = z.infer<typeof AccuracySchema>;

/** A file's JSON, or null when the file does not exist. Any other read or parse error throws. */
async function readJson(path: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  return JSON.parse(text) as unknown;
}

function parseReport(raw: unknown): Accuracy["report"] {
  const { schemaVersion } = UnsupportedReportSchema.parse(raw);
  return schemaVersion === 1 ? AccuracyReportSchema.parse(raw) : { schemaVersion };
}

/**
 * The response body. A present report is validated against the schema; `schemaVersion` is passed
 * through so the page can say it does not know a newer format instead of guessing.
 */
export async function accuracyFacts(dir: string = DEFAULT_REPORTS_DIR): Promise<Accuracy> {
  const report = await readJson(join(dir, "accuracy.json"));
  const load = await readJson(join(dir, "load.json"));
  const time =
    load === null
      ? null
      : z.object({ timeToClear500Rows: TimeToClearSchema.optional() }).parse(load)
          .timeToClear500Rows;
  return {
    report: report === null ? null : parseReport(report),
    timeToClear500Rows: time ? { seconds: time.seconds } : null,
  };
}

const accuracy = createRoute({
  method: "get",
  path: `${API_PREFIX}/accuracy`,
  operationId: "getAccuracyReport",
  summary: "The committed accuracy report for the public accuracy page",
  responses: {
    200: {
      description: "The report, or null when none is committed",
      content: { "application/json": { schema: AccuracySchema } },
    },
    // The app's error handler (M3-01 contract: every operation names its problem+json answer).
    500: {
      description: "Internal Server Error",
      content: { "application/problem+json": { schema: ProblemSchema } },
    },
  },
});

export interface AccuracyRouteOptions {
  /** Where `accuracy.json` and `load.json` live; tests point it at a fixture directory. */
  readonly reportsDir?: string;
}

export function registerAccuracyRoutes(
  app: OpenAPIHono<AppEnv>,
  options: AccuracyRouteOptions = {},
): void {
  app.openapi(accuracy, async (c) => {
    const body = await accuracyFacts(options.reportsDir);
    c.header("Cache-Control", "public, max-age=300");
    return c.json(body, 200);
  });
}
