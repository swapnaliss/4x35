// Owner-only job schedules (M3-09, ADR 0015 admin view): the pg-boss cron schedules this deployment
// registered (the 30-day purge sweep, the judge-sandbox reset, the synthetic check). Name, cron
// expression and time zone only: the same rows for every workspace, never a payload.
//   GET /api/v1/workspaces/{id}/admin/schedules   owner
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../app.js";
import { API_PREFIX, problems } from "../identity/routes.js";
import { activeBoss } from "../jobs/boss.js";
import { problem } from "../middleware/problem.js";

const ScheduleSchema = z
  .object({
    name: z.string(),
    cron: z.string(),
    timezone: z.string(),
  })
  .openapi("JobSchedule");

const route = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/admin/schedules`,
  operationId: "listJobSchedules",
  summary: "The job schedules this deployment registered, by name (owner)",
  request: { params: z.object({ id: z.uuid() }) },
  responses: {
    200: {
      description: "Schedules",
      content: {
        "application/json": { schema: z.object({ schedules: z.array(ScheduleSchema) }) },
      },
    },
    ...problems(401, 403, 404, 503),
  },
});

export function registerScheduleRoutes(app: OpenAPIHono<AppEnv>): void {
  app.openapi(route, async (c) => {
    let boss: ReturnType<typeof activeBoss>;
    try {
      boss = activeBoss();
    } catch {
      return problem(c, 503, "The job runtime is not started.");
    }
    const rows = await boss.getSchedules();
    const schedules = rows
      .map((s) => ({ name: s.name, cron: s.cron, timezone: s.timezone }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return c.json({ schedules }, 200);
  });
}
