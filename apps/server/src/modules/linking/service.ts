// Linking service (M2-20, `.kiro/specs/payment-file-link/design.md`). Each action runs in one
// transaction: starting a run inserts it and enqueues its chunk jobs together (ADR 0006), and a
// resolution locks the link, records the choice and writes one audit event. A refusal writes nothing.
import {
  type BatchStatus,
  chunk as chunkIds,
  ELEMENTS,
  type Element,
  isApplicable,
  type LinkStatus,
  maskAccount,
  type RecordStatus,
} from "@4x35/core";
import {
  type Database,
  type PaymentFileLinkRow,
  type ProposalRow,
  type RecordRow,
  withTx,
} from "@4x35/db";
import { fanOut } from "../../jobs/enqueue.js";
import type { Caller } from "../../workspaces/caller.js";
import { accountOf, LINK_JOB, LINK_STEP, linkingRepository, partyScopeOf } from "./repository.js";

/** Batch states whose records are all written (parsing is over and the batch is not gone). */
const PARSED: readonly BatchStatus[] = [
  "parsed",
  "structuring",
  "ready_for_review",
  "reviewed",
  "exported",
];

export interface RunJson {
  readonly id: string;
  readonly masterBatchId: string;
  readonly masterBatchName: string | null;
  readonly status: "queued" | "done";
  readonly chunks: number;
  readonly chunksDone: number;
  readonly createdAt: string;
  readonly finishedAt: string | null;
}

export type StartOutcome =
  | { readonly kind: "missing" }
  | { readonly kind: "wrong_kind"; readonly which: "payment" | "master" }
  | { readonly kind: "not_parsed"; readonly which: "payment" | "master" }
  | { readonly kind: "ok"; readonly created: boolean; readonly run: RunJson };

function runJson(
  r: {
    id: string;
    masterBatchId: string;
    status: string;
    chunks: number;
    doneChunks: number[];
    createdAt: Date;
    finishedAt: Date | null;
  },
  masterBatchName: string | null,
): RunJson {
  return {
    id: r.id,
    masterBatchId: r.masterBatchId,
    masterBatchName,
    status: r.status === "done" ? "done" : "queued",
    chunks: r.chunks,
    chunksDone: new Set(r.doneChunks).size,
    createdAt: r.createdAt.toISOString(),
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
  };
}

/** Starts (or returns) the link run of a payment batch against a master list of the workspace. */
export async function startLinkRun(
  db: Database,
  caller: Caller,
  paymentBatchId: string,
  masterBatchId: string,
): Promise<StartOutcome> {
  return withTx(db, async (tx): Promise<StartOutcome> => {
    const { repos, audit } = linkingRepository(caller.workspaceId, tx);
    const payment = await repos.batches.lock(paymentBatchId);
    const master = await repos.batches.get(masterBatchId);
    if (!payment || !master) return { kind: "missing" };
    if (payment.kind !== "payment_file") return { kind: "wrong_kind", which: "payment" };
    if (master.kind !== "master_list") return { kind: "wrong_kind", which: "master" };
    if (!PARSED.includes(payment.status as BatchStatus)) {
      return { kind: "not_parsed", which: "payment" };
    }
    if (!PARSED.includes(master.status as BatchStatus)) {
      return { kind: "not_parsed", which: "master" };
    }
    const scope: readonly string[] = partyScopeOf(payment.packId, payment.packVersion);
    const ids = (await repos.records.listByBatch(payment.id))
      .filter((r) => scope.includes(r.partyRole))
      .map((r) => r.id)
      .sort();
    const packRef = `${payment.packId}@${payment.packVersion}`;
    const { row, created } = await repos.linkRuns.insertOrGet({
      paymentBatchId: payment.id,
      masterBatchId: master.id,
      packRef,
      chunks: chunkIds(ids).length,
      createdBy: caller.userId,
    });
    if (created) {
      await fanOut(tx, payment.id, LINK_STEP, ids, {
        kind: LINK_JOB,
        packRef,
        payload: (partyRecordIds, chunk) => ({
          workspaceId: caller.workspaceId,
          runId: row.id,
          chunk,
          partyRecordIds,
        }),
      });
      await audit(caller.actor, "links.requested", `batch:${payment.id}`, {
        runId: row.id,
        masterBatchId: master.id,
        parties: ids.length,
        chunks: row.chunks,
      });
    }
    return { kind: "ok", created, run: runJson(row, master.fileName ?? null) };
  });
}

export interface CandidateJson {
  readonly recordId: string;
  readonly name: string | null;
  readonly maskedAccount: string | null;
  readonly recordStatus: RecordStatus;
  /** The master record's latest proposal as address lines, or null when it has none yet. */
  readonly proposedLines: string[] | null;
}

