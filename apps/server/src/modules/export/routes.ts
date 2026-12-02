// Export API (M2-22, `.kiro/specs/export/design.md`). Reviewer or owner of the workspace in a session
// (no token scope exports). Session POSTs need X-CSRF-Token; POSTs take an optional Idempotency-Key
// (the same key replays the same export). Errors are problem+json.
//   POST /api/v1/workspaces/{id}/batches/{batchId}/exports              build every artefact: 201, or
//                                                                       202 when the batch has more
//                                                                       than 500 records (a job)
//   GET  /api/v1/workspaces/{id}/batches/{batchId}/exports              what will be exported + sets
//   GET  /api/v1/workspaces/{id}/exports/{exportId}/download            one artefact, as attachment
//   GET  /api/v1/workspaces/{id}/batches/{batchId}/exports/{exportId}   the same (M1-07 path)
import { randomUUID } from "node:crypto";
import { type Database, type ExportRow, withTx } from "@4x35/db";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { AppEnv } from "../../app.js";
import { NO_SUCH_BATCH } from "../../batches/status.js";
import { API_PREFIX, problems } from "../../identity/routes.js";
import { enqueueInTx } from "../../jobs/enqueue.js";
import { problem } from "../../middleware/problem.js";
import { callerOf } from "../../workspaces/caller.js";
import type { RunSummaryData } from "../preflight/job.js";
import { readPaymentFile } from "../preflight/repository.js";
import { exportRepository } from "./repository.js";
import {
  contentType,
  EXPORT_JOB,
  type ExportRefusal,
  exportable,
  IN_REQUEST_MAX_RECORDS,
  runExport,
} from "./service.js";

/** The detail of each refusal: a constant sentence, never request content. */
export const EXPORT_REFUSAL_DETAIL: Record<Exclude<ExportRefusal, "missing">, string> = {
  gone: "This batch was deleted after 30 days. Its audit hashes are kept.",
  not_ready: "The batch is still being checked. Export opens when the report is ready.",
  no_preflight: "Run a pre-flight of this payment file first: the corrected file is built from it.",
  signature_unconfirmed:
    "This payment file is signed. Confirm that correcting its addresses invalidates the signature.",
  msgid_unsigned: "A new MsgId is offered only for a signed payment file.",
};
const STATUS: Record<Exclude<ExportRefusal, "missing">, 409 | 410 | 422> = {
  gone: 410,
  not_ready: 409,
  no_preflight: 409,
  signature_unconfirmed: 409,
  msgid_unsigned: 422,
};
const refusalType = (r: string) => `https://4x35.dev/problems/export/${r}`;

const Params = z.object({ id: z.uuid(), batchId: z.uuid() });

const ArtefactSchema = z
  .object({
    id: z.uuid(),
    setId: z.uuid(),
    kind: z.string(),
    fileName: z.string(),
    sha256: z.string(),
    size: z.number().int(),
    at: z.string(),
    actorId: z.uuid(),
    actorKind: z.string(),
    meta: z.record(z.string(), z.unknown()),
  })
  .openapi("ExportArtefact");

const SetSchema = z
  .object({
    id: z.uuid(),
    at: z.string(),
    actorId: z.uuid(),
    actorKind: z.string(),
    artefacts: z.array(ArtefactSchema),
  })
  .openapi("ExportSet");

const CreateBody = z
  .object({
    confirmSignature: z.boolean().optional(),
    newMsgId: z.boolean().optional(),
  })
  .strict();

const OverviewSchema = z
  .object({
    batch: z.object({
      id: z.uuid(),
      fileName: z.string().nullable(),
      format: z.string(),
      kind: z.string(),
      status: z.string(),
      form: z.string(),
      sha256: z.string(),
      packRef: z.string(),
      messageVersion: z.string().nullable(),
      signed: z.boolean(),
      records: z.number().int(),
    }),
    counts: z.object({
      approved: z.number().int(),
      edited: z.number().int(),
      unknown: z.number().int(),
      pending: z.number().int(),
      total: z.number().int(),
    }),
    preflight: z
      .object({
        runId: z.uuid(),
        pack: z.string(),
        at: z.string(),
        transactions: z.number().int(),
        remaining: z.number().int(),
        appliedParties: z.number().int(),
        parties: z.number().int(),
        before: z.object({
          red: z.number().int(),
          amber: z.number().int(),
          green: z.number().int(),
        }),
        after: z.object({
          red: z.number().int(),
          amber: z.number().int(),
          green: z.number().int(),
        }),
      })
      .nullable(),
    paymentFile: z.object({
      offered: z.boolean(),
      reason: z.enum(["version_read_only", "no_preflight", "not_payment_file"]).nullable(),
    }),
    refusal: z.string().nullable(),
    inRequest: z.boolean(),
    sets: z.array(SetSchema),
  })
  .openapi("ExportOverview");

