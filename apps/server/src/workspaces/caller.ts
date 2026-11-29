// The caller of a workspace route, as `authorize` resolved it (M1-03): the workspace from the path
// and the session's user. Never an id from the body or the query.
export interface Caller {
  readonly workspaceId: string;
  readonly userId: string;
}

export function callerOf(c: { var: { workspaceId?: string; userId?: string } }): Caller {
  const { workspaceId, userId } = c.var;
  if (workspaceId === undefined || userId === undefined) {
    throw new Error("workspace route reached without session and workspace context");
  }
  return { workspaceId, userId };
}
