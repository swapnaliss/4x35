// Linking API (M2-20, `.kiro/specs/payment-file-link/design.md`, ADR 0022). Reviewer or owner of
// the workspace, or an API token with the scope in the authz matrix (`records:read` to list,
// `records:edit` to start a run; only a signed-in person resolves). Session POSTs need
// X-CSRF-Token; POSTs take an optional Idempotency-Key (the middleware stores and replays the
// response). Errors are problem+json.
//   POST /api/v1/workspaces/{id}/batches/{batchId}/links     start (or return) a link run
//   GET  /api/v1/workspaces/{id}/batches/{batchId}/links     the latest run, counts and links
//   POST /api/v1/workspaces/{id}/links/{linkId}/resolve      a person's choice on an open link
import { LINK_STATUSES, RECORD_STATES } from "@4x35/core";
import type { Database } from "@4x35/db";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../../app.js";
import { NO_SUCH_BATCH } from "../../batches/status.js";
import { API_PREFIX, json, problems } from "../../identity/routes.js";
import { problem } from "../../middleware/problem.js";
import { callerOf } from "../../workspaces/caller.js";
import { listLinks, type ResolveRefusal, resolveLink, startLinkRun } from "./service.js";

export const NO_SUCH_LINK = "No such link in this workspace.";
export const NO_SUCH_MASTER = "No such master list in this workspace.";

/** The detail of each refusal: a constant sentence, never request content. */
export const LINK_REFUSAL_DETAIL: Readonly<Record<ResolveRefusal, string>> = {
  not_open: "This party matched exactly one master record; there is nothing to resolve.",
  not_a_candidate: "Pick one of this party's candidate records, or keep the original address.",
  already_resolved:
    "Someone already resolved this party with another choice. Reload to see their choice.",
};
const START_DETAIL = {
  wrong_payment: "Links start from a payment file (pain.001 or MT101).",
  wrong_master: "The master list must be a master-list batch (CSV or XLSX).",
  not_parsed_payment: "The payment file is still being read. Try again when it is parsed.",
  not_parsed_master: "The master list is still being read, or could not be read.",
} as const;
const refusalType = (r: string) => `https://4x35.dev/problems/linking/${r}`;

const Params = z.object({ id: z.uuid(), batchId: z.uuid() });
const LinkParams = z.object({ id: z.uuid(), linkId: z.uuid() });

const RunSchema = z
  .object({
    id: z.uuid(),
    masterBatchId: z.uuid(),
    masterBatchName: z.string().nullable(),
    status: z.enum(["queued", "done"]),
    chunks: z.number().int(),
    chunksDone: z.number().int(),
    createdAt: z.string(),
    finishedAt: z.string().nullable(),
  })
  .openapi("LinkRun");
const CandidateSchema = z
  .object({
    recordId: z.uuid(),
    name: z.string().nullable(),
    maskedAccount: z.string().nullable(),
    recordStatus: z.enum(RECORD_STATES),
    proposedLines: z.array(z.string()).nullable(),
  })
  .openapi("LinkCandidate");
const LinkItemSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(LINK_STATUSES),
    partyRecordId: z.uuid().nullable(),
    partyRole: z.string(),
    partyName: z.string().nullable(),
    maskedAccount: z.string().nullable(),
    masterRecordId: z.uuid().nullable(),
    applied: z.boolean(),
    resolution: z
      .object({
        choice: z.enum(["master_record", "keep_original"]),
        masterRecordId: z.uuid().nullable(),
        actorKind: z.enum(["session", "token"]),
        actorId: z.uuid(),
        at: z.string(),
      })
      .nullable(),
    candidates: z.array(CandidateSchema),
  })
  .openapi("PaymentFileLink");
const CountsSchema = z
  .object({
    matched: z.number().int(),
    ambiguous: z.number().int(),
    none: z.number().int(),
    notApplied: z.number().int(),
    open: z.number().int(),
  })
  .openapi("LinkCounts");

const StartBody = z.object({ masterBatchId: z.uuid() }).strict();
const ResolveBody = z.object({ masterRecordId: z.uuid().nullable() }).strict();

