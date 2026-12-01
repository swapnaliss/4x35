// The caller of a workspace route, as `authorize` resolved it (M1-03): the workspace from the path
// and the session's user, or (M3-01) the API token of a bearer request. Never an id from the body or
// the query.
import type { ApiTokenRow } from "@4x35/db";

/** Who acts: a signed-in user (`session`) or an API token (`token`), as audit and decisions name it. */
export interface Actor {
  readonly kind: "session" | "token";
  /** A user id (`session`) or an API token id (`token`). */
  readonly id: string;
}

export interface Caller {
  readonly workspaceId: string;
  /**
   * The session's user; for a token, the user who issued it (a token upload records its issuer as
   * the batch's creator, since `batches.created_by` names a user).
   */
  readonly userId: string;
  readonly actor: Actor;
}

export function callerOf(c: {
  var: { workspaceId?: string; userId?: string; token?: ApiTokenRow };
}): Caller {
  const { workspaceId, userId, token } = c.var;
  if (workspaceId !== undefined && token !== undefined && token.createdBy !== null) {
    return { workspaceId, userId: token.createdBy, actor: { kind: "token", id: token.id } };
  }
  if (workspaceId === undefined || userId === undefined) {
    throw new Error("workspace route reached without session and workspace context");
  }
  return { workspaceId, userId, actor: { kind: "session", id: userId } };
}
