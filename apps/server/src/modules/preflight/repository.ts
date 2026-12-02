// Pre-flight data access (M2-21, `.kiro/specs/preflight/design.md`). Every query is a
// workspace-scoped repository method of `@4x35/db` (`forWorkspace`); this module binds them to one
// transaction and adds what pre-flight needs around them: reading the payment file, assembling the
// pure core input (parties, transactions and the M2-20 links with their master records), the XSD
// text, and the pre-flight audit events.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type AddressForm,
  type AppliedField,
  type MessageVersion,
  type PreflightLink,
  type PreflightParty,
  type PreflightTransaction,
  type RecordLocation,
  type RuleAddress,
  STRUCTURED_ELEMENTS,
  type StructuredElement,
} from "@4x35/core";
import { type Executor, forWorkspace, type WorkspaceRepositories } from "@4x35/db";
import { type Pain001Document, readPain001, XSD_FILES } from "@4x35/formats";
import { type AuditData, recordAudit } from "../../audit/record.js";
import type { Actor } from "../../workspaces/caller.js";

/** pg-boss job kind of one chunk (≤ 200 transactions) of a pre-flight. */
export const PREFLIGHT_JOB = "preflight.run";
/** The step of the job key: one step per requested pre-flight, so a re-run is a new key. */
export const preflightStep = (jobId: string): string => `preflight.${jobId}`;

/** `schemas/xsd/` at the repository root: the same depth from `src/modules/preflight/` and `dist/modules/preflight/`. */
export const DEFAULT_XSD_DIR = fileURLToPath(
  new URL("../../../../../schemas/xsd/", import.meta.url),
);

let xsdDir = DEFAULT_XSD_DIR;
const xsdCache = new Map<MessageVersion, string | null>();

/** The XSD text of a version (filled by `scripts/fetch-xsd.sh`), or null when it is not there. */
export function xsdText(version: MessageVersion): string | null {
  if (xsdCache.has(version)) return xsdCache.get(version) ?? null;
  let text: string | null;
  try {
    text = readFileSync(`${xsdDir}${XSD_FILES[version]}`, "utf8");
  } catch {
    text = null;
  }
  xsdCache.set(version, text);
  return text;
}

/** Test seam: reads XSDs from another directory; returns a function that restores the default. */
export function configureXsdDir(dir: string): () => void {
  const previous = xsdDir;
  xsdDir = dir.endsWith("/") ? dir : `${dir}/`;
  xsdCache.clear();
  return () => {
    xsdDir = previous;
    xsdCache.clear();
  };
}

/** The payment file read from the batch's bytes, or null when it is not a readable pain.001. */
export function readPaymentFile(bytes: Uint8Array): Pain001Document | null {
  if (bytes.length === 0) return null;
  const read = readPain001(bytes);
  return read.ok ? read.document : null;
}

const STRUCTURED: ReadonlySet<string> = new Set(STRUCTURED_ELEMENTS);

/** A party's address exactly as the file holds it (each `PstlAdr` child under its element). */
export function fileAddress(p: Pain001Document["parties"][number]): RuleAddress {
  const fields: Partial<Record<StructuredElement, string>> = {};
  const adrLine: string[] = [];
  p.lineElements.forEach((element, i) => {
    const value = p.originalLines[i] ?? "";
    if (element === "AdrLine") adrLine.push(value);
    else if (STRUCTURED.has(element)) fields[element as StructuredElement] = value;
  });
  return { ...(p.name ? { name: p.name } : {}), fields, adrLine };
}

/** What a run needs besides the pack: the file, its parties and transactions, and the links. */
export interface LoadedInput {
  readonly doc: Pain001Document;
  readonly parties: PreflightParty[];
  readonly transactions: PreflightTransaction[];
  readonly links: PreflightLink[];
  /** Party id → the file's party (layout and byte range for the splice). */
  readonly fileParty: ReadonlyMap<string, Pain001Document["parties"][number]>;
  readonly linkRun: {
    readonly id: string;
    readonly masterBatchId: string;
    readonly status: string;
  } | null;
}