const startRun = createRoute({
  method: "post",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/links`,
  operationId: "startLinkRun",
  summary: "Link a payment file's parties to a master list (account key + normalised name)",
  description:
    "Starts a link run in the background: each party in the pack's party scope is linked to the one master record with the same account (IBAN or other account id) and normalised name. Several matches or none go to a person. The same pair answers 200 with its existing run. Only approved or edited master records are applied later.",
  request: { params: Params, body: json(StartBody) },
  responses: {
    200: {
      description: "The pair already has a run",
      content: { "application/json": { schema: z.object({ run: RunSchema }) } },
    },
    202: {
      description: "Run started; its chunk jobs are queued",
      content: { "application/json": { schema: z.object({ run: RunSchema }) } },
    },
    ...problems(400, 401, 403, 404, 409, 422),
  },
});

const listRoute = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/batches/{batchId}/links`,
  operationId: "listPaymentFileLinks",
  summary: "The payment file's latest link run, counts by status and its links",
  request: {
    params: Params,
    query: z.object({ status: z.enum(LINK_STATUSES).optional() }),
  },
  responses: {
    200: {
      description: "`run` is null before the first run",
      content: {
        "application/json": {
          schema: z.object({
            run: RunSchema.nullable(),
            counts: CountsSchema,
            items: z.array(LinkItemSchema),
          }),
        },
      },
    },
    ...problems(400, 401, 403, 404),
  },
});

const resolveRoute = createRoute({
  method: "post",
  path: `${API_PREFIX}/workspaces/{id}/links/{linkId}/resolve`,
  operationId: "resolvePaymentFileLink",
  summary:
    "Resolve an ambiguous or unmatched party: a candidate record, or null to keep the original",
  request: { params: LinkParams, body: json(ResolveBody) },
  responses: {
    200: {
      description: "Resolved (the same choice again changes nothing)",
      content: {
        "application/json": {
          schema: z.object({
            link: z.object({
              id: z.uuid(),
              status: z.enum(LINK_STATUSES),
              masterRecordId: z.uuid().nullable(),
              resolution: z.enum(["master_record", "keep_original"]),
              resolvedAt: z.string(),
            }),
          }),
        },
      },
    },
    ...problems(400, 401, 403, 404, 409, 422),
  },
});

export function registerLinkingRoutes(app: OpenAPIHono<AppEnv>, deps: { db: Database }): void {
  app.openapi(startRun, async (c) => {
    const caller = callerOf(c);
    const { batchId } = c.req.valid("param");
    const { masterBatchId } = c.req.valid("json");
    const out = await startLinkRun(deps.db, caller, batchId, masterBatchId);
    switch (out.kind) {
      case "missing":
        return problem(c, 404, NO_SUCH_BATCH);
      case "wrong_kind":
        return problem(
          c,
          422,
          out.which === "payment" ? START_DETAIL.wrong_payment : START_DETAIL.wrong_master,
          {},
          refusalType("wrong_kind"),
        );
      case "not_parsed":
        return problem(
          c,
          409,
          out.which === "payment"
            ? START_DETAIL.not_parsed_payment
            : START_DETAIL.not_parsed_master,
          {},
          refusalType("not_parsed"),
        );
      case "ok":
        return out.created ? c.json({ run: out.run }, 202) : c.json({ run: out.run }, 200);
    }
  });

  app.openapi(listRoute, async (c) => {
    const caller = callerOf(c);
    const { batchId } = c.req.valid("param");
    const { status } = c.req.valid("query");
    const out = await listLinks(deps.db, caller, batchId, status);
    if (out.kind === "missing") return problem(c, 404, NO_SUCH_BATCH);
    return c.json({ run: out.run, counts: out.counts, items: out.items }, 200);
  });

  app.openapi(resolveRoute, async (c) => {
    const caller = callerOf(c);
    const { linkId } = c.req.valid("param");
    const { masterRecordId } = c.req.valid("json");
    const out = await resolveLink(deps.db, caller, linkId, masterRecordId);
    if (out.kind === "missing") return problem(c, 404, NO_SUCH_LINK);
    if (out.kind === "refused") {
      const status = out.reason === "not_a_candidate" ? 422 : 409;
      return problem(c, status, LINK_REFUSAL_DETAIL[out.reason], {}, refusalType(out.reason));
    }
    return c.json({ link: out.link }, 200);
  });
}
