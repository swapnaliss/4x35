// Test support for the public pages (M3-12): render a page under a memory router with a fresh
// QueryClient, and replay `GET /api/v1/legal` from the recorded response (the server test
// `apps/server/test/legal.test.ts` checks this fixture equals the live endpoint).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { vi } from "vitest";
import type { Legal } from "../src/lib/api";
import { AccuracyPage } from "../src/routes/accuracy";
import { AttributionsPage } from "../src/routes/attributions";
import { PrivacyPage } from "../src/routes/privacy";
import recorded from "./fixtures/legal.json";

export const LEGAL = recorded as Legal;

export type Responder = (url: string) => Promise<Response>;

/**
 * Stubs `fetch`: `/api/v1/legal` answers `legal`, `/api/v1/accuracy` answers `accuracy` (M3-07);
 * `/healthz` answers a version; anything else 404s.
 */
export function stubFetch(legal: Responder, accuracy?: Responder): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/v1/legal")) return legal(url);
    if (accuracy && url.startsWith("/api/v1/accuracy")) return accuracy(url);
    if (url === "/healthz") return Response.json({ version: "0.1.0", commit: "unknown" });
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

export const ok = (body: unknown) => async () => Response.json(body);

export function renderAt(path: "/privacy" | "/attributions" | "/accuracy") {
  const root = createRootRoute({ component: Outlet });
  const routes = [
    createRoute({ getParentRoute: () => root, path: "/privacy", component: PrivacyPage }),
    createRoute({ getParentRoute: () => root, path: "/attributions", component: AttributionsPage }),
    createRoute({ getParentRoute: () => root, path: "/accuracy", component: AccuracyPage }),
    createRoute({ getParentRoute: () => root, path: "/sign-in", component: () => null }),
  ];
  const router = createRouter({
    routeTree: root.addChildren(routes),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}