/**
 * Assembles the core input for one payment batch. Parties are keyed by their record id (the record
 * whose stored range starts at the party's `PstlAdr`); links come from the batch's latest link run
 * (M2-20), with each linked master record's status and latest Proposal.
 */
export async function loadInput(
  repos: WorkspaceRepositories,
  batchId: string,
  doc: Pain001Document,
): Promise<LoadedInput> {
  const records = await repos.records.listByBatch(batchId);
  const byStart = new Map<number, string>();
  for (const r of records) {
    const loc = r.location as RecordLocation;
    if (loc.kind === "xml") byStart.set(loc.byteStart, r.id);
  }
  const fileParty = new Map<string, Pain001Document["parties"][number]>();
  const parties: PreflightParty[] = doc.parties.map((p) => {
    const id = byStart.get(p.location.byteStart) ?? `byte-${p.location.byteStart}`;
    fileParty.set(id, p);
    return {
      id,
      order: p.location.byteStart,
      role: p.partyRole,
      pmtInfIndex: p.location.pmtInfIndex,
      txIndex: p.location.txIndex,
      name: p.name,
      address: fileAddress(p),
      bic: p.account.bic,
    };
  });
  const transactions: PreflightTransaction[] = doc.transactions.map((t) => ({
    pmtInfIndex: t.pmtInfIndex,
    txIndex: t.txIndex,
    endToEndId: t.endToEndId,
    amount: t.amount,
    currency: t.currency,
    serviceLevel: t.serviceLevel,
    debtorAgentBic: t.debtorAgentBic,
    debtorAccountCountry: t.debtorAccountCountry,
    creditorAccountCountry: t.creditorAccountCountry,
  }));

  const run = await repos.linkRuns.latestByBatch(batchId);
  if (!run) return { doc, parties, transactions, links: [], fileParty, linkRun: null };
  const master = await repos.batches.getSummary(run.masterBatchId);
  const rows = await repos.paymentFileLinks.listByRun(run.id);
  const masterIds = [
    ...new Set(rows.flatMap((l) => (l.masterRecordId === null ? [] : [l.masterRecordId]))),
  ];
  const masterRecords = new Map(
    (await repos.records.listByBatch(run.masterBatchId)).map((r) => [r.id, r]),
  );
  const proposals = new Map(
    (await repos.proposals.latestByRecords(run.masterBatchId, masterIds)).map((p) => [
      p.recordId,
      p,
    ]),
  );
  const form: AddressForm = master?.form === "structured" ? "structured" : "hybrid";
  const links: PreflightLink[] = rows.flatMap((l): PreflightLink[] => {
    if (l.partyRecordId === null) return [];
    const m = l.masterRecordId === null ? undefined : masterRecords.get(l.masterRecordId);
    const p = l.masterRecordId === null ? undefined : proposals.get(l.masterRecordId);
    return [
      {
        partyId: l.partyRecordId,
        status: l.status as PreflightLink["status"],
        masterRecordId: l.masterRecordId,
        masterStatus: m?.status ?? null,
        fields: p ? ((p.fields as AppliedField[]) ?? null) : null,
        form,
        resolution:
          l.resolution === "master_record" || l.resolution === "keep_original"
            ? l.resolution
            : null,
      },
    ];
  });
  return {
    doc,
    parties,
    transactions,
    links,
    fileParty,
    linkRun: { id: run.id, masterBatchId: run.masterBatchId, status: run.status },
  };
}

export interface PreflightRepository {
  readonly repos: WorkspaceRepositories;
  audit(
    actor: Actor,
    action: "preflight.requested",
    subject: string,
    data: AuditData,
  ): Promise<void>;
  /** The PreflightCompleted event: the server's own audit row when a run is written. */
  completed(batchId: string, data: AuditData): Promise<void>;
}

export function preflightRepository(workspaceId: string, tx: Executor): PreflightRepository {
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
    completed: async (batchId, data) => {
      await recordAudit(tx, {
        workspaceId,
        actor: null,
        actorKind: "system",
        action: "preflight.completed",
        subject: `batch:${batchId}`,
        data,
      });
    },
  };
}
