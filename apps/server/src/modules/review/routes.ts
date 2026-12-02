// Review API (M2-17, `.kiro/specs/review/design.md`). Reviewer or owner of the workspace, or an API
// token with the scope in the authz matrix (`records:read`, `records:edit`; bulk approve takes no
// token). Session mutations need X-CSRF-Token; POSTs take an optional Idempotency-Key (the
// middleware stores and replays the response). Errors are problem+json; a version conflict carries
// `currentVersion` and `currentStatus`.
//   GET  /api/v1/workspaces/{id}/batches/{batchId}/records          the review queue, cursor pages
//   GET  /api/v1/workspaces/{id}/records/{recordId}                 record, proposal, decisions
//   POST /api/v1/workspaces/{id}/records/{recordId}/decisions       approve | edit | unknown | reopen
//   POST /api/v1/workspaces/{id}/batches/{batchId}/bulk-approve     ≤ 1,000 auto-approvable records
import {
  DECIDE_REFUSALS,
  type DecideRefusal,
  ELEMENTS,
  type Element,
  MESSAGE_VERSIONS,
  RECORD_STATES,
  REVIEW_ACTIONS,
  type RecordStatus,
} from "@4x35/core";
import type { Database, DecisionRow, ProposalRow, RecordRow } from "@4x35/db";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { AppEnv } from "../../app.js";
import { NO_SUCH_BATCH } from "../../batches/status.js";
import { API_PREFIX, json, problems } from "../../identity/routes.js";
import { problem, problemBody } from "../../middleware/problem.js";
import { callerOf } from "../../workspaces/caller.js";
import { bulkApprove, decideOnRecord, recordDetail, recordsPage } from "./service.js";

export const NO_SUCH_RECORD = "No such record in this workspace.";
export const BULK_MAX_ITEMS = 1000;
export const PAGE_DEFAULT = 50;
export const PAGE_MAX = 200;

/** The detail of each refusal: a constant sentence, never request content. */
export const REFUSAL_DETAIL: Readonly<Record<DecideRefusal, string>> = {
  batch_not_in_review: "The batch is not open for review.",
  version_conflict:
    "The record changed since you loaded it. Reload it and decide on the current version.",
  illegal_transition: "This action is not possible in the record's current state.",
  four_eyes:
    "Four-eyes review is on for this workspace: the person who uploaded the batch cannot approve it.",
  token_cannot_approve:
    "An API token cannot approve. A reviewer signed in to 4x35 approves token edits.",
  invalid_fields:
    "The edit's fields are not valid: give each element occurrence once, in range, with a non-blank value.",
};

/** Problem type URIs so a client can tell refusals apart (M2-02 convention). */
const refusalType = (r: DecideRefusal) => `https://4x35.dev/problems/review/${r}`;

const Params = z.object({ id: z.uuid(), batchId: z.uuid() });
const RecordParams = z.object({ id: z.uuid(), recordId: z.uuid() });

const ProvenanceSchema = z
  .object({ kind: z.enum(["span", "transform", "dataset", "inferred", "human", "external"]) })
  .passthrough()
  .openapi("Provenance");
const FieldSchema = z
  .object({
    element: z.enum(ELEMENTS),
    index: z.number().int(),
    value: z.string(),
    provenance: ProvenanceSchema,
    confidence: z.number().nullable(),
    origin: z.literal("llm").optional(),
  })
  .openapi("ProposalField");
const FindingSchema = z
  .object({
    ruleId: z.string(),
    severity: z.enum(["reject", "strip", "warn"]),
    target: z.object({ element: z.enum(ELEMENTS), index: z.number().int() }).nullable(),
    message: z.string(),
  })
  .openapi("Finding");
const ProposalSchema = z
  .object({
    id: z.uuid(),
    pack: z.string().openapi({ example: "core-minimal@0.1.0" }),
    fields: z.array(FieldSchema),
    findings: z.array(FindingSchema),
    confidence: z.number().nullable(),
    risk: z.number().int().nullable(),
    reasons: z.array(z.string()),
    createdAt: z.string(),
  })
  .openapi("Proposal");
