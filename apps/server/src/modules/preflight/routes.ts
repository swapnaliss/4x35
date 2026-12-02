// Pre-flight API (M2-21, `.kiro/specs/preflight/design.md`). Reviewer or owner of the workspace, or
// an API token with the scope in the authz matrix (`records:read` to read, `records:edit` to start).
// Session POSTs need X-CSRF-Token; POSTs take an optional Idempotency-Key. Errors are problem+json.
// Results are "checked against <pack>@<version>": never a statement about what a bank will do.
//   POST /api/v1/workspaces/{id}/batches/{batchId}/preflight        start (or return the queued) job
//   GET  /api/v1/workspaces/{id}/batches/{batchId}/preflight-runs   file facts, packs, job, runs
//   GET  /api/v1/workspaces/{id}/preflight-runs/{runId}             one run with its results
import type { Database } from "@4x35/db";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../../app.js";
import { NO_SUCH_BATCH } from "../../batches/status.js";
import { API_PREFIX, json, problems } from "../../identity/routes.js";
import { problem } from "../../middleware/problem.js";
import { callerOf } from "../../workspaces/caller.js";
import { getPreflightRun, preflightOverview, startPreflight } from "./service.js";

export const NO_SUCH_RUN = "No such pre-flight run in this workspace.";

/** The detail of each refusal: a constant sentence, never request content. */
export const PREFLIGHT_REFUSAL_DETAIL = {
  wrong_kind: "Pre-flight checks a pain.001 payment file. This batch is not one.",
  not_parsed: "The payment file is still being read. Try again when it is parsed.",
  gone: "The payment file was deleted after 30 days. Upload it again to pre-flight it.",
  pack_unknown: "No such rule pack version. Choose a pack from the list.",
  version_not_in_pack:
    "This rule pack version does not cover the file's message version. Choose another pack.",
  no_transactions: "The payment file has no transactions with an address to check.",
} as const;
const refusalType = (r: string) => `https://4x35.dev/problems/preflight/${r}`;

const Params = z.object({ id: z.uuid(), batchId: z.uuid() });
const RunParams = z.object({ id: z.uuid(), runId: z.uuid() });
const PackRef = z.object({ id: z.string(), version: z.string(), ref: z.string() });

const JobSchema = z
  .object({
    id: z.uuid(),
    pack: PackRef,
    status: z.enum(["queued", "done", "failed"]),
    transactions: z.number().int(),
    transactionsDone: z.number().int(),
    chunks: z.number().int(),
    chunksDone: z.number().int(),
    runId: z.uuid().nullable(),
    failureReason: z.string().nullable(),
    createdAt: z.string(),
    finishedAt: z.string().nullable(),
  })
  .openapi("PreflightJob");

const CountsSchema = z.object({
  red: z.number().int(),
  amber: z.number().int(),
  green: z.number().int(),
});
const SummarySchema = z
  .object({
    jobId: z.uuid(),
    pack: z.string(),
    messageVersion: z.string(),
    signed: z.boolean(),
    afterBuilt: z.boolean(),
    transactions: z.number().int(),
    before: CountsSchema,
    after: CountsSchema,
    fixed: z.number().int(),
    remaining: z.number().int(),
    appliedParties: z.number().int(),
    links: z.object({
      runId: z.uuid().nullable(),
      masterBatchId: z.uuid().nullable(),
      matched: z.number().int(),
      ambiguous: z.number().int(),
      none: z.number().int(),
      open: z.number().int(),
    }),
    xsd: z.object({
      checked: z.boolean(),
      valid: z.boolean().nullable(),
      findings: z.number().int(),
    }),
    requestedBy: z.uuid().nullable(),
    startedAt: z.string(),
  })
  .openapi("PreflightSummary");

const RunSummary = z
  .object({ id: z.uuid(), pack: PackRef, at: z.string(), summary: SummarySchema })
  .openapi("PreflightRunSummary");

const FindingSchema = z.object({
  partyId: z.string(),
  role: z.string(),
  ruleId: z.string(),
  check: z.string().nullable(),
  severity: z.enum(["reject", "strip", "warn"]),
  messageKey: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number()])),
  element: z.string().nullable(),
  source: z.enum(["rule", "placement"]),
});
const StatusSchema = z.enum(["red", "amber", "green"]);
const TxSchema = z
  .object({
    txId: z.string(),
    pmtInfIndex: z.number().int(),
    txIndex: z.number().int(),
    endToEndId: z.string().nullable(),
    amount: z.string().nullable(),
    currency: z.string().nullable(),
    before: z.array(FindingSchema),
    after: z.array(FindingSchema),
    beforeStatus: StatusSchema,
    status: StatusSchema,
    parties: z.array(
      z.object({
        partyId: z.string(),
        role: z.string(),
        link: z.enum([
          "applied",
          "not_approved",
          "not_applied",
          "ambiguous",
          "none",
          "kept_original",
          "unlinked",
        ]),
        masterRecordId: z.string().nullable(),
        notAppliedReason: z.string().nullable(),
        placed: z.array(z.object({ element: z.string(), value: z.string() })).nullable(),
      }),
    ),
  })
  .openapi("PreflightTransaction");
