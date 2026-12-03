// Audit events (M1-08, `.kiro/specs/security-baseline/`, architecture §5 and §8 Repudiation). One
// append-only `audit_events` row per audited action, written with `recordAudit` inside the action's
// own transaction: a rolled-back action leaves no row, and a committed one exactly one.
//
// The row holds who (actor id and kind), what (a fixed action name), on what (a subject made of ids
// only: `batch:<uuid>`) and `data_hash` = SHA-256 of the canonical JSON of the action's data (object
// keys sorted, P-audit-hash-stable). The data itself is never stored: an email enters it only as its
// own SHA-256, and no address, file name or file content is ever passed in.
import { createHash } from "node:crypto";
import { stableStringify } from "@4x35/core";
import { type AuditEventRow, type Executor, forWorkspace, systemRepository } from "@4x35/db";

export const AUDIT_ACTIONS = [
  "auth.login.succeeded",
  "auth.login.failed",
  "auth.logout",
  "invite.created",
  "invite.accepted",
  "reset_link.issued",
  "reset_link.used",
  "member.role_changed",
  "batch.uploaded",
  // Column mapping (M2-05): roles, pack and form confirmed; the batch starts parsing.
  "batch.mapping_confirmed",
  "export.created",
  "export.downloaded",
  // API tokens (M3-01): issue and revoke by an owner's session; use (first per UTC day) by the token.
  "token.created",
  "token.used",
  "token.revoked",
  // The optional LLM step (M2-14): an owner turned it on or off for the workspace.
  "workspace.llm_opt_in_changed",
  // Review (M2-17): one decision on a record, or one bulk approve. The data names the batch's move to
  // `reviewed` (every record settled) or back to `ready_for_review` when the decision caused one.
  "decision.recorded",
  "decision.bulk_approved",
  // Linking (M2-20): a link run was asked for (payment batch against a master list), and a person
  // resolved an ambiguous or unmatched party (a master record, or keep the original address).
  "links.requested",
  "link.resolved",
  // Pre-flight (M2-21): a pre-flight of a payment file against one pack version was asked for.
  "preflight.requested",
] as const;
/** Actions the server takes itself, with actor kind `system` and no actor id (M2-23). */
// M2-20: `payment_file.linked` (the PaymentFileLinked event) when every chunk of a link run is written.
// M2-21: `preflight.completed` (the PreflightCompleted event) when a pre-flight run is written.
export const SYSTEM_AUDIT_ACTIONS = [
  "batch.purged",
  "payment_file.linked",
  "preflight.completed",
  // M3-09: a judge sandbox was reset to its seed; the daily synthetic core-flow check ran.
  "sandbox.reset",
  "sandbox.check",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number] | (typeof SYSTEM_AUDIT_ACTIONS)[number];

/** Data hashed into `data_hash`: plain JSON of ids, codes, counts and hashes, never content. */
export type AuditData = Readonly<
  Record<string, string | number | boolean | null | readonly string[]>
>;

export interface AuditInput {
  /** Null for an identity event outside any workspace (sign-in, sign-out). */
  readonly workspaceId: string | null;
  /** The acting user; null for a failed sign-in with an unknown email. */
  readonly actor: string | null;
  /** `system` only for `SYSTEM_AUDIT_ACTIONS`, with a null actor. */
  readonly actorKind: "session" | "token" | "system";
  readonly action: AuditAction;
  /** Ids only: `user:<uuid>`, `invite:<uuid>`, `batch:<uuid>`, `record:<uuid>`, `export:<uuid>`, `link:<uuid>`, `login`. */
  readonly subject: string;
  readonly data: AuditData;
}

/** The subject forms the audit log accepts: a kind and a UUID, or a fixed word. */
const SUBJECT =
  /^((user|invite|reset|batch|record|export|workspace|token|link):[0-9a-f-]{36}|login)$/;

/** SHA-256 hex of the canonical JSON (keys sorted at every level) of `data`. */
export function auditHash(
  data: unknown,
  stringify: (v: unknown) => string = stableStringify,
): string {
  return createHash("sha256").update(stringify(data)).digest("hex");
}

/** SHA-256 hex of an email (trimmed, lower-cased): the only form an email takes in audit data. */
export function emailHash(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

/** Writes one audit row through the caller's transaction (`tx`) and returns it. */
export async function recordAudit(tx: Executor, input: AuditInput): Promise<AuditEventRow> {
  if (!SUBJECT.test(input.subject)) throw new Error("audit: subject must be ids only");
  const systemAction = (SYSTEM_AUDIT_ACTIONS as readonly string[]).includes(input.action);
  if ((input.actorKind === "system") !== systemAction || (systemAction && input.actor !== null)) {
    throw new Error("audit: actor kind system goes with a system action and no actor");
  }
  const row = {
    actorId: input.actor,
    actorKind: input.actorKind,
    action: input.action,
    subject: input.subject,
    dataHash: auditHash(input.data),
  };
  if (input.workspaceId === null) return systemRepository(tx).identityAudit.insert(row);
  return forWorkspace({ workspaceId: input.workspaceId }, tx).auditEvents.insert(row);
}