const RecordSchema = z
  .object({
    id: z.uuid(),
    batchId: z.uuid(),
    status: z.enum(RECORD_STATES),
    version: z.number().int(),
    partyRole: z.string(),
    name: z.string().nullable(),
    originalLines: z.array(z.string()),
    countryHint: z.string().nullable(),
  })
  .openapi("ReviewRecord");
const DecisionSchema = z
  .object({
    id: z.uuid(),
    action: z.enum(REVIEW_ACTIONS),
    proposalId: z.uuid(),
    fields: z
      .array(z.object({ element: z.enum(ELEMENTS), index: z.number().int(), value: z.string() }))
      .nullable(),
    actorKind: z.enum(["session", "token"]),
    actorId: z.uuid(),
    at: z.string(),
  })
  .openapi("Decision");
// M2-19: what the record-detail screen validates an edit against (`context.ts`).
const EditContextSchema = z
  .object({
    form: z.enum(["structured", "hybrid"]),
    messageVersion: z.enum(MESSAGE_VERSIONS).nullable(),
    pack: z.object({ id: z.string(), version: z.string() }),
    charset: z.object({ id: z.string(), characters: z.string() }).nullable(),
    adrLineOverflow: z.boolean(),
    elements: z.array(
      z.object({
        element: z.enum(ELEMENTS),
        max: z.number().int(),
        maxOccurs: z.number().int(),
      }),
    ),
  })
  .openapi("RecordEditContext");
const QueueItemSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(RECORD_STATES),
    version: z.number().int(),
    partyRole: z.string(),
    name: z.string().nullable(),
    originalLines: z.array(z.string()),
    country: z.string().nullable(),
    risk: z.number().int().nullable(),
    confidence: z.number().nullable(),
    reasons: z.array(z.string()),
    ruleIds: z.array(z.string()),
  })
  .openapi("ReviewQueueItem");
const ConflictSchema = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string().optional(),
    currentVersion: z.number().int(),
    currentStatus: z.enum(RECORD_STATES),
  })
  .openapi("ReviewConflict");

const EditFieldSchema = z
  .object({
    element: z.enum(ELEMENTS),
    index: z.number().int().min(0).max(6),
    value: z.string().min(1).max(1000),
  })
  .strict();
const DecisionBody = z
  .object({
    action: z.enum(REVIEW_ACTIONS),
    proposalVersion: z.number().int().min(0),
    fields: z.array(EditFieldSchema).min(1).max(20).optional(),
  })
  .strict();
const BulkBody = z
  .object({
    items: z
      .array(z.object({ id: z.uuid(), proposalVersion: z.number().int().min(0) }).strict())
      .max(BULK_MAX_ITEMS),
  })
  .strict();

const listRecords = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/records`,
  operationId: "listReviewRecords",
  summary: "The batch's records with their latest proposal, highest risk first (cursor pages)",
  request: {
    params: Params,
    query: z.object({
      status: z.enum(RECORD_STATES).optional(),
      country: z
        .string()
        .regex(/^[A-Z]{2}$/)
        .optional(),
      ruleId: z.string().min(1).max(100).optional(),
      sort: z.literal("risk").default("risk"),
      cursor: z.string().max(200).optional(),
      limit: z.coerce.number().int().min(1).max(PAGE_MAX).default(PAGE_DEFAULT),
    }),
  },
  responses: {
    200: {
      description: "One page; `nextCursor` is null on the last page",
      content: {
        "application/json": {
          schema: z.object({ items: z.array(QueueItemSchema), nextCursor: z.string().nullable() }),
        },
      },
    },
    ...problems(400, 401, 403, 404),
  },
});

const getRecord = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/records/{recordId}`,
  operationId: "getReviewRecord",
  summary: "A record, its original lines, latest proposal (provenance, findings) and decisions",
  request: { params: RecordParams },
  responses: {
    200: {
      description: "The record",
      content: {
        "application/json": {
          schema: z.object({
            record: RecordSchema,
            proposal: ProposalSchema.nullable(),
            decisions: z.array(DecisionSchema),
            context: EditContextSchema,
          }),
        },
      },
    },
    ...problems(401, 403, 404),
  },
});

