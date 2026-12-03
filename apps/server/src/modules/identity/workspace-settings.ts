// Workspace settings (M2-14): the per-workspace opt-in for the optional LLM step (ADR 0014).
//   PATCH /api/v1/workspaces/{id}/settings {llmOptIn}   owner, session (CSRF), Idempotency-Key
//     → 200 {llmOptIn, inferenceGeography: "global"}
// Off by default. The change and its previous value are audited (`workspace.llm_opt_in_changed`).
// The answer states where opted-in address lines may be processed: the Anthropic API offers no EU
// inference geography, so it is "global" (architecture §10 Data residency, BL-01 7138734174).
// The UI toggle is M2-16. M3-09: a judge sandbox answers 409 to turning it on.
import { type Database, forWorkspace, withTx } from "@4x35/db";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../../app.js";
import { recordAudit } from "../../audit/record.js";
import { API_PREFIX, json, problems } from "../../identity/routes.js";
import { problem } from "../../middleware/problem.js";

const SettingsSchema = z
  .object({
    llmOptIn: z.boolean(),
    inferenceGeography: z.literal("global").openapi({
      description:
        'Where address lines sent by the opt-in LLM step may be processed. "global": in any geography the provider uses (the Anthropic API has no EU-only option), so no EU-only processing is claimed.',
    }),
  })
  .openapi("WorkspaceSettings");

const patchSettings = createRoute({
  method: "patch",
  path: `${API_PREFIX}/workspaces/{id}/settings`,
  operationId: "updateWorkspaceSettings",
  summary: "Turn the optional LLM step on or off for the workspace (owner)",
  description:
    "Off by default. When on, records the deterministic stages leave incomplete send their address lines (never party names) to the LLM, which returns labels and substrings only; every value is located in the input. Address lines may be processed in any geography.",
  request: {
    params: z.object({ id: z.uuid() }),
    body: json(z.object({ llmOptIn: z.boolean() }).strict()),
  },
  responses: {
    200: {
      description: "Settings changed",
      content: { "application/json": { schema: SettingsSchema } },
    },
    ...problems(400, 401, 403, 404, 409),
  },
});

export function registerWorkspaceSettingsRoutes(
  app: OpenAPIHono<AppEnv>,
  deps: { db: Database },
): void {
  app.openapi(patchSettings, async (c) => {
    const workspaceId = c.var.workspaceId;
    const userId = c.var.userId;
    if (workspaceId === undefined || userId === undefined) {
      throw new Error("owner route reached without a workspace or a session");
    }
    const { llmOptIn } = c.req.valid("json");
    const changed = await withTx(deps.db, async (tx) => {
      // M3-09: the LLM step stays off in judge sandboxes (no spend from judges).
      if (llmOptIn && (await forWorkspace({ workspaceId }, tx).workspace.get())?.isSandbox) {
        return "sandbox" as const;
      }
      const prev = await forWorkspace({ workspaceId }, tx).workspace.setLlmOptIn(llmOptIn);
      if (!prev) return undefined;
      await recordAudit(tx, {
        workspaceId,
        actor: userId,
        actorKind: "session",
        action: "workspace.llm_opt_in_changed",
        subject: `workspace:${workspaceId}`,
        data: { from: prev.from, to: llmOptIn },
      });
      return prev;
    });
    if (!changed) return problem(c, 404, "No such workspace.");
    if (changed === "sandbox") {
      return problem(c, 409, "The LLM step stays off in sandbox workspaces.");
    }
    return c.json({ llmOptIn, inferenceGeography: "global" as const }, 200);
  });
}
