// Batch status (M1-07): the endpoint the web app polls every 2 s while a batch is active.
//   GET /api/v1/workspaces/{id}/batches/{batchId}/status   reviewer
// `getBatchProgress(tx, workspaceId, batchId)` looks the batch up through the workspace-scoped
// repository and returns undefined for a batch of another workspace (BL-01 7190153753): 404, and no
// count of that batch is ever read.
import { RECORD_STATES } from "@4x35/core";
import { type Database, forWorkspace, withTx } from "@4x35/db";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../app.js";
import { API_PREFIX, problems } from "../identity/routes.js";
import { getBatchProgress } from "../jobs/progress.js";
import { problem } from "../middleware/problem.js";
import { callerOf } from "../workspaces/caller.js";
import { BatchSchema, batchJson } from "./schema.js";

export const BatchParams = z.object({ id: z.uuid(), batchId: z.uuid() });

const ProgressSchema = z
  .object({
    records: z.object(
      Object.fromEntries(RECORD_STATES.map((s) => [s, z.number().int()])) as Record<
        (typeof RECORD_STATES)[number],
        z.ZodNumber
      >,
    ),
    jobs: z.object({
      queued: z.number().int(),
      active: z.number().int(),
      failed: z.number().int(),
      dead: z.number().int(),
    }),
  })
  .openapi("BatchProgress");

const status = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/status`,
  operationId: "getBatchStatus",
  summary: "Batch state, record counts by status and job counts",
  request: { params: BatchParams },
  responses: {
    200: {
      description: "Status",
      content: {
        "application/json": {
          schema: z.object({ batch: BatchSchema, progress: ProgressSchema }),
        },
      },
    },
    ...problems(401, 403, 404),
  },
});

export const NO_SUCH_BATCH = "No such batch in this workspace.";

export function registerStatusRoute(app: OpenAPIHono<AppEnv>, deps: { db: Database }): void {
  app.openapi(status, async (c) => {
    const { workspaceId } = callerOf(c);
    const { batchId } = c.req.valid("param");
    const r = await withTx(deps.db, async (tx) => {
      const progress = await getBatchProgress(tx, workspaceId, batchId);
      if (!progress) return undefined;
      const batch = await forWorkspace({ workspaceId }, tx).batches.getSummary(batchId);
      if (!batch) return undefined;
      return { batch: batchJson(batch), progress };
    });
    if (!r) return problem(c, 404, NO_SUCH_BATCH);
    const { records, jobs } = r.progress;
    return c.json({ batch: r.batch, progress: { records, jobs } }, 200);
  });
}
