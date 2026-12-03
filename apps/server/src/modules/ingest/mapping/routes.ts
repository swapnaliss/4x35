// Column mapping routes (M2-05, `.kiro/specs/column-mapping/`, ADRs 0005/0006):
//   GET /api/v1/workspaces/{id}/batches/{batchId}/mapping   reviewer   headers, sheets, 5 sample rows,
//                                                                     suggestions, packs
//   PUT /api/v1/workspaces/{id}/batches/{batchId}/mapping   reviewer   confirm columns, pack, form
// The preview is read in the resource-limited parse worker, never on the event loop. A confirmed
// PUT, in one transaction: stores the map (`batches.column_map`), the pack and the form, moves the
// batch uploaded → parsing, writes the audit event and enqueues the parse job (the BatchUploaded
// event). `Idempotency-Key` replays the first answer (middleware/idempotency.ts).
import { TARGET_FORMS, type TargetForm, transitionBatch } from "@4x35/core";
import { type BatchRow, type Database, forWorkspace, type Tx, withTx } from "@4x35/db";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../../../app.js";
import { recordAudit } from "../../../audit/record.js";
import { BatchSchema, batchRowJson } from "../../../batches/schema.js";
import { NO_SUCH_BATCH } from "../../../batches/status.js";
import { API_PREFIX, ProblemSchema, problems } from "../../../identity/routes.js";
import { PARSE_CSV_JOB, PARSE_STEP } from "../../../ingest/parse-csv.job.js";
import { previewTableInWorker } from "../../../ingest/parse-worker.js";
import { PARSE_XLSX_JOB } from "../../../ingest/parse-xlsx.job.js";
import { enqueueInTx } from "../../../jobs/enqueue.js";
import { problem, problemBody } from "../../../middleware/problem.js";
import { callerOf } from "../../../workspaces/caller.js";
import { TARGET_ROLES } from "./aliases.js";
import {
  assignmentsOf,
  type ColumnAssignment,
  type MapProblem,
  mappingState,
  SHEET_KEY,
  storedMap,
  validateMap,
} from "./confirm.js";
import { columnKeys, detectColumns, REASONS } from "./detect.js";
import { findPack, offeredPacks, type PackOption } from "./packs.js";

/** Sample rows the screen shows. */
export const SAMPLE_SHOWN = 5;

const Params = z.object({ id: z.uuid(), batchId: z.uuid() });

const PackSchema = z
  .object({
    id: z.string(),
    version: z.string(),
    ref: z.string(),
    title: z.string(),
    effectiveFrom: z.string().nullable(),
    sources: z.array(z.object({ title: z.string(), url: z.string(), retrieved: z.string() })),
    messageVersions: z.array(
      z.object({ version: z.string(), forms: z.array(z.enum(TARGET_FORMS)) }),
    ),
    forms: z.array(z.enum(TARGET_FORMS)),
  })
  .openapi("MappingPack");

const Assignment = z.object({
  column: z.number().int().min(0),
  role: z.enum(TARGET_ROLES),
});

const MappingSchema = z
  .object({
    batch: BatchSchema,
    /** False for a payment file (the format fixes the mapping) or a batch past `uploaded`. */
    editable: z.boolean(),
    sheets: z.array(z.string()),
    sheet: z.string().nullable(),
    columns: z.array(z.object({ column: z.number().int(), key: z.string(), header: z.string() })),
    sampleRows: z.array(z.array(z.string())),
    rowCount: z.number().int(),
    suggestions: z.array(
      z.object({
        column: z.number().int(),
        role: z.enum(TARGET_ROLES),
        confidence: z.enum(["high", "medium", "low"]),
        reason: z.enum(REASONS),
      }),
    ),
    /** The confirmed map, by column, once the PUT ran; else null. */
    confirmed: z.array(Assignment).nullable(),
    packs: z.array(PackSchema),
  })
  .openapi("ColumnMapping");

const ConfirmSchema = z
  .object({
    columns: z.array(Assignment).max(1000),
    /** XLSX only: the sheet these columns are on (default: the first sheet with a header row). */
    sheet: z.string().min(1).max(31).optional(),
    pack: z.object({ id: z.string().min(1).max(64), version: z.string().min(1).max(32) }),
    form: z.enum(TARGET_FORMS),
  })
  .openapi("ConfirmMapping");

