// Security headers on every response (M1-08 scope 9): pages, assets, API answers, problems and
// downloads alike. The policy allows this origin only and no inline script (`script-src 'self'`);
// inline styles stay allowed for the web app's component library (style attributes, not script).
// HSTS is sent in production only, where the app is served over HTTPS. A download sets its own
// `Content-Disposition: attachment` (export routes).
import type { MiddlewareHandler } from "hono";

export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

export const HSTS = "max-age=31536000; includeSubDomains";

export function securityHeaderValues(production: boolean): Readonly<Record<string, string>> {
  return {
    "content-security-policy": CONTENT_SECURITY_POLICY,
    "x-content-type-options": "nosniff",
    "referrer-policy": "same-origin",
    "x-frame-options": "DENY",
    ...(production ? { "strict-transport-security": HSTS } : {}),
  };
}

/** Sets the headers after the handler ran, so no route (or error path) can leave one out. */
export function securityHeaders(opts: { production: boolean }): MiddlewareHandler {
  const values = Object.entries(securityHeaderValues(opts.production));
  return async (c, next) => {
    await next();
    for (const [k, v] of values) c.res.headers.set(k, v);
  };
}
