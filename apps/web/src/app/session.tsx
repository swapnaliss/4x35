// Session state for signed-in routes (M1-07): `GET /api/v1/me` through TanStack Query. The CSRF token
// from it goes on every state-changing request. A 401 sends the person to sign-in and back.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";
import { ApiError, api, type Me, setCsrfToken } from "../lib/api";

export const ME_KEY = ["me"] as const;

export function useMe() {
  const q = useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      const me = await api.me();
      setCsrfToken(me.csrfToken);
      return me;
    },
    retry: false,
    staleTime: 60_000,
  });
  return q;
}

/** Same-origin path only; anything else becomes `/` (no open redirect). */
export function safeNext(next: unknown): string {
  return typeof next === "string" && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

/** Sends a 401 to sign-in with `next` = here. `ended` adds "Your session ended". */
export function useSignInRedirect() {
  const navigate = useNavigate();
  const here = useRouterState({ select: (s) => s.location.href });
  const qc = useQueryClient();
  return useCallback(
    (ended: boolean) => {
      qc.removeQueries();
      setCsrfToken(undefined);
      void navigate({
        to: "/sign-in",
        search: { next: here, ...(ended ? { notice: "ended" as const } : {}) },
      });
    },
    [navigate, here, qc],
  );
}

/** Any query error that is a 401 ends the session in the UI. */
export function useEndOnUnauthorized(error: unknown) {
  const redirect = useSignInRedirect();
  useEffect(() => {
    if (error instanceof ApiError && error.status === 401) redirect(true);
  }, [error, redirect]);
}

export type { Me };