const ReasonProblem = z.object({
  type: z.literal("about:blank"),
  title: z.string(),
  status: z.literal(422),
  detail: z.string(),
  reason: z.string(),
});
const ConflictProblem = z.object({
  type: z.literal("about:blank"),
  title: z.string(),
  status: z.literal(409),
  detail: z.string(),
  /** The other batch with the same file, pack and form (duplicate), when that is the conflict. */
  batchId: z.uuid().optional(),
});

const getMapping = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/mapping`,
  operationId: "getBatchMapping",
  summary:
    "A CSV or XLSX batch's columns with five sample rows, suggested roles with reasons, the XLSX sheets, and the packs it can be checked against",
  request: {
    params: Params,
    query: z.object({ sheet: z.string().min(1).max(31).optional() }),
  },
  responses: {
    200: {
      description: "Columns, suggestions and packs",
      content: { "application/json": { schema: MappingSchema } },
    },
    ...problems(400, 401, 403, 404, 409),
    422: {
      description: "The file (or the chosen sheet) cannot be read for a preview",
      content: { "application/problem+json": { schema: ReasonProblem } },
    },
  },
});

const putMapping = createRoute({
  method: "put",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/mapping`,
  operationId: "confirmBatchMapping",
  summary:
    "Confirm a CSV or XLSX batch's column roles, sheet, pack and target form; the batch moves to parsing and its parse job is queued in the same transaction",
  request: {
    params: Params,
    headers: z.object({ "idempotency-key": z.string().optional() }),
    body: { required: true, content: { "application/json": { schema: ConfirmSchema } } },
  },
  responses: {
    200: {
      description: "Confirmed: the batch is parsing",
      content: { "application/json": { schema: z.object({ batch: BatchSchema }) } },
    },
    ...problems(400, 401, 403, 404),
    409: {
      description:
        "The batch is past `uploaded` or not awaiting a mapping (payment files: the format fixes it), or another batch of the workspace has the same file, pack and form (`batchId`)",
      content: {
        "application/problem+json": { schema: z.union([ConflictProblem, ProblemSchema]) },
      },
    },
    422: {
      description:
        "Invalid map (`mapping.column_unknown`, `mapping.column_twice`, `mapping.role_twice`, `mapping.address_order`, `mapping.no_address`), unknown pack (`mapping.pack_unknown`), a form the pack does not allow (`mapping.form_not_allowed`) or an unknown sheet (`mapping.sheet_unknown`)",
      content: { "application/problem+json": { schema: ReasonProblem } },
    },
  },
});

export const MAPPING_DETAILS: Readonly<Record<MapProblem | MappingReason, string>> = {
  "mapping.column_unknown": "A column in the map is not a column of the file.",
  "mapping.column_twice": "A column is given more than one role.",
  "mapping.role_twice": "A role is given to more than one column.",
  "mapping.address_order": "Address lines must be numbered from 1 without a gap.",
  "mapping.no_address": "Map at least the address lines or the country.",
  "mapping.pack_unknown": "No such pack.",
  "mapping.form_not_allowed": "The pack does not allow this target form.",
  "mapping.sheet_unknown": "The workbook has no sheet with this name and a header row.",
};
type MappingReason = "mapping.pack_unknown" | "mapping.form_not_allowed" | "mapping.sheet_unknown";

export const NOT_AWAITING =
  "This batch is not waiting for a column mapping: it is past `uploaded`, or its format fixes the mapping.";
export const DUPLICATE = "Another batch of this workspace has the same file, pack and form.";
const PURGED = "This batch's file was deleted after 30 days.";

const isList = (b: BatchRow): b is BatchRow & { format: "csv" | "xlsx" } =>
  b.format === "csv" || b.format === "xlsx";

const rejected = (reason: MapProblem | MappingReason) => ({
  type: "about:blank" as const,
  title: problemBody(422).title,
  status: 422 as const,
  detail: MAPPING_DETAILS[reason],
  reason,
});

