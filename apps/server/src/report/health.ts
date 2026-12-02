// Health report (M2-16; replaces M1-07's core-minimal report on screen). One batch checked against
// the pack chosen for it (`batches.pack_id@pack_version`):
//   before = the original lines as they stand (the pack evaluated over the persisted, immutable lines;
//            a rule check, not structuring);
//   after  = the persisted Proposals' findings (structuring stores the pack's findings with them),
//            plus the review classification from `records.status` (M2-15).
// Built on request by one query for the records and one for the Proposals; nothing is structured in
// the request. The "before" findings are a pure function of (pack, the record's immutable original
// lines; a DB trigger forbids changing them), so they are memoised per (pack, form, record id) in a
// bounded in-process map: evaluating 500 records costs ~150 ms, a repeat costs nothing. The numbers are counts, never accuracy, and the only claim is
// "checked against <pack>@<version>".
//   GET /api/v1/workspaces/{id}/batches/{batchId}/health   reviewer (token batches:read_summary)
import type { RecordLocation, TargetForm } from "@4x35/core";
import { type Database, type Executor, forWorkspace, type RecordRow } from "@4x35/db";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../app.js";
import { BatchSchema, batchJson } from "../batches/schema.js";
import { BatchParams, NO_SUCH_BATCH } from "../batches/status.js";
import { API_PREFIX, problems } from "../identity/routes.js";
import { problem } from "../middleware/problem.js";
import { roleAllows } from "../middleware/role.js";
import {
  type BatchPack,
  batchPack,
  checkOriginal,
  fails,
  type HealthFinding,
  proposalFindings,
} from "../packs/batch-pack.js";
import { callerOf } from "../workspaces/caller.js";
import {
  type HealthRow,
  REVIEW_BUCKETS,
  reviewBucketOf,
  summariseHealth,
} from "./health-summary.js";

interface StoredField {
  element: string;
  value: string;
}
interface StoredFinding {
  ruleId: string;
  severity: string;
  check?: unknown;
  messageKey?: unknown;
}

const BEFORE_CACHE_MAX = 200_000;
const beforeCache = new Map<string, HealthFinding[]>();

function beforeOf(pack: BatchPack, record: RecordRow, form: TargetForm): HealthFinding[] {
  const key = `${pack.ref}\u0000${form}\u0000${record.id}`;
  const hit = beforeCache.get(key);
  if (hit) return hit;
  const found = checkOriginal(
    pack,
    {
      originalLines: record.originalLines,
      location: record.location as RecordLocation,
      partyRole: record.partyRole,
      name: record.name,
    },
    form,
  );
  if (beforeCache.size >= BEFORE_CACHE_MAX) beforeCache.clear();
  beforeCache.set(key, found);
  return found;
}

/** One row per record of the batch: country, before/after verdicts, review bucket, findings. */
export async function healthRows(
  db: Executor,
  workspaceId: string,
  batch: { id: string; form: string },
  pack: BatchPack,
): Promise<HealthRow[]> {
  const repos = forWorkspace({ workspaceId }, db);
  const [records, proposals] = await Promise.all([
    repos.records.listByBatch(batch.id),
    repos.proposals.listByBatch(batch.id, pack),
  ]);
  const latest = new Map<string, { fields: StoredField[]; findings: StoredFinding[] }>();
  for (const p of proposals) {
    latest.set(p.recordId, {
      fields: p.fields as StoredField[],
      findings: p.findings as StoredFinding[],
    });
  }
  const form = batch.form as TargetForm;
  return records.map((record: RecordRow) => {
    const beforeFindings = beforeOf(pack, record, form);
    const p = latest.get(record.id);
    const afterFindings = p ? proposalFindings(pack, p, form) : [];
    return {
      country: p?.fields.find((f) => f.element === "Ctry" && f.value.length > 0)?.value ?? null,
      before: fails(beforeFindings) ? "fail" : "pass",
      after: p ? (fails(afterFindings) ? "fail" : "pass") : "pending",
      review: reviewBucketOf(record.status),
      beforeFindings,
      afterFindings,
    };
  });
}

