// Owner-only dead letters (M1-08 scope 7): the jobs of this workspace's batches that pg-boss moved to
// a `<kind>.dlq` queue after their last attempt failed (M1-04, M1-05 `listDeadLetters`). Kind, job
// id, batch id, attempts and error class only: never the payload, never the error message.
//   GET /api/v1/workspaces/{id}/admin/dead-letters?limit=1..1000   owner
import { type Database, forWorkspace, withTx } from "@4x35/db";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../app.js";
import { API_PREFIX, problems } from "../identity/routes.js";
import { listDeadLetters } from "../obs/dead-letters.js";
import { callerOf } from "../workspaces/caller.js";

const DeadLetterSchema = z
  .object({
    kind: z.string(),
    jobId: z.string(),
    batchId: z.uuid().nullable(),
    attempts: z.number().int(),
    errorClass: z.string(),
    deadAt: z.string(),
  })
  .openapi("DeadLetter");

const route = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/admin/dead-letters`,
  operationId: "listDeadLetters",
  summary: "Dead-lettered jobs of this workspace's batches, newest first (owner)",
  request: {
    params: z.object({ id: z.uuid() }),
    query: z.object({ limit: z.coerce.number().int().min(1).max(1000).optional() }),
  },
  responses: {
    200: {
      description: "Dead letters",
      content: {
        "application/json": { schema: z.object({ deadLetters: z.array(DeadLetterSchema) }) },
      },
    },
    ...problems(400, 401, 403, 404),
  },
});

export function registerDeadLetterRoutes(app: OpenAPIHono<AppEnv>, deps: { db: Database }): void {
  app.openapi(route, async (c) => {
    const { workspaceId } = callerOf(c);
    const { limit } = c.req.valid("query");
    const list = await withTx(deps.db, async (tx) => {
      const batchIds = await forWorkspace({ workspaceId }, tx).batches.listIds();
      return listDeadLetters(tx, { limit: limit ?? 100, batchIds });
    });
    return c.json(
      {
        deadLetters: list.map((d) => ({
          kind: d.kind,
          jobId: d.jobId,
          batchId: d.batchId,
          attempts: d.attempts,
          errorClass: d.errorClass,
          deadAt: d.deadAt.toISOString(),
        })),
      },
      200,
    );
  });
}