const postDecision = createRoute({
  method: "post",
  path: `${API_PREFIX}/workspaces/{id}/records/{recordId}/decisions`,
  operationId: "decideRecord",
  summary: "Approve, edit, mark unknown or reopen a record at the version you saw",
  description:
    "`proposalVersion` is the record's `version`. A stale version answers 409 with `currentVersion`. An edit sends the full field list after the edit; changed values are stored with provenance `human` (session) or `external` (API token), never shortened: an over-length or out-of-charset value is a finding. An edit of an `auto_approvable` record, by a session or a token, moves it to `needs_review`; a session edit of a `needs_review` record moves it to `edited`. An API token cannot approve.",
  request: { params: RecordParams, body: json(DecisionBody) },
  responses: {
    200: {
      description: "Decided",
      content: {
        "application/json": {
          schema: z.object({
            record: RecordSchema,
            batch: z.object({ id: z.uuid(), status: z.string() }),
            decision: DecisionSchema,
            proposal: ProposalSchema,
          }),
        },
      },
    },
    409: {
      description: "Stale version, or not possible in the record's or batch's state",
      content: { "application/problem+json": { schema: ConflictSchema } },
    },
    ...problems(400, 401, 403, 404, 422),
  },
});

const postBulk = createRoute({
  method: "post",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/bulk-approve`,
  operationId: "bulkApproveRecords",
  summary: "Approve up to 1,000 auto-approvable records in one transaction",
  description:
    "Each item is reported: `ok` (approved), `conflict` (stale version), `forbidden` (not a record of this batch, or four-eyes) or `not_auto_approvable` (left unchanged).",
  request: { params: Params, body: json(BulkBody) },
  responses: {
    200: {
      description: "Per-item results",
      content: {
        "application/json": {
          schema: z.object({
            batch: z.object({ id: z.uuid(), status: z.string() }),
            results: z.array(
              z.object({
                id: z.uuid(),
                result: z.enum(["ok", "conflict", "forbidden", "not_auto_approvable"]),
                version: z.number().int().optional(),
              }),
            ),
          }),
        },
      },
    },
    ...problems(400, 401, 403, 404, 409),
  },
});

interface Classification {
  reasons?: string[];
}

function proposalJson(p: ProposalRow) {
  return {
    id: p.id,
    pack: `${p.packId}@${p.packVersion}`,
    fields: p.fields as z.infer<typeof FieldSchema>[],
    findings: p.findings as z.infer<typeof FindingSchema>[],
    confidence: p.confidence,
    risk: p.risk,
    reasons: (p.classification as Classification | null)?.reasons ?? [],
    createdAt: p.createdAt.toISOString(),
  };
}

function recordJson(r: RecordRow) {
  return {
    id: r.id,
    batchId: r.batchId,
    status: r.status as RecordStatus,
    version: r.version,
    partyRole: r.partyRole,
    name: r.name,
    originalLines: r.originalLines,
    countryHint: r.countryHint,
  };
}

function decisionJson(d: DecisionRow) {
  return {
    id: d.id,
    action: d.action as (typeof REVIEW_ACTIONS)[number],
    proposalId: d.proposalId,
    fields: d.fields as { element: Element; index: number; value: string }[] | null,
    actorKind: d.actorKind as "session" | "token",
    actorId: d.actorId,
    at: d.at.toISOString(),
  };
}

/** Cursor: base64url of `[risk, recordId]` (opaque to clients). */
export function encodeCursor(c: { risk: number; id: string }): string {
  return Buffer.from(JSON.stringify([c.risk, c.id])).toString("base64url");
}
export function decodeCursor(s: string): { risk: number; id: string } | undefined {
  try {
    const v: unknown = JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
    if (
      Array.isArray(v) &&
      v.length === 2 &&
      Number.isInteger(v[0]) &&
      typeof v[1] === "string" &&
      z.uuid().safeParse(v[1]).success
    ) {
      return { risk: v[0] as number, id: v[1] };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function refusal(
  c: Context,
  reason: DecideRefusal,
  current: { version: number; status: RecordStatus },
) {
  const status = DECIDE_REFUSALS[reason];
  if (status !== 409) return problem(c, status, REFUSAL_DETAIL[reason], {}, refusalType(reason));
  return c.json(
    {
      ...problemBody(409, REFUSAL_DETAIL[reason], refusalType(reason)),
      currentVersion: current.version,
      currentStatus: current.status,
    },
    409,
    { "content-type": "application/problem+json" },
  );
}

export function registerReviewRoutes(app: OpenAPIHono<AppEnv>, deps: { db: Database }): void {
  app.openapi(listRecords, async (c) => {
    const caller = callerOf(c);
    const { batchId } = c.req.valid("param");
    const q = c.req.valid("query");
    const after = q.cursor === undefined ? undefined : decodeCursor(q.cursor);
    if (q.cursor !== undefined && after === undefined) {
      return problem(c, 400, "The cursor is not valid. Start again without one.");
    }
    const page = await recordsPage(deps.db, caller, batchId, {
      limit: q.limit,
      ...(q.status ? { status: q.status } : {}),
      ...(q.country ? { country: q.country } : {}),
      ...(q.ruleId ? { ruleId: q.ruleId } : {}),
      ...(after ? { after } : {}),
    });
    if (!page) return problem(c, 404, NO_SUCH_BATCH);
    return c.json(
      {
        items: page.rows.map(({ record, proposal }) => {
          const fields = (proposal?.fields ?? []) as { element: string; value: string }[];
          const findings = (proposal?.findings ?? []) as { ruleId: string }[];
          return {
            id: record.id,
            status: record.status as RecordStatus,
            version: record.version,
            partyRole: record.partyRole,
            name: record.name,
            originalLines: record.originalLines,
            country: fields.find((f) => f.element === "Ctry")?.value ?? null,
            risk: proposal?.risk ?? null,
            confidence: proposal?.confidence ?? null,
            reasons: (proposal?.classification as Classification | null)?.reasons ?? [],
            ruleIds: [...new Set(findings.map((f) => f.ruleId))].sort(),
          };
        }),
        nextCursor: page.next ? encodeCursor(page.next) : null,
      },
      200,
    );
  });

  app.openapi(getRecord, async (c) => {
    const caller = callerOf(c);
    const { recordId } = c.req.valid("param");
    const d = await recordDetail(deps.db, caller, recordId);
    if (!d) return problem(c, 404, NO_SUCH_RECORD);
    return c.json(
      {
        record: recordJson(d.record),
        proposal: d.proposal ? proposalJson(d.proposal) : null,
        decisions: d.decisions.map(decisionJson),
        context: { ...d.context, elements: [...d.context.elements] },
      },
      200,
    );
  });

  app.openapi(postDecision, async (c) => {
    const caller = callerOf(c);
    const { recordId } = c.req.valid("param");
    const body = c.req.valid("json");
    const out = await decideOnRecord(deps.db, caller, recordId, {
      action: body.action,
      proposalVersion: body.proposalVersion,
      ...(body.fields === undefined ? {} : { fields: body.fields }),
    });
    if (out.kind === "missing") return problem(c, 404, NO_SUCH_RECORD);
    if (out.kind === "refused") {
      return refusal(c, out.reason, { version: out.currentVersion, status: out.currentStatus });
    }
    return c.json(
      {
        record: recordJson(out.record),
        batch: out.batch,
        decision: decisionJson(out.decision),
        proposal: proposalJson(out.proposal),
      },
      200,
    );
  });

  app.openapi(postBulk, async (c) => {
    const caller = callerOf(c);
    const { batchId } = c.req.valid("param");
    const { items } = c.req.valid("json");
    const out = await bulkApprove(deps.db, caller, batchId, items);
    if (out.kind === "missing") return problem(c, 404, NO_SUCH_BATCH);
    if (out.kind === "not_in_review") {
      return problem(
        c,
        409,
        REFUSAL_DETAIL.batch_not_in_review,
        {},
        refusalType("batch_not_in_review"),
      );
    }
    return c.json({ batch: out.batch, results: [...out.results] }, 200);
  });
}
