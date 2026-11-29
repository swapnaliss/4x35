// Ingest routes (M1-07): upload a CSV into a new batch, and list the workspace's batches.
//   POST /api/v1/workspaces/{id}/batches   reviewer   multipart `file` (+ optional `form`)
//   GET  /api/v1/workspaces/{id}/batches   reviewer
import { TARGET_FORMS, type TargetForm } from "@4x35/core";
import { type Database, forWorkspace } from "@4x35/db";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../app.js";
import { BatchSchema, batchJson, batchRowJson } from "../batches/schema.js";
import { API_PREFIX, problems } from "../identity/routes.js";
import { problem, problemBody } from "../middleware/problem.js";
import { callerOf } from "../workspaces/caller.js";
import { detailOf, MAX_UPLOAD_BYTES } from "./csv.js";
import { ingestUpload } from "./upload.js";

const Params = z.object({ id: z.uuid() });

/** RFC 9457 problem with the failed batch's id and reason code (M2-01). */
const RejectedProblem = z.object({
  type: z.literal("about:blank"),
  title: z.string(),
  status: z.literal(422),
  detail: z.string(),
  batchId: z.uuid(),
  reason: z.string(),
});

const upload = createRoute({
  method: "post",
  path: `${API_PREFIX}/workspaces/{id}/batches`,
  summary:
    "Upload a CSV (≤ 10 MB, ≤ 20,000 data rows; UTF-8, UTF-16 with BOM, Windows-1252, ISO-8859-1 or Shift_JIS) as a new batch, checked against core-minimal@0.1.0",
  request: {
    params: Params,
    body: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: z.object({
            file: z.any().openapi({ type: "string", format: "binary" }),
            form: z.enum(TARGET_FORMS).optional(),
          }),
        },
      },
    },
  },
  responses: {
    201: {
      description: "New batch; the parse job is queued",
      content: { "application/json": { schema: z.object({ batch: BatchSchema }) } },
    },
    200: {
      description: "The same file, pack and form was uploaded before: the existing batch",
      content: {
        "application/json": {
          schema: z.object({ batch: BatchSchema, duplicate: z.literal(true) }),
        },
      },
    },
    ...problems(400, 401, 403, 404, 413, 415),
    422: {
      description:
        "The CSV check rejected the file (decode error, ambiguous format, NUL, more than 20,000 data rows): the batch was written and is `failed`",
      content: { "application/problem+json": { schema: RejectedProblem } },
    },
  },
});

const list = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/batches`,
  summary: "The workspace's batches, newest first",
  request: { params: Params },
  responses: {
    200: {
      description: "Batches",
      content: { "application/json": { schema: z.object({ batches: z.array(BatchSchema) }) } },
    },
    ...problems(401, 403, 404),
  },
});

export function registerIngestRoutes(app: OpenAPIHono<AppEnv>, deps: { db: Database }): void {
  const { db } = deps;

  app.openapi(
    upload,
    async (c) => {
      const { workspaceId, userId } = callerOf(c);
      const declared = Number(c.req.header("content-length") ?? "0");
      if (declared > MAX_UPLOAD_BYTES + 64 * 1024) {
        return problem(c, 413, "The file is larger than 10 MB.");
      }
      const contentType = c.req.header("content-type") ?? "";
      if (!contentType.startsWith("multipart/form-data")) {
        return problem(c, 415, "Send the file as multipart/form-data in the field `file`.");
      }
      const body = await c.req.parseBody();
      const file = body.file;
      if (!(file instanceof File)) return problem(c, 400, "Attach the CSV in the field `file`.");
      if (file.size > MAX_UPLOAD_BYTES) return problem(c, 413, "The file is larger than 10 MB.");
      const formField = body.form;
      if (formField !== undefined && !TARGET_FORMS.includes(formField as TargetForm)) {
        return problem(c, 400, "`form` is structured or hybrid.");
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength === 0) return problem(c, 400, "The file is empty.");
      const form = (formField as TargetForm | undefined) ?? "hybrid";
      // The name is stored as sent (never shortened); one Postgres text cannot hold, or a name
      // longer than any file system allows, is refused rather than altered.
      const fileName = file.name === "" ? null : file.name;
      if (
        fileName !== null &&
        (fileName.length > 1024 || !fileName.isWellFormed() || fileName.includes("\u0000"))
      ) {
        return problem(
          c,
          400,
          "The file name cannot be stored. Rename the file and upload it again.",
        );
      }
      const r = await ingestUpload(db, { workspaceId, userId, bytes, form, fileName });
      if (r.rejected !== undefined) {
        const body = {
          type: "about:blank" as const,
          title: problemBody(422).title,
          status: 422 as const,
          detail: detailOf(r.rejected),
          batchId: r.batch.id,
          reason: r.rejected,
        };
        return c.json(body, 422, { "content-type": "application/problem+json" });
      }
      const count = r.created
        ? 0
        : (await forWorkspace({ workspaceId }, db).records.countByStatus(r.batch.id)).reduce(
            (n, s) => n + s.n,
            0,
          );
      const batch = batchRowJson(r.batch, count);
      return r.created ? c.json({ batch }, 201) : c.json({ batch, duplicate: true as const }, 200);
    },
    // A multipart body that fails the schema is the generic 400 (defaultHook).
  );

  app.openapi(list, async (c) => {
    const { workspaceId } = callerOf(c);
    const rows = await forWorkspace({ workspaceId }, db).batches.listSummaries();
    return c.json({ batches: rows.map(batchJson) }, 200);
  });
}