const toArtefact = (e: ExportRow) => ({
  id: e.id,
  setId: e.setId,
  kind: e.kind,
  fileName: String((e.meta as { fileName?: string }).fileName ?? e.kind),
  sha256: e.sha256,
  size: e.bytes.byteLength,
  at: e.at.toISOString(),
  actorId: e.actorId,
  actorKind: e.actorKind,
  meta: e.meta,
});

const createRouteDef = createRoute({
  method: "post",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/exports`,
  operationId: "createExports",
  summary: "Export the batch: corrected file or list, audit report (CSV and JSON), original",
  description:
    'Optional JSON body `{confirmSignature, newMsgId}`. Every artefact is a new `exports` row sharing one `setId`; the original upload is never modified. A batch of more than 500 records is built by a job (202 with the `setId`; poll the overview). Results are "checked against <pack>@<version>".',
  request: { params: Params },
  responses: {
    201: {
      description: "Every artefact, stored as new exports",
      content: {
        "application/json": {
          schema: z.object({ setId: z.uuid(), exports: z.array(ArtefactSchema) }),
        },
      },
    },
    202: {
      description: "The export is being built by a job",
      content: {
        "application/json": {
          schema: z.object({ setId: z.uuid(), status: z.literal("queued") }),
        },
      },
    },
    ...problems(400, 401, 403, 404, 409, 410, 422),
  },
});

const overviewRoute = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/exports`,
  operationId: "listExports",
  summary: "What an export of the batch includes, and its previous exports (newest first)",
  request: { params: Params },
  responses: {
    200: {
      description: "The overview",
      content: { "application/json": { schema: OverviewSchema } },
    },
    ...problems(400, 401, 403, 404),
  },
});

const downloadRoute = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/exports/{exportId}/download`,
  operationId: "downloadExportArtefact",
  summary: "Download one export artefact (attachment, original file name plus a suffix)",
  request: { params: z.object({ id: z.uuid(), exportId: z.uuid() }) },
  responses: {
    200: {
      description: "The artefact's bytes",
      content: { "application/octet-stream": { schema: z.string().openapi({ format: "binary" }) } },
    },
    ...problems(400, 401, 403, 404),
  },
});

const legacyDownloadRoute = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/exports/{exportId}`,
  operationId: "downloadExport",
  summary: "Download one export's bytes (M1-07 path)",
  request: { params: Params.extend({ exportId: z.uuid() }) },
  responses: {
    200: {
      description: "The artefact",
      content: { "application/octet-stream": { schema: z.string().openapi({ format: "binary" }) } },
    },
    ...problems(400, 401, 403, 404),
  },
});

