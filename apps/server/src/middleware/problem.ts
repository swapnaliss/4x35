// RFC 9457 problem details for every auth error (M1-03). One constructor, fixed titles per status, and
// no echo of request content: a body never varies with what the caller sent.
import type { Context } from "hono";

export type ProblemStatus = 400 | 401 | 403 | 404 | 409 | 410 | 413 | 415 | 422 | 429 | 503;

export const PROBLEM_TITLES: Readonly<Record<ProblemStatus, string>> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  410: "Gone",
  413: "Content Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Content",
  429: "Too Many Requests",
  503: "Service Unavailable",
};

export interface Problem {
  /** `about:blank`, or a problem type URI where a client must tell answers apart (M2-02). */
  readonly type: string;
  readonly title: string;
  readonly status: ProblemStatus;
  readonly detail?: string;
}

export function problemBody(status: ProblemStatus, detail?: string, type = "about:blank"): Problem {
  return {
    type,
    title: PROBLEM_TITLES[status],
    status,
    ...(detail === undefined ? {} : { detail }),
  };
}

/** An `application/problem+json` response. `detail` is a constant string, never request content. */
export function problem<S extends ProblemStatus>(
  c: Context,
  status: S,
  detail?: string,
  headers: Record<string, string> = {},
  type?: string,
) {
  return c.json(problemBody(status, detail, type), status, {
    ...headers,
    "content-type": "application/problem+json",
  });
}
