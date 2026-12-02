// Linking data access (M2-20, `.kiro/specs/payment-file-link/design.md`). Every query is a
// workspace-scoped repository method of `@4x35/db` (`forWorkspace`); this module binds them to one
// transaction and adds what linking needs around them: the party scope of a batch's pack, the
// account of a stored record, the stored match key, and the linking audit events.
import { createHash } from "node:crypto";
import {
  type AccountInput,
  CORE_MINIMAL,
  type LinkableRole,
  linkScope,
  type RecordLocation,
} from "@4x35/core";
import { type Executor, forWorkspace, type WorkspaceRepositories } from "@4x35/db";
import { loadPack } from "@4x35/rulepacks";
import { type AuditData, recordAudit } from "../../audit/record.js";
import type { Actor } from "../../workspaces/caller.js";

/** pg-boss job kind of one chunk of a link run. */
export const LINK_JOB = "linking.link";
/** The step of the job key (batch, pack, step, chunk). */
export const LINK_STEP = "link";

const scopes = new Map<string, LinkableRole[]>();

/**
 * The party roles linked for a batch's pack: the roles its rules name (ancestors included), within
 * debtor, creditor, ultimate debtor and ultimate creditor. core-minimal has no rules: all four.
 */
export function partyScopeOf(packId: string, packVersion: string): LinkableRole[] {
  const key = `${packId}@${packVersion}`;
  const hit = scopes.get(key);
  if (hit) return hit;
  const parties =
    packId === CORE_MINIMAL.id
      ? []
      : [
          ...new Set(
            loadPack({ id: packId, version: packVersion }).rules.flatMap((r) => r.parties),
          ),
        ];
  const out = linkScope(parties);
  scopes.set(key, out);
  return out;
}

/** The account a stored record carries (pain.001, MT101 or a master list's account columns). */
export function accountOf(location: unknown): AccountInput | null {
  const loc = location as RecordLocation;
  if (loc.kind === "xml") return loc.account ?? null;
  if (loc.kind === "mt") return loc.account ? { iban: null, other: loc.account } : null;
  if (loc.kind === "cell") return loc.account ?? null;
  return null;
}

/** The stored match key: SHA-256 hex of the key (never the account or the name), "" without one. */
export function storedMatchKey(key: string | null): string {
  return key === null ? "" : createHash("sha256").update(key, "utf8").digest("hex");
}

export interface LinkingRepository {
  readonly repos: WorkspaceRepositories;
  audit(
    actor: Actor,
    action: "links.requested" | "link.resolved",
    subject: string,
    data: AuditData,
  ): Promise<void>;
  /** The PaymentFileLinked event: the server's own audit row when a run's last chunk is written. */
  linked(paymentBatchId: string, data: AuditData): Promise<void>;
}

export function linkingRepository(workspaceId: string, tx: Executor): LinkingRepository {
  return {
    repos: forWorkspace({ workspaceId }, tx),
    audit: async (actor, action, subject, data) => {
      await recordAudit(tx, {
        workspaceId,
        actor: actor.id,
        actorKind: actor.kind,
        action,
        subject,
        data,
      });
    },
    linked: async (paymentBatchId, data) => {
      await recordAudit(tx, {
        workspaceId,
        actor: null,
        actorKind: "system",
        action: "payment_file.linked",
        subject: `batch:${paymentBatchId}`,
        data,
      });
    },
  };
}
