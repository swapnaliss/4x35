// The thin slice's product routes and jobs (M1-07). Importing this module registers the job kinds
// (`ingest.parse-csv`, `ingest.parse-pain001` since M2-03, `ingest.parse-mt101` since M2-04, `ingest.parse-xlsx` since M2-02, `structuring.country` (the structuring pipeline since M2-10), and since M2-23 `retention.sweep` and `retention.purge-batch`) with `defineJob`, so `startBoss` creates their queues
// and workers; `createApp` registers the routes. Every route is classified in `authz/matrix.ts`.
import type { Database } from "@4x35/db";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { registerDeadLetterRoutes } from "./admin/dead-letters.routes.js";
import { registerScheduleRoutes } from "./admin/schedules.routes.js";
import type { AppEnv } from "./app.js";
import { registerStatusRoute } from "./batches/status.js";
import { parseCsvJob } from "./ingest/parse-csv.job.js";
import { parseMt101Job } from "./ingest/parse-mt101.job.js";
import { parsePain001Job } from "./ingest/parse-pain001.job.js";
import { parseXlsxJob } from "./ingest/parse-xlsx.job.js";
import { registerIngestRoutes } from "./ingest/routes.js";
import { exportJob } from "./modules/export/job.js";
import { registerExportRoutes } from "./modules/export/routes.js";
import { registerMappingRoutes } from "./modules/ingest/mapping/index.js";
import { linkJob } from "./modules/linking/job.js";
import { registerLinkingRoutes } from "./modules/linking/routes.js";
import { preflightJob } from "./modules/preflight/job.js";
import { registerPreflightRoutes } from "./modules/preflight/routes.js";
import { retentionPurgeJob, retentionSweepJob } from "./modules/retention/purge-job.js";
import { registerReviewRoutes } from "./modules/review/routes.js";
import { structureJob } from "./modules/structuring/structure.job.js";
import { registerHealthRoutes } from "./report/health.js";
import { registerReportRoutes } from "./report/routes.js";
import { sandboxCheckJob, sandboxResetJob, sandboxResetWorkspaceJob } from "./sandbox/reset.js";
import type { Clock } from "./security/rate-limit.js";
import { registerWorkspaceRoutes } from "./workspaces/routes.js";

/** The product job kinds, registered at module load. */
export const PRODUCT_JOBS = [
  parseCsvJob.kind,
  parsePain001Job.kind,
  parseMt101Job.kind,
  parseXlsxJob.kind,
  structureJob.kind,
  // M2-23: the daily 30-day purge (scheduled) and its per-batch purge.
  retentionSweepJob.kind,
  retentionPurgeJob.kind,
  // M2-20: one chunk (≤ 200 parties) of a payment-file link run.
  linkJob.kind,
  // M2-21: one chunk (≤ 200 transactions) of a pre-flight.
  preflightJob.kind,
  // M2-22: an export of a batch of more than 500 records.
  exportJob.kind,
  // M3-09: the nightly judge-sandbox reset (scheduled), one sandbox's reset, the synthetic check.
  sandboxResetJob.kind,
  sandboxResetWorkspaceJob.kind,
  sandboxCheckJob.kind,
] as const;

export function registerProductRoutes(
  app: OpenAPIHono<AppEnv>,
  deps: { db: Database; rateLimitClock?: Clock },
): void {
  registerWorkspaceRoutes(app, deps);
  registerIngestRoutes(app, deps);
  registerMappingRoutes(app, deps);
  registerStatusRoute(app, deps);
  registerReportRoutes(app, deps);
  registerHealthRoutes(app, deps);
  registerExportRoutes(app, deps);
  // Review (M2-17): the queue, record detail, decisions and bulk approve.
  registerReviewRoutes(app, deps);
  // Linking (M2-20): start a link run, list links, resolve an ambiguous or unmatched party.
  registerLinkingRoutes(app, deps);
  // Pre-flight (M2-21): start a pre-flight, the batch's pre-flight overview, one run.
  registerPreflightRoutes(app, deps);
  registerDeadLetterRoutes(app, deps);
  // M3-09: the pg-boss schedules (owner admin view).
  registerScheduleRoutes(app);
}