export interface LinkItemJson {
  readonly id: string;
  readonly status: LinkStatus;
  readonly partyRecordId: string | null;
  readonly partyRole: string;
  readonly partyName: string | null;
  readonly maskedAccount: string | null;
  /** The linked master record (matched, or picked by a person), else null. */
  readonly masterRecordId: string | null;
  /** True only when the linked master record is approved or edited (L2). */
  readonly applied: boolean;
  readonly resolution: {
    readonly choice: "master_record" | "keep_original";
    readonly masterRecordId: string | null;
    readonly actorKind: "session" | "token";
    readonly actorId: string;
    readonly at: string;
  } | null;
  readonly candidates: CandidateJson[];
}

export interface LinkCounts {
  readonly matched: number;
  readonly ambiguous: number;
  readonly none: number;
  /** Matched to a master record that is not approved or edited yet: not applied until approved. */
  readonly notApplied: number;
  /** Ambiguous or none links nobody has resolved yet. */
  readonly open: number;
}

/** Address lines of a proposal: one line per group, in reading order (display only). */
const LINE_GROUPS: readonly (readonly Element[])[] = [
  ["AdrLine"],
  ["BldgNm", "Flr", "Room"],
  ["StrtNm", "BldgNb"],
  ["PstBx"],
  ["DstrctNm", "TwnLctnNm"],
  ["PstCd", "TwnNm"],
  ["CtrySubDvsn"],
  ["Ctry"],
] as const;

export function proposedLines(p: ProposalRow | undefined): string[] | null {
  if (!p) return null;
  const fields = (p.fields as { element: Element; index: number; value: string }[]) ?? [];
  if (fields.length === 0) return null;
  const out: string[] = [];
  for (const group of LINE_GROUPS) {
    if (group[0] === "AdrLine") {
      for (const f of fields
        .filter((x) => x.element === "AdrLine")
        .sort((a, b) => a.index - b.index)) {
        out.push(f.value);
      }
      continue;
    }
    const parts = group.flatMap((e) =>
      fields.filter((f) => f.element === e && ELEMENTS.includes(e)).map((f) => f.value),
    );
    if (parts.length > 0) out.push(parts.join(" "));
  }
  return out;
}

function locationOrder(r: RecordRow | undefined): number {
  const loc = r?.location as { byteStart?: number; row?: number } | undefined;
  return loc?.byteStart ?? loc?.row ?? Number.MAX_SAFE_INTEGER;
}

/** Sort rank: open ambiguous, open none, resolved, then matched (the screen spec's order). */
function rank(l: PaymentFileLinkRow): number {
  if (l.resolution === null && l.status === "ambiguous") return 0;
  if (l.resolution === null && l.status === "none") return 1;
  if (l.status !== "matched") return 2;
  return 3;
}

export type ListOutcome =
  | { readonly kind: "missing" }
  | {
      readonly kind: "ok";
      readonly run: RunJson | null;
      readonly counts: LinkCounts;
      readonly items: LinkItemJson[];
    };

const ZERO: LinkCounts = { matched: 0, ambiguous: 0, none: 0, notApplied: 0, open: 0 };