const Count = z.number().int();
const CountsSchema = z.object({
  records: Count,
  before: z.object({ pass: Count, fail: Count }),
  after: z.object({ pass: Count, fail: Count, pending: Count }),
  review: z.object(
    Object.fromEntries(REVIEW_BUCKETS.map((b) => [b, Count])) as Record<
      (typeof REVIEW_BUCKETS)[number],
      typeof Count
    >,
  ),
});

export const BatchHealthSchema = z
  .object({
    batch: BatchSchema,
    progress: z.object({ total: Count, structured: Count, pending: Count }),
    checkedAgainst: z.object({
      packId: z.string(),
      version: z.string(),
      ref: z.string(),
      title: z.string(),
      sourceTitle: z.string().nullable(),
      sourceUrl: z.string().nullable(),
      retrievedDate: z.string().nullable(),
      effectiveFrom: z.string().nullable().openapi({ description: "null = not set" }),
      ruleCount: Count,
      sources: z.array(z.object({ title: z.string(), url: z.string(), retrieved: z.string() })),
    }),
    complete: z.boolean(),
    totals: CountsSchema,
    byCountry: z.array(CountsSchema.extend({ country: z.string().nullable() })),
    topRules: z.array(
      z.object({
        ruleId: z.string(),
        check: z.string().nullable(),
        severity: z.enum(["reject", "strip", "warn"]),
        messageKey: z.string(),
        before: Count,
        after: Count,
      }),
    ),
    llm: z.object({ optIn: z.boolean(), canChange: z.boolean() }),
  })
  .openapi("BatchHealth");
export type BatchHealth = z.infer<typeof BatchHealthSchema>;

const DONE = new Set(["ready_for_review", "reviewed", "exported"]);

const health = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/health`,
  operationId: "getBatchHealth",
  summary: "Health report: the batch's original addresses and proposals checked against its pack",
  description:
    "Counts only. Before = the original lines checked against <pack>@<version>; after = the stored proposals checked against the same pack, with the review classification. Every group of `totals` sums to `totals.records`, and each total is the sum over `byCountry`.",
  request: { params: BatchParams },
  responses: {
    200: { description: "Report", content: { "application/json": { schema: BatchHealthSchema } } },
    ...problems(401, 403, 404),
  },
});

export function registerHealthRoutes(app: OpenAPIHono<AppEnv>, deps: { db: Database }): void {
  app.openapi(health, async (c) => {
    const { workspaceId } = callerOf(c);
    const { batchId } = c.req.valid("param");
    const repos = forWorkspace({ workspaceId }, deps.db);
    const [batch, ws] = await Promise.all([
      repos.batches.getSummary(batchId),
      repos.workspace.get(),
    ]);
    if (!batch) return problem(c, 404, NO_SUCH_BATCH);
    const pack = batchPack(batch.packId, batch.packVersion);
    const rows = await healthRows(deps.db, workspaceId, batch, pack);
    const { totals, byCountry, topRules } = summariseHealth(rows);
    const source = pack.sources[0];
    const body: BatchHealth = {
      batch: batchJson(batch),
      progress: {
        total: totals.records,
        structured: totals.records - totals.after.pending,
        pending: totals.after.pending,
      },
      checkedAgainst: {
        packId: pack.id,
        version: pack.version,
        ref: pack.ref,
        title: pack.title,
        sourceTitle: source?.title ?? null,
        sourceUrl: source?.url ?? null,
        retrievedDate: source?.retrieved ?? null,
        effectiveFrom: pack.effectiveFrom,
        ruleCount: pack.ruleCount,
        sources: [...pack.sources],
      },
      complete: totals.after.pending === 0 && DONE.has(batch.status),
      totals,
      byCountry,
      topRules,
      llm: {
        optIn: ws?.settings?.llmOptIn === true,
        canChange: c.var.token === undefined && roleAllows(c.var.role, "owner"),
      },
    };
    return c.json(body, 200);
  });
}
