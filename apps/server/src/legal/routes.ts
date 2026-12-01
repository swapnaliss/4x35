// Privacy and attribution facts (M3-12, `.kiro/specs/privacy-attribution/`):
//   GET /api/v1/legal   public, no session
// The web app's `/privacy` and `/attributions` pages read the retention facts and the data-source
// registry here, so they show the same constants the purge job decides with (`RETENTION_DAYS`,
// `SANDBOX_PROTECTED_UNTIL`, used by `isPurgeEligible` and `retentionCutoff`) and the same registry
// `NOTICE` is checked against (P-ATTR-1). The web package has no dependency on `@4x35/core`.
import {
  DATA_DISTRIBUTIONS,
  DATA_LICENCES,
  DATA_SOURCES,
  DATA_USES,
  RETENTION_DAYS,
  SANDBOX_PROTECTED_UNTIL,
} from "@4x35/core";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../app.js";
import { API_PREFIX, ProblemSchema } from "../identity/routes.js";

const DataSourceSchema = z
  .object({
    id: z.string(),
    aliases: z.array(z.string()),
    name: z.string(),
    publisher: z.string(),
    url: z.url(),
    licence: z.enum(DATA_LICENCES),
    licenceUrl: z.url(),
    distribution: z.enum(DATA_DISTRIBUTIONS),
    retrieved: z.iso.date(),
    usedBy: z.array(z.enum(DATA_USES)),
  })
  .openapi("DataSource");

export const LegalSchema = z
  .object({
    retention: z.object({
      /** Days an upload and everything derived from it are kept. */
      days: z.number().int().positive(),
      /** Judge sandboxes are skipped by the purge before this instant. */
      sandboxProtectedUntil: z.iso.datetime(),
      /** Audit events outlive the purge with hashes and counts only. */
      auditKeepsHashesOnly: z.literal(true),
    }),
    sources: z.array(DataSourceSchema),
  })
  .openapi("Legal");

export type Legal = z.infer<typeof LegalSchema>;

/** The response body: built from the core constants, never restated here. */
export function legalFacts(): Legal {
  return {
    retention: {
      days: RETENTION_DAYS,
      sandboxProtectedUntil: SANDBOX_PROTECTED_UNTIL.toISOString(),
      auditKeepsHashesOnly: true,
    },
    sources: DATA_SOURCES.map((s) => ({ ...s, aliases: [...s.aliases], usedBy: [...s.usedBy] })),
  };
}

const legal = createRoute({
  method: "get",
  path: `${API_PREFIX}/legal`,
  operationId: "getLegalFacts",
  summary: "Retention facts and the data-source registry for the privacy and attributions pages",
  responses: {
    200: {
      description: "Facts",
      content: { "application/json": { schema: LegalSchema } },
    },
    // The app's error handler (M3-01 contract: every operation names its problem+json answer).
    500: {
      description: "Internal Server Error",
      content: { "application/problem+json": { schema: ProblemSchema } },
    },
  },
});

export function registerLegalRoutes(app: OpenAPIHono<AppEnv>): void {
  app.openapi(legal, (c) => c.json(legalFacts(), 200));
}