export interface ConfirmMappingInput {
  readonly workspaceId: string;
  readonly batchId: string;
  readonly actor: { readonly kind: "session" | "token"; readonly id: string };
  readonly pack: PackOption;
  readonly form: TargetForm;
  readonly columns: readonly ColumnAssignment[];
  /** The stored map (`storedMap`) of `columns`, already validated. */
  readonly columnMap: Record<string, string>;
}

export type ConfirmMappingOutcome =
  | { readonly kind: "gone" }
  | { readonly kind: "state" }
  | { readonly kind: "duplicate"; readonly batchId: string }
  | { readonly kind: "ok"; readonly batch: BatchRow };

/**
 * The confirmed mapping's writes in `tx` (the PUT's transaction; M3-09: the sandbox seed's too):
 * the map, pack and form, uploaded → parsing, the audit event and the parse job.
 */
export async function confirmMappingInTx(
  tx: Tx,
  input: ConfirmMappingInput,
): Promise<ConfirmMappingOutcome> {
  const { workspaceId, pack, form } = input;
  const repos = forWorkspace({ workspaceId }, tx);
  const row = await repos.batches.lock(input.batchId);
  if (!row) return { kind: "gone" };
  if (row.status !== "uploaded" || mappingState(row.columnMap) !== "pending") {
    return { kind: "state" };
  }
  const dup = await repos.batches.findByDedupKey(
    { sha256: row.sha256, packId: pack.id, packVersion: pack.version, form },
    row.id,
  );
  if (dup) return { kind: "duplicate", batchId: dup.id };
  const moved = await repos.batches.transition(
    row.id,
    ["uploaded"],
    transitionBatch("uploaded", "parsing"),
    { columnMap: input.columnMap, packId: pack.id, packVersion: pack.version, form },
  );
  if (!moved) return { kind: "state" };
  await recordAudit(tx, {
    workspaceId,
    actor: input.actor.id,
    actorKind: input.actor.kind,
    action: "batch.mapping_confirmed",
    subject: `batch:${row.id}`,
    // Roles and ids only, never a header or a cell.
    data: {
      pack: pack.ref,
      form,
      roles: input.columns.filter((a) => a.role !== "ignore").map((a) => a.role),
      sheet: row.format === "xlsx",
    },
  });
  await enqueueInTx(
    tx,
    row.format === "xlsx" ? PARSE_XLSX_JOB : PARSE_CSV_JOB,
    { type: "BatchUploaded", workspaceId, batchId: row.id },
    { batchId: row.id, packRef: pack.ref, step: PARSE_STEP, chunk: 0 },
  );
  return { kind: "ok", batch: moved };
}