/** The latest run of a payment batch, its counts and its links (optionally one status). */
export async function listLinks(
  db: Database,
  caller: Caller,
  paymentBatchId: string,
  status?: LinkStatus,
): Promise<ListOutcome> {
  return withTx(db, async (tx): Promise<ListOutcome> => {
    const { repos } = linkingRepository(caller.workspaceId, tx);
    const payment = await repos.batches.getSummary(paymentBatchId);
    if (!payment) return { kind: "missing" };
    const run = await repos.linkRuns.latestByBatch(payment.id);
    if (!run) return { kind: "ok", run: null, counts: ZERO, items: [] };
    const master = await repos.batches.getSummary(run.masterBatchId);
    const links = await repos.paymentFileLinks.listByRun(run.id);
    const parties = new Map((await repos.records.listByBatch(payment.id)).map((r) => [r.id, r]));
    const masters = new Map(
      (await repos.records.listByBatch(run.masterBatchId)).map((r) => [r.id, r]),
    );
    const wanted = [
      ...new Set(
        links.flatMap((l) => [
          ...l.candidateIds,
          ...(l.masterRecordId === null ? [] : [l.masterRecordId]),
        ]),
      ),
    ];
    const proposals = new Map(
      (await repos.proposals.latestByRecords(run.masterBatchId, wanted)).map((p) => [
        p.recordId,
        p,
      ]),
    );
    const candidate = (id: string): CandidateJson[] => {
      const m = masters.get(id);
      if (!m) return [];
      return [
        {
          recordId: m.id,
          name: m.name,
          maskedAccount: maskAccount(accountOf(m.location)),
          recordStatus: m.status as RecordStatus,
          proposedLines: proposedLines(proposals.get(m.id)),
        },
      ];
    };
    const applied = (l: PaymentFileLinkRow) => {
      const m = l.masterRecordId === null ? undefined : masters.get(l.masterRecordId);
      return m !== undefined && isApplicable(m.status);
    };
    const counts: LinkCounts = {
      matched: links.filter((l) => l.status === "matched").length,
      ambiguous: links.filter((l) => l.status === "ambiguous").length,
      none: links.filter((l) => l.status === "none").length,
      // A subset of `matched` (the screen reads it "of the matched"); a party a person linked to a
      // record not yet approved says so on its own row.
      notApplied: links.filter((l) => l.status === "matched" && !applied(l)).length,
      open: links.filter((l) => l.status !== "matched" && l.resolution === null).length,
    };
    const items = links
      .filter((l) => status === undefined || l.status === status)
      .sort(
        (a, b) =>
          rank(a) - rank(b) ||
          locationOrder(parties.get(a.partyRecordId ?? "")) -
            locationOrder(parties.get(b.partyRecordId ?? "")) ||
          a.id.localeCompare(b.id),
      )
      .map((l): LinkItemJson => {
        const party = l.partyRecordId === null ? undefined : parties.get(l.partyRecordId);
        const ids =
          l.status === "ambiguous"
            ? l.candidateIds
            : l.status === "matched" && l.masterRecordId !== null
              ? [l.masterRecordId]
              : [];
        return {
          id: l.id,
          status: l.status as LinkStatus,
          partyRecordId: l.partyRecordId,
          partyRole: party?.partyRole ?? "party",
          partyName: party?.name ?? null,
          maskedAccount: maskAccount(accountOf(party?.location ?? l.partyLocation)),
          masterRecordId: l.masterRecordId,
          applied: applied(l),
          resolution:
            l.resolution === null || l.resolvedAt === null || l.resolvedBy === null
              ? null
              : {
                  choice: l.resolution as "master_record" | "keep_original",
                  masterRecordId: l.masterRecordId,
                  actorKind: l.resolvedActorKind === "token" ? "token" : "session",
                  actorId: l.resolvedBy,
                  at: l.resolvedAt.toISOString(),
                },
          candidates: ids.flatMap(candidate),
        };
      });
    return { kind: "ok", run: runJson(run, master?.fileName ?? null), counts, items };
  });
}

export type ResolveRefusal = "not_open" | "not_a_candidate" | "already_resolved";

export type ResolveOutcome =
  | { readonly kind: "missing" }
  | { readonly kind: "refused"; readonly reason: ResolveRefusal }
  | {
      readonly kind: "ok";
      readonly changed: boolean;
      readonly link: {
        readonly id: string;
        readonly status: LinkStatus;
        readonly masterRecordId: string | null;
        readonly resolution: "master_record" | "keep_original";
        readonly resolvedAt: string;
      };
    };

/** A person's choice on an ambiguous or unmatched link: one of its candidates, or keep the original. */
export async function resolveLink(
  db: Database,
  caller: Caller,
  linkId: string,
  masterRecordId: string | null,
  now: Date = new Date(),
): Promise<ResolveOutcome> {
  return withTx(db, async (tx): Promise<ResolveOutcome> => {
    const { repos, audit } = linkingRepository(caller.workspaceId, tx);
    const link = await repos.paymentFileLinks.lock(linkId);
    if (!link) return { kind: "missing" };
    if (link.status === "matched") return { kind: "refused", reason: "not_open" };
    if (masterRecordId !== null && !link.candidateIds.includes(masterRecordId)) {
      return { kind: "refused", reason: "not_a_candidate" };
    }
    const shape = (l: PaymentFileLinkRow, changed: boolean): ResolveOutcome => ({
      kind: "ok",
      changed,
      link: {
        id: l.id,
        status: l.status as LinkStatus,
        masterRecordId: l.masterRecordId,
        resolution: l.resolution === "master_record" ? "master_record" : "keep_original",
        resolvedAt: (l.resolvedAt ?? now).toISOString(),
      },
    });
    if (link.resolution !== null) {
      // The same choice again is a no-op; another choice is a conflict (reload and see theirs).
      return link.masterRecordId === masterRecordId
        ? shape(link, false)
        : { kind: "refused", reason: "already_resolved" };
    }
    const row = await repos.paymentFileLinks.resolve(link.id, {
      masterRecordId,
      actorId: caller.actor.id,
      actorKind: caller.actor.kind,
      at: now,
    });
    if (!row) throw new Error("linking: the locked link changed");
    await audit(caller.actor, "link.resolved", `link:${row.id}`, {
      paymentBatchId: row.paymentBatchId,
      runId: row.runId,
      status: row.status,
      choice: masterRecordId === null ? "keep_original" : "master_record",
      masterRecordId,
    });
    return shape(row, true);
  });
}
