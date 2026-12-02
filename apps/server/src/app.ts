import type { Database } from "@4x35/db";
import { OpenAPIHono } from "@hono/zod-openapi";
import { registerAccuracyRoutes } from "./accuracy/route.js";
import { authorize } from "./authz/enforce.js";
import { registerIdentityRoutes } from "./identity/routes.js";
import { tokenInRequestGuard } from "./identity/token-auth.js";
import { registerTokenRoutes, TOKEN_IDEMPOTENCY_OPT_OUT } from "./identity/tokens.js";
import { registerLegalRoutes } from "./legal/routes.js";
import { type IdempotencyEnv, idempotency, type OptOut } from "./middleware/idempotency.js";
import { problem } from "./middleware/problem.js";
import { type AuthConfig, type AuthEnv, session } from "./middleware/session.js";
import { registerWorkspaceSettingsRoutes } from "./modules/identity/workspace-settings.js";
import { type BuildInfo, type ReadinessProbe, registerHealth } from "./obs/health.js";
import { type Logger, silentLogger } from "./obs/logger.js";
import { type ObsEnv, requestLogging } from "./obs/request-id.js";
import { registerOpenApi } from "./openapi.js";
import { registerProductRoutes } from "./product.js";
import { securityHeaders } from "./security/headers.js";
import { apiRateLimit, type Clock } from "./security/rate-limit.js";
import { webAssets } from "./web/static.js";

export type { BuildInfo, Health } from "./obs/health.js";

/** Variables every request carries: request id and logger (M1-05), session and workspace (M1-03). */
export type AppEnv = {
  Variables: ObsEnv["Variables"] & IdempotencyEnv["Variables"] & AuthEnv["Variables"];
};

/**
 * POST routes never stored for replay (ADR 0005): their response carries a one-time secret, and a
 * stored replay would keep the raw token in `idempotency_keys` (M1-03 AC 5).
 */
export const IDENTITY_IDEMPOTENCY_OPT_OUT: readonly OptOut[] = [
  {
    path: "/api/v1/workspaces/{id}/invites",
    reason: "the response carries the one-time invite token, which is stored only hashed",
  },
  {
    path: "/api/v1/workspaces/{id}/members/{userId}/reset-link",
    reason: "the response carries the one-time reset token, which is stored only hashed",
  },
  TOKEN_IDEMPOTENCY_OPT_OUT,
];

export interface AppDeps {
  /** The app database. With it, every POST gets `Idempotency-Key` handling (ADR 0005). */
  readonly db?: Database;
  /** Session and CSRF keys. With `db`, the identity API and the authz matrix are installed. */
  readonly auth?: AuthConfig;
  /** POST routes that must not be replayed, each with its reason. */
  readonly idempotencyOptOut?: readonly OptOut[];
  /** Request logs (M1-05). Default: a silent logger; `startProcess` passes the process logger. */
  readonly logger?: Logger;
  /** What `/readyz` checks. Without it, `/readyz` answers 503 (database not configured). */
  readonly readiness?: ReadinessProbe;
  /** The built web app (`apps/web/dist`) to serve on the same origin (M1-07). */
  readonly webDist?: string;
  /** Where the committed accuracy and load reports live (M3-07). Default: `evals/reports/`. */
  readonly accuracyReportsDir?: string;
  /** Production: adds `Strict-Transport-Security` (M1-08). Default false. */
  readonly production?: boolean;
  /** Proxies that append to `X-Forwarded-For` (M1-08 login limits). Default 1. */
  readonly trustedProxyHops?: number;
  /** The rate limiter's time source (M1-08, M3-01). Default `Date.now`; tests pass a controlled one. */
  readonly rateLimitClock?: Clock;
}

export type App = OpenAPIHono<AppEnv>;

/**
 * The HTTP app. Middleware order: request id and log → security headers (set on the way out) →
 * token-in-URL-or-body guard (M3-01) → session → authz matrix (bearer token, or session, CSRF,
 * workspace, role) → per-user / per-token API rate limit (M1-08, M3-01) →
 * `Idempotency-Key` (keyed by the workspace authz resolved) → route.
 */
export function createApp(info: BuildInfo, deps: AppDeps = {}): App {
  const app = new OpenAPIHono<AppEnv>({
    // A body or parameter that fails its schema: a fixed problem, never the zod message (it can
    // quote the input).
    defaultHook: (result, c) => {
      if (!result.success) return problem(c, 400, "The request does not match the API schema.");
    },
  });
  app.use("*", requestLogging(deps.logger ?? silentLogger()));
  app.use("*", securityHeaders({ production: deps.production ?? false }));
  app.use("*", tokenInRequestGuard());
  // Hono's default error handler prints the error (message and stack) to stderr, and a message can
  // carry request content: log the class only, answer a generic 500.
  app.onError((err, c) => {
    c.var.log.error({ err }, "request failed");
    return c.body(
      JSON.stringify({ type: "about:blank", title: "Internal Server Error", status: 500 }),
      500,
      { "content-type": "application/problem+json" },
    );
  });
  // The web app's files: before the session middleware, so a page or asset never touches the database.
  if (deps.webDist !== undefined) app.use("*", webAssets(deps.webDist));
  const identity = deps.db && deps.auth ? { db: deps.db, auth: deps.auth } : undefined;
  if (identity) {
    app.use("*", session(identity));
    app.use("*", authorize(identity));
    app.use("*", apiRateLimit(identity.db, deps.rateLimitClock));
  }
  if (deps.db) {
    app.use(
      "*",
      idempotency({
        db: deps.db,
        optOut: [...IDENTITY_IDEMPOTENCY_OPT_OUT, ...(deps.idempotencyOptOut ?? [])],
      }),
    );
  }
  registerHealth(app, info, deps.readiness);
  // Public facts for the privacy and attributions pages (M3-12): no database, no session.
  registerLegalRoutes(app);
  // The committed accuracy report for the public accuracy page (M3-07): no database, no session.
  registerAccuracyRoutes(
    app,
    deps.accuracyReportsDir ? { reportsDir: deps.accuracyReportsDir } : {},
  );
  if (identity) {
    const routeDeps = {
      ...identity,
      trustedProxyHops: deps.trustedProxyHops ?? 1,
      ...(deps.rateLimitClock ? { rateLimitClock: deps.rateLimitClock } : {}),
    };
    registerIdentityRoutes(app, routeDeps);
    registerTokenRoutes(app, routeDeps);
    registerWorkspaceSettingsRoutes(app, routeDeps);
    registerProductRoutes(app, routeDeps);
  }
  registerOpenApi(app);
  return app;
}