export function registerMappingRoutes(app: OpenAPIHono<AppEnv>, deps: { db: Database }): void {
  const { db } = deps;

  app.openapi(getMapping, async (c) => {
    const { workspaceId } = callerOf(c);
    const { batchId } = c.req.valid("param");
    const repos = forWorkspace({ workspaceId }, db);
    const row = await repos.batches.get(batchId);
    if (!row) return problem(c, 404, NO_SUCH_BATCH);
    if (row.status === "purged") return problem(c, 409, PURGED);
    const count = (await repos.records.countByStatus(row.id)).reduce((n, s) => n + s.n, 0);
    const packs = offeredPacks().map((p) => ({
      ...p,
      sources: p.sources.map((src) => ({ ...src })),
      messageVersions: p.messageVersions.map((m) => ({ version: m.version, forms: [...m.forms] })),
      forms: [...p.forms],
    }));
    const base = { batch: batchRowJson(row, count), packs };
    if (!isList(row)) {
      return c.json(
        {
          ...base,
          editable: false,
          sheets: [],
          sheet: null,
          columns: [],
          sampleRows: [],
          rowCount: count,
          suggestions: [],
          confirmed: null,
        },
        200,
      );
    }
    const state = mappingState(row.columnMap);
    const sheet =
      c.req.valid("query").sheet ??
      (state === "confirmed" ? row.columnMap?.[SHEET_KEY] : undefined);
    const preview = await previewTableInWorker(
      row.original,
      row.format,
      row.format === "xlsx" ? sheet : undefined,
    );
    if (!preview.ok) {
      const body = {
        type: "about:blank" as const,
        title: problemBody(422).title,
        status: 422 as const,
        detail: "The file cannot be read for a preview.",
        reason: preview.reason,
      };
      return c.json(body, 422, { "content-type": "application/problem+json" });
    }
    const keys = columnKeys(preview.headers);
    const suggestions = detectColumns(preview.headers, preview.rows);
    return c.json(
      {
        ...base,
        editable: row.status === "uploaded" && state === "pending",
        sheets: [...(preview.sheets ?? [])],
        sheet: preview.sheet ?? null,
        columns: preview.headers.map((header, column) => ({
          column,
          key: keys[column] ?? `#${column + 1}`,
          header,
        })),
        sampleRows: preview.rows.slice(0, SAMPLE_SHOWN).map((r) => [...r]),
        rowCount: preview.rowCount,
        suggestions: suggestions.map(({ column, role, confidence, reason }) => ({
          column,
          role,
          confidence,
          reason,
        })),
        confirmed:
          state === "confirmed" && row.columnMap ? assignmentsOf(row.columnMap, keys) : null,
      },
      200,
    );
  });

  app.openapi(putMapping, async (c) => {
    const { workspaceId, userId, actor } = callerOf(c);
    const { batchId } = c.req.valid("param");
    const body = c.req.valid("json");

    // The preview runs before the transaction (a worker parse must not hold the row lock), on the
    // bytes that never change after upload.
    const current = await forWorkspace({ workspaceId }, db).batches.get(batchId);
    if (!current) return problem(c, 404, NO_SUCH_BATCH);
    if (!isList(current) || current.status !== "uploaded") return problem(c, 409, NOT_AWAITING);
    if (current.format === "csv" && body.sheet !== undefined) {
      return c.json(rejected("mapping.sheet_unknown"), 422, {
        "content-type": "application/problem+json",
      });
    }
    // The picker offers the latest version of each pack; a version named explicitly still resolves
    // while it is on disk (BL-01 7301083196).
    const pack: PackOption | undefined = findPack(body.pack.id, body.pack.version);
    const reason: MapProblem | MappingReason | undefined = !pack
      ? "mapping.pack_unknown"
      : !pack.forms.includes(body.form)
        ? "mapping.form_not_allowed"
        : undefined;
    if (reason || !pack) {
      return c.json(rejected(reason ?? "mapping.pack_unknown"), 422, {
        "content-type": "application/problem+json",
      });
    }
    const preview = await previewTableInWorker(current.original, current.format, body.sheet);
    if (!preview.ok) {
      const r = preview.reason === "xlsx.sheet_not_found" ? "mapping.sheet_unknown" : undefined;
      if (r) return c.json(rejected(r), 422, { "content-type": "application/problem+json" });
      return problem(c, 409, NOT_AWAITING);
    }
    const valid = validateMap(body.columns, preview.headers.length);
    if (!valid.ok) {
      return c.json(rejected(valid.reason), 422, { "content-type": "application/problem+json" });
    }
    const columnMap = storedMap(
      body.columns,
      columnKeys(preview.headers),
      current.format === "xlsx" ? preview.sheet : undefined,
    );

    const outcome = await withTx(db, (tx) =>
      confirmMappingInTx(tx, {
        workspaceId,
        batchId,
        actor: actor ?? { kind: "session", id: userId },
        pack,
        form: body.form,
        columns: body.columns,
        columnMap,
      }),
    );

    switch (outcome.kind) {
      case "gone":
        return problem(c, 404, NO_SUCH_BATCH);
      case "state":
        return problem(c, 409, NOT_AWAITING);
      case "duplicate": {
        const conflict = {
          type: "about:blank" as const,
          title: problemBody(409).title,
          status: 409 as const,
          detail: DUPLICATE,
          batchId: outcome.batchId,
        };
        return c.json(conflict, 409, { "content-type": "application/problem+json" });
      }
      case "ok":
        return c.json({ batch: batchRowJson(outcome.batch, 0) }, 200);
    }
  });
}
