// The web app, served by the API process from `apps/web/dist` (M1-07): one origin, so the session
// cookie (`__Host-`, SameSite=Lax) and the CSRF header work as M1-03 designed them. Mounted before
// the session middleware: a static file never touches the database. Public by design and outside the
// authz matrix (the matrix classifies API routes): the files carry no workspace data. `/api/*`,
// `/healthz` and `/readyz` never reach it. A path with no file extension gets `index.html` (the SPA
// routes, e.g. `/invite`, whose token rides in the URL fragment and so never reaches this server).
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { MiddlewareHandler } from "hono";

/** `apps/web/dist`, resolved from `apps/server/dist/web/static.js` (and from `src/` in tests). */
export const DEFAULT_WEB_DIST = fileURLToPath(new URL("../../../web/dist/", import.meta.url));

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

const RESERVED = /^\/(api|healthz|readyz)(\/|$)/;

/** Security headers on every page and asset. */
const HEADERS: Readonly<Record<string, string>> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** True when `dir/index.html` exists (the web app was built into the image). */
export async function hasWebDist(dir: string = DEFAULT_WEB_DIST): Promise<boolean> {
  return isFile(join(dir, "index.html"));
}

export function webAssets(dir: string = DEFAULT_WEB_DIST): MiddlewareHandler {
  const root = normalize(dir.endsWith(sep) ? dir : `${dir}${sep}`);
  return async (c, next) => {
    const method = c.req.method;
    const path = c.req.path;
    if ((method !== "GET" && method !== "HEAD") || RESERVED.test(path)) return next();
    let decoded: string;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      return next();
    }
    const candidate = normalize(join(root, decoded));
    if (!candidate.startsWith(root)) return next(); // traversal: not ours
    let file = candidate;
    if (extname(decoded) === "" || decoded.endsWith("/")) {
      file = (await isFile(candidate)) ? candidate : join(root, "index.html");
    }
    if (!(await isFile(file))) return next();
    const body = await readFile(file);
    const immutable = file.startsWith(join(root, "assets") + sep);
    const headers = {
      ...HEADERS,
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    };
    if (method === "HEAD") return c.body(null, 200, headers);
    return c.body(new Uint8Array(body), 200, headers);
  };
}