export function registerExportRoutes(app: OpenAPIHono<AppEnv>, deps: { db: Database }): void {
  app.openapi(createRouteDef, async (c) => {
    const caller = callerOf(c);
    const { batchId } = c.req.valid("param");
    const text = await c.req.text();
    let body: z.infer<typeof CreateBody> = {};
    if (text.trim() !== "") {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        return problem(c, 400, "The request body is not JSON.");
      }
      const parsed = CreateBody.safeParse(raw);
      if (!parsed.success) return problem(c, 400, "Use {confirmSignature, newMsgId} (booleans).");
      body = parsed.data;
    }
    const request = {
      confirmSignature: body.confirmSignature === true,
      newMsgId: body.newMsgId === true,
    };
    const setId = randomUUID();
    const out = await withTx(deps.db, async (tx) => {
      const r = exportRepository(caller.workspaceId, tx);
      const batch = await r.batch(batchId);
      if (!batch) return { kind: "refused" as const, reason: "missing" as const };
      const count = (await r.repos.records.countByStatus(batchId)).reduce((n, x) => n + x.n, 0);
      if (count <= IN_REQUEST_MAX_RECORDS) {
        return runExport(tx, caller, batchId, setId, request);
      }
      const refusal = await exportable(r, batch);
      if (refusal) return { kind: "refused" as const, reason: refusal };
      await enqueueInTx(
        tx,
        EXPORT_JOB,
        { workspaceId: caller.workspaceId, batchId, setId, actor: caller.actor, ...request },
        {
          batchId,
          packRef: `${batch.packId}@${batch.packVersion}`,
          step: `export.${setId}`,
          chunk: 0,
        },
      );
      return { kind: "queued" as const, setId };
    });
    if (out.kind === "refused") {
      if (out.reason === "missing") return problem(c, 404, NO_SUCH_BATCH);
      return problem(
        c,
        STATUS[out.reason],
        EXPORT_REFUSAL_DETAIL[out.reason],
        {},
        refusalType(out.reason),
      );
    }
    if (out.kind === "queued") return c.json({ setId: out.setId, status: "queued" as const }, 202);
    return c.json({ setId: out.setId, exports: out.rows.map(toArtefact) }, 201);
  });

  app.openapi(overviewRoute, async (c) => {
    const { workspaceId } = callerOf(c);
    const { batchId } = c.req.valid("param");
    const r = exportRepository(workspaceId, deps.db);
    const batch = await r.batch(batchId);
    if (!batch) return problem(c, 404, NO_SUCH_BATCH);
    const byStatus = new Map(
      (await r.repos.records.countByStatus(batchId)).map((x) => [x.status, x.n]),
    );
    const total = [...byStatus.values()].reduce((n, x) => n + x, 0);
    const approved = byStatus.get("approved") ?? 0;
    const edited = byStatus.get("edited") ?? 0;
    const unknown = byStatus.get("unknown") ?? 0;
    const isPain = batch.format === "pain001";
    const doc = isPain && batch.status !== "purged" ? readPaymentFile(batch.original) : null;
    const run = isPain ? await r.latestRun(batchId) : undefined;
    const summary = run ? (run.summary as RunSummaryData) : null;
    const readOnly = doc !== null && doc.version === "pain.001.001.12";
    const rows = await r.repos.exports.listByBatch(batchId);
    const sets = new Map<string, ExportRow[]>();
    for (const e of rows) sets.set(e.setId, [...(sets.get(e.setId) ?? []), e]);
    const refusal = batch.status === "purged" ? "gone" : await exportable(r, batch);
    const overview = {
      batch: {
        id: batch.id,
        fileName: batch.fileName,
        format: batch.format,
        kind: batch.kind,
        status: batch.status,
        form: batch.form,
        sha256: batch.sha256,
        packRef: `${batch.packId}@${batch.packVersion}`,
        messageVersion: doc?.version ?? null,
        signed: doc?.signed ?? false,
        records: total,
      },
      counts: { approved, edited, unknown, pending: total - approved - edited - unknown, total },
      preflight:
        run && summary
          ? {
              runId: run.id,
              pack: summary.pack,
              at: run.at.toISOString(),
              transactions: summary.transactions,
              remaining: summary.remaining,
              appliedParties: summary.appliedParties,
              parties: doc?.parties.length ?? 0,
              before: summary.before,
              after: summary.after,
            }
          : null,
      paymentFile: {
        offered: (isPain && run !== undefined && !readOnly) || batch.format === "mt101",
        reason: !isPain
          ? batch.format === "mt101"
            ? null
            : ("not_payment_file" as const)
          : readOnly
            ? ("version_read_only" as const)
            : run
              ? null
              : ("no_preflight" as const),
      },
      refusal,
      inRequest: total <= IN_REQUEST_MAX_RECORDS,
      sets: [...sets.entries()]
        .map(([id, list]) => {
          const first = list[0] as ExportRow;
          return {
            id,
            at: first.at.toISOString(),
            actorId: first.actorId,
            actorKind: first.actorKind,
            artefacts: list.map(toArtefact),
          };
        })
        .sort((a, b) => b.at.localeCompare(a.at)),
    };
    return c.json(OverviewSchema.parse(overview), 200);
  });

  const serve = async (c: Context<AppEnv>, exportId: string, batchId: string | null) => {
    const caller = callerOf(c);
    // The download and its audit event commit together (M1-08).
    const found = await withTx(deps.db, async (tx) => {
      const r = exportRepository(caller.workspaceId, tx);
      const row = await r.repos.exports.get(exportId);
      if (!row || (batchId !== null && row.batchId !== batchId)) return undefined;
      const batch = await r.batch(row.batchId);
      await r.audit(caller.actor, "export.downloaded", `export:${row.id}`, {
        batchId: row.batchId,
        kind: row.kind,
        sha256: row.sha256,
      });
      return { row, format: batch?.format ?? "csv" };
    });
    if (!found) return problem(c, 404, "No such export in this workspace.");
    const { row, format } = found;
    const name = String((row.meta as { fileName?: string }).fileName ?? `${row.kind}.bin`);
    return c.body(new Uint8Array(row.bytes), 200, {
      "content-type": contentType(row.kind, format),
      "content-disposition": `attachment; filename="${name.replaceAll('"', "")}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-content-sha256": row.sha256,
    });
  };

  app.openapi(downloadRoute, async (c) => {
    const { exportId } = c.req.valid("param");
    return serve(c, exportId, null);
  });
  app.openapi(legacyDownloadRoute, async (c) => {
    const { exportId, batchId } = c.req.valid("param");
    return serve(c, exportId, batchId);
  });
}
