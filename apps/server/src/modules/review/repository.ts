// Review data access (M2-17, `.kiro/specs/review/design.md`). Every query is a workspace-scoped
// repository method of `@4x35/db` (`forWorkspace`); this module binds them to one transaction and adds
// what the review service needs around them: the batch pack's element-map policy and charset, the
// record's pain.001 version, and the review audit events.
import {
  type CharsetId,
  CORE_MINIMAL,
  isMessageVersion,
  type MessageVersion,
  type PlacementPack,
  type RecordLocation,
} from "@4x35/core";
import { type Executor, forWorkspace, type WorkspaceRepositories } from "@4x35/db";
import { loadPack } from "@4x35/rulepacks";
import { type AuditData, recordAudit } from "../../audit/record.js";
import type { Actor } from "../../workspaces/caller.js";

export interface ReviewPack {
  readonly placement: PlacementPack;
  readonly charset: CharsetId | null;
}

const packs = new Map<string, ReviewPack>();

/**
 * The batch pack as review needs it: its AdrLine overflow policy per message version and its
 * character set. core-minimal declares neither (no overflow, no charset); a rule pack is read from
 * `packages/rulepacks/packs/` once per process.
 */
export function reviewPackOf(id: string, version: string): ReviewPack {
  const key = `${id}@${version}`;
  const hit = packs.get(key);
  if (hit) return hit;
  let out: ReviewPack;
  if (id === CORE_MINIMAL.id) {
    out = { placement: { id, version, messageVersions: {} }, charset: null };
  } else {
    const p = loadPack({ id, version });
    out = {
      placement: { id: p.id, version: p.version, messageVersions: p.messageVersions },
      charset: p.charset,
    };
  }
  packs.set(key, out);
  return out;
}

/** The pain.001 version of the file a record came from, or null (CSV, XLSX, MT101). */
export function messageVersionOf(location: RecordLocation): MessageVersion | null {
  if (location.kind !== "xml") return null;
  const v = location.context?.version;
  return isMessageVersion(v) ? v : null;
}

export interface ReviewRepository {
  readonly repos: WorkspaceRepositories;
  /** One review audit event in this transaction: ids, codes and counts only (M1-08). */
  audit(
    actor: Actor,
    action: "decision.recorded" | "decision.bulk_approved",
    subject: string,
    data: AuditData,
  ): Promise<void>;
}

export function reviewRepository(workspaceId: string, tx: Executor): ReviewRepository {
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
  };
}
