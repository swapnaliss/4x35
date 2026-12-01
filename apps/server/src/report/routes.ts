// Health report route (M1-07).
//   GET /api/v1/workspaces/{id}/batches/{batchId}/report   reviewer
import { type Database, forWorkspace } from "@4x35/db";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../app.js";
import { BatchParams, NO_SUCH_BATCH } from "../batches/status.js";
import { API_PREFIX, problems } from "../identity/routes.js";
import { problem } from "../middleware/problem.js";
import { callerOf } from "../workspaces/caller.js";
import { buildHealthReport } from "./build.js";

const Count = z.number().int();

export const HealthReportSchema = z
  .object({
    batchId: z.uuid(),
    status: z.string(),
    form: z.enum(["structured", "hybrid"]),
    pack: z.object({
      id: z.string(),
      version: z.string(),
      ref: z.string(),
      description: z.string(),
    }),
    checkedAgainst: z.string(),
    complete: z.boolean(),
    totals: z.object({ records: Count, checked: Count, pass: Count, fail: Count }),
    byCountry: z.array(
      z.object({ country: z.string().nullable(), records: Count, pass: Count, fail: Count }),
    ),
    byCheck: z.array(z.object({ ruleId: z.string(), description: z.string(), records: Count })),
  })
  .openapi("HealthReport");

const report = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/report`,
  operationId: "getHealthReport",
  summary: "Health report: the batch checked against core-minimal@0.1.0",
  request: { params: BatchParams },
  responses: {
    200: {
      description: "Report",
      content: { "application/json": { schema: HealthReportSchema } },
    },
    ...problems(401, 403, 404),
  },
});

export function registerReportRoutes(app: OpenAPIHono<AppEnv>, deps: { db: Database }): void {
  app.openapi(report, async (c) => {
    const { workspaceId } = callerOf(c);
    const { batchId } = c.req.valid("param");
    const batch = await forWorkspace({ workspaceId }, deps.db).batches.getSummary(batchId);
    if (!batch) return problem(c, 404, NO_SUCH_BATCH);
    return c.json(await buildHealthReport(deps.db, workspaceId, batch), 200);
  });
}
