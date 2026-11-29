// Export routes (M1-07).
//   POST /api/v1/workspaces/{id}/batches/{batchId}/exports              reviewer → 201 both artefacts
//   GET  /api/v1/workspaces/{id}/batches/{batchId}/exports/{exportId}   reviewer → the bytes
import { type Database, forWorkspace, withTx } from "@4x35/db";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../app.js";
import { BatchParams, NO_SUCH_BATCH } from "../batches/status.js";
import { API_PREFIX, problems } from "../identity/routes.js";
import { problem } from "../middleware/problem.js";
import { callerOf } from "../workspaces/caller.js";
import { createExports, EXPORT_KINDS, EXPORTABLE_STATES } from "./build.js";

const ExportSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(EXPORT_KINDS),
    sha256: z.string(),
    size: z.number().int(),
    at: z.string(),
  })
  .openapi("Export");

const create = createRoute({
  method: "post",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/exports`,
  summary: "Export the original file (unchanged) and the findings CSV",
  request: { params: BatchParams },
  responses: {
    201: {
      description: "Both artefacts, stored as new exports",
      content: { "application/json": { schema: z.object({ exports: z.array(ExportSchema) }) } },
    },
    ...problems(401, 403, 404, 409),
  },
});

const download = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/exports/{exportId}`,
  summary: "Download one export's bytes",
  request: { params: BatchParams.extend({ exportId: z.uuid() }) },
  responses: {
    200: {
      description: "The artefact",
      content: { "text/csv": { schema: z.string().openapi({ format: "binary" }) } },
    },
    ...problems(401, 403, 404),
  },
});

export const NOT_READY = "The batch is still being checked. Export opens when the report is ready.";

const fileName = (batchId: string, kind: string) => `4x35-${batchId.slice(0, 8)}-${kind}.csv`;

export function registerExportRoutes(app: OpenAPIHono<AppEnv>, deps: { db: Database }): void {
  app.openapi(create, async (c) => {
    const { workspaceId, userId } = callerOf(c);
    const { batchId } = c.req.valid("param");
    const r = await withTx(deps.db, async (tx) => {
      const batch = await forWorkspace({ workspaceId }, tx).batches.get(batchId);
      if (!batch) return "missing" as const;
      if (!EXPORTABLE_STATES.includes(batch.status)) return "not_ready" as const;
      return createExports(tx, workspaceId, batch, userId);
    });
    if (r === "missing") return problem(c, 404, NO_SUCH_BATCH);
    if (r === "not_ready") return problem(c, 409, NOT_READY);
    return c.json(
      {
        exports: r.map((e) => ({
          id: e.id,
          kind: e.kind as (typeof EXPORT_KINDS)[number],
          sha256: e.sha256,
          size: e.bytes.byteLength,
          at: e.at.toISOString(),
        })),
      },
      201,
    );
  });

  app.openapi(download, async (c) => {
    const { workspaceId } = callerOf(c);
    const { batchId, exportId } = c.req.valid("param");
    const e = await forWorkspace({ workspaceId }, deps.db).exports.get(exportId);
    if (!e || e.batchId !== batchId) return problem(c, 404, "No such export in this batch.");
    return c.body(new Uint8Array(e.bytes), 200, {
      "content-type": e.kind === "findings-csv" ? "text/csv; charset=utf-8" : "text/csv",
      "content-disposition": `attachment; filename="${fileName(batchId, e.kind)}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
  });
}