const ResultsSchema = z
  .object({
    transactions: z.array(TxSchema),
    parties: z.record(
      z.string(),
      z.object({
        role: z.string(),
        name: z.string().nullable(),
        country: z.string().nullable(),
        beforeXml: z.string(),
        afterXml: z.string().nullable(),
      }),
    ),
    xsd: z.object({
      checked: z.boolean(),
      valid: z.boolean().nullable(),
      findings: z.array(
        z.object({
          code: z.string(),
          severity: z.enum(["reject", "warn"]),
          detail: z.string().nullable(),
          partyId: z.string().nullable(),
        }),
      ),
    }),
  })
  .openapi("PreflightResults");

const PackSchema = z
  .object({
    id: z.string(),
    version: z.string(),
    ref: z.string(),
    title: z.string(),
    effectiveFrom: z.string().nullable(),
    sources: z.array(z.object({ title: z.string(), url: z.string(), retrieved: z.string() })),
  })
  .openapi("PreflightPack");

const OverviewSchema = z
  .object({
    batch: z.object({
      id: z.uuid(),
      fileName: z.string().nullable(),
      format: z.string(),
      status: z.string(),
      messageVersion: z.string().nullable(),
      signed: z.boolean(),
      transactions: z.number().int(),
      parties: z.number().int(),
      packRef: z.string(),
    }),
    packs: z.array(PackSchema),
    job: JobSchema.nullable(),
    runs: z.array(RunSummary),
  })
  .openapi("PreflightOverview");
const RunResponseSchema = z.object({
  run: RunSummary.extend({ batchId: z.uuid(), results: ResultsSchema }),
});

const StartBody = z.object({ packId: z.string().min(1), packVersion: z.string().min(1) }).strict();

const startRoute = createRoute({
  method: "post",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/preflight`,
  operationId: "startPreflight",
  summary: "Pre-flight a pain.001 payment file against one rule pack version",
  description:
    'Checks every transaction against the pack as uploaded (before) and with the approved or edited master-list addresses of linked parties applied (after), in the background. A queued job for the same batch and pack answers 200. Each run is a new, immutable row. Results say "checked against <pack>@<version>".',
  request: { params: Params, body: json(StartBody) },
  responses: {
    200: {
      description: "A pre-flight for this batch and pack is already queued",
      content: { "application/json": { schema: z.object({ job: JobSchema }) } },
    },
    202: {
      description: "Pre-flight started; its chunk jobs are queued",
      content: { "application/json": { schema: z.object({ job: JobSchema }) } },
    },
    ...problems(400, 401, 403, 404, 409, 410, 422),
  },
});

const overviewRoute = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/preflight-runs`,
  operationId: "listPreflightRuns",
  summary: "The payment file's facts, the packs on offer, the newest pre-flight job and its runs",
  request: { params: Params },
  responses: {
    200: {
      description: "Runs newest first; `job` is null before the first pre-flight",
      content: {
        "application/json": {
          schema: OverviewSchema,
        },
      },
    },
    ...problems(400, 401, 403, 404),
  },
});

const runRoute = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/preflight-runs/{runId}`,
  operationId: "getPreflightRun",
  summary: "One pre-flight run with its per-transaction results",
  request: { params: RunParams },
  responses: {
    200: {
      description: "The run (immutable)",
      content: {
        "application/json": {
          schema: RunResponseSchema,
        },
      },
    },
    ...problems(400, 401, 403, 404),
  },
});

export function registerPreflightRoutes(app: OpenAPIHono<AppEnv>, deps: { db: Database }): void {
  app.openapi(startRoute, async (c) => {
    const caller = callerOf(c);
    const { batchId } = c.req.valid("param");
    const { packId, packVersion } = c.req.valid("json");
    const out = await startPreflight(deps.db, caller, batchId, {
      id: packId,
      version: packVersion,
    });
    switch (out.kind) {
      case "missing":
        return problem(c, 404, NO_SUCH_BATCH);
      case "not_parsed":
        return problem(c, 409, PREFLIGHT_REFUSAL_DETAIL.not_parsed, {}, refusalType("not_parsed"));
      case "gone":
        return problem(c, 410, PREFLIGHT_REFUSAL_DETAIL.gone, {}, refusalType("gone"));
      case "wrong_kind":
      case "pack_unknown":
      case "version_not_in_pack":
      case "no_transactions":
        return problem(c, 422, PREFLIGHT_REFUSAL_DETAIL[out.kind], {}, refusalType(out.kind));
      case "ok":
        return out.created ? c.json({ job: out.job }, 202) : c.json({ job: out.job }, 200);
    }
  });

  app.openapi(overviewRoute, async (c) => {
    const caller = callerOf(c);
    const { batchId } = c.req.valid("param");
    const out = await preflightOverview(deps.db, caller, batchId);
    if (out.kind === "missing") return problem(c, 404, NO_SUCH_BATCH);
    return c.json(OverviewSchema.parse(out.overview), 200);
  });

  app.openapi(runRoute, async (c) => {
    const caller = callerOf(c);
    const { runId } = c.req.valid("param");
    const out = await getPreflightRun(deps.db, caller, runId);
    if (out.kind === "missing") return problem(c, 404, NO_SUCH_RUN);
    return c.json(RunResponseSchema.parse({ run: out.run }), 200);
  });
}
