// Workspace creation (M1-07): a signed-in user creates a workspace and becomes its only owner. Accounts
// stay invite-only (ADR 0013): this adds a workspace for someone who already has an account, so the
// owner can keep, for example, a dedicated `e2e` workspace apart from real work.
//   POST /api/v1/workspaces {name}   session   → 201 {id, name, role: "owner"}
import { type Database, forWorkspace, identityRepository, withTx } from "@4x35/db";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../app.js";
import { API_PREFIX, json, problems } from "../identity/routes.js";

const create = createRoute({
  method: "post",
  path: `${API_PREFIX}/workspaces`,
  operationId: "createWorkspace",
  summary: "Create a workspace; the caller becomes its owner",
  request: { body: json(z.object({ name: z.string().trim().min(1).max(100) })) },
  responses: {
    201: {
      description: "Created",
      content: {
        "application/json": {
          schema: z.object({ id: z.uuid(), name: z.string(), role: z.literal("owner") }),
        },
      },
    },
    ...problems(400, 401, 403),
  },
});

export function registerWorkspaceRoutes(app: OpenAPIHono<AppEnv>, deps: { db: Database }): void {
  app.openapi(create, async (c) => {
    const userId = c.var.userId;
    if (userId === undefined) throw new Error("session route reached without a user");
    const { name } = c.req.valid("json");
    const ws = await withTx(deps.db, async (tx) => {
      const created = await identityRepository(tx).createWorkspace(name);
      await forWorkspace({ workspaceId: created.id }, tx).memberships.add(userId, "owner");
      return created;
    });
    return c.json({ id: ws.id, name: ws.name, role: "owner" as const }, 201);
  });
}
