// Export service (M2-22, `.kiro/specs/export/`, ADR 0004/0010/0011). One export request builds every
// artefact of the batch from its stored bytes and writes them as new `exports` rows that share one
// `set_id`, plus the `export.created` audit event (ExportCreated), and moves the batch to `exported`
// along a drawn edge, all in one transaction. The original upload's bytes are never modified.
//   master list (CSV, XLSX)  original, findings-csv (CSV only, M1-07), corrected-list, audit-csv/json
//   pain.001 (.03, .09)      original, payment-file (byte splice of PstlAdr from the latest pre-flight
//                            run, XSD-checked before it is stored), audit-csv/json; .12 is read-only
//   MT101                    original, payment-file (the M2-04 writer, address fields only), audit
// A batch of more than 500 records is built by the `export.build` job instead of the request.
import { randomBytes } from "node:crypto";
import {
  type AuditArtefact,
  type AuditField,
  type AuditRecordInput,
  type AuditSignature,
  auditReportCsv,
  auditReportJson,
  type BatchStatus,
  buildMasterList,
  buildPaymentFile,
  canTransitionBatch,
  type MessageVersion,
  type PartySplice,
  paymentFileRefusal,
  planMasterList,
  type RecordLocation,
  type TargetForm,
} from "@4x35/core";
import type { BatchRow, Executor, ExportRow, ProposalRow, RecordRow } from "@4x35/db";
import {
  type Mt101AddressFields,
  readMt101,
  renderField50F,
  renderField59F,
  replaceMsgId,
  splice,
  spliceFields,
  validateXsd,
  writeCsv,
  writeXlsx,
} from "@4x35/formats";
import { buildFindingsCsv } from "../../export/build.js";
import { checkCsv } from "../../ingest/csv.js";
import { sha256Hex } from "../../ingest/upload.js";
import { batchPack } from "../../packs/batch-pack.js";
import type { Actor } from "../../workspaces/caller.js";
import type { RunParty, RunSummaryData, StoredResults } from "../preflight/job.js";
import { readPaymentFile, xsdText } from "../preflight/repository.js";
import { type ExportRepository, exportRepository } from "./repository.js";

/** Records above which the export runs as a job instead of in the request (ticket scope 5). */
export const IN_REQUEST_MAX_RECORDS = 500;
/** pg-boss kind of the export job. */
export const EXPORT_JOB = "export.build";

/** Master-list states an export is built from: structuring is done. */
const LIST_STATES: readonly string[] = ["ready_for_review", "reviewed", "exported"];
/** Payment-file states: parsed and not gone (the pre-flight run is what is exported). */
const PAYMENT_STATES: readonly string[] = [
  "parsed",
  "structuring",
  "ready_for_review",
  "reviewed",
  "exported",
];

/** The order artefacts are listed in. */
const KIND_ORDER = [
  "payment-file",
  "corrected-list",
  "audit-csv",
  "audit-json",
  "original",
  "findings-csv",
] as const;

export interface ExportRequest {
  /** The user confirmed that the address edit invalidates the file's XML signature. */
  readonly confirmSignature: boolean;
  /** Replace `GrpHdr/MsgId` with a new one (signed files only, after the confirmation). */
  readonly newMsgId: boolean;
}

export interface ExportCaller {
  readonly workspaceId: string;
  readonly actor: Actor;
}

export type ExportRefusal =
  | "missing"
  | "gone"
  | "not_ready"
  | "no_preflight"
  | "signature_unconfirmed"
  | "msgid_unsigned";

export type ExportOutcome =
  | { readonly kind: "done"; readonly setId: string; readonly rows: ExportRow[] }
  | { readonly kind: "queued"; readonly setId: string }
  | { readonly kind: "refused"; readonly reason: ExportRefusal };

/** The download file name: the original name plus a suffix (`contractors.corrected.csv`). */
export function downloadName(fileName: string | null, kind: string): string {
  const name = (fileName ?? "batch").replace(/[^\w.\- ]+/g, "_");
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot + 1) : "";
  const suffix: Record<string, string> = {
    original: ext,
    "findings-csv": "findings.csv",
    "payment-file": `corrected.${ext}`,
    "corrected-list": `corrected.${ext}`,
    "audit-csv": "audit.csv",
    "audit-json": "audit.json",
  };
  return kind === "original" ? name : `${stem}.${suffix[kind] ?? kind}`;
}

/** The media type of an artefact's download. */
export function contentType(kind: string, format: string): string {
  if (kind === "audit-json") return "application/json; charset=utf-8";
  if (kind === "audit-csv" || kind === "findings-csv") return "text/csv; charset=utf-8";
  if (format === "xlsx") return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (format === "pain001") return "application/xml";
  if (format === "mt101") return "text/plain";
  return "text/csv";
}

const locationText = (loc: RecordLocation, role: string): string => {
  if (loc.kind === "cell") return `${loc.sheet ? `${loc.sheet} ` : ""}row ${loc.row}`;
  if (loc.kind === "mt")
    return `message ${loc.message + 1} / ${loc.txIndex === 0 ? "sequence A" : `tx ${loc.txIndex}`} / :${loc.tag}${loc.option}:`;
  const pmt = loc.pmtInfIndex == null ? "GrpHdr" : `PmtInf ${loc.pmtInfIndex + 1}`;
  const tx = loc.txIndex == null ? "" : ` / tx ${loc.txIndex + 1}`;
  return `${pmt}${tx} / ${role}`;
};

interface StoredField {
  readonly element: string;
  readonly index: number;
  readonly value: string;
  readonly provenance?: { readonly kind?: string };
}

const fieldsOf = (p: ProposalRow | undefined): StoredField[] => (p?.fields ?? []) as StoredField[];

const auditFields = (fields: readonly StoredField[]): AuditField[] =>
  fields.map((f) => ({
    element: f.element,
    index: f.index,
    value: f.value,
    provenance: f.provenance?.kind ?? "unknown",
  }));

/** A new MsgId: `4X35-` plus 24 hex characters (29 characters, Max35Text). */
const freshMsgId = (): string => `4X35-${randomBytes(12).toString("hex").toUpperCase()}`;

interface Artefact {
  readonly kind: (typeof KIND_ORDER)[number];
  readonly bytes: Uint8Array;
  readonly meta: Record<string, unknown>;
}

interface Built {
  readonly artefacts: Artefact[];
  readonly records: AuditRecordInput[];
  readonly pack: { ref: string; sources: { title: string; url: string; retrieved: string }[] };
  readonly signature: AuditSignature | null;
  readonly notes: string[];
  /** Why the corrected file was not offered (the screen's per-artefact error), or null. */
  readonly withheld?: { readonly reason: string; readonly detail: string | null } | null;
}

function packOf(id: string, version: string): Built["pack"] {
  try {
    const bp = batchPack(id, version);
    return { ref: bp.ref, sources: bp.sources.map((s) => ({ ...s })) };
  } catch {
    return { ref: `${id}@${version}`, sources: [] };
  }
}

/** Master list: the corrected list in its original layout (CSV via M2-01, XLSX via M2-02). */
async function buildList(r: ExportRepository, batch: BatchRow): Promise<Built> {
  const records = await r.records(batch.id);
  const ids = records.map((x) => x.id);
  const proposals = await r.latestProposals(batch.id, ids);
  const decided = records.filter((x) => ["approved", "edited", "unknown"].includes(x.status));
  const decisions = await r.latestDecisions(decided.map((x) => x.id));
  const form: TargetForm = batch.form === "structured" ? "structured" : "hybrid";
  const cells = records.flatMap((x) => {
    const loc = x.location as RecordLocation;
    return loc.kind === "cell" ? [{ record: x, loc }] : [];
  });
  const list = cells.map(({ record, loc }) => ({
    row: loc.row,
    status: record.status,
    fields: fieldsOf(proposals.get(record.id)),
  }));
  const artefacts: Artefact[] = [];
  const notes: string[] = [];
  const plan = planMasterList(form, list);
  const sheet = cells[0]?.loc.sheet ?? null;
  const writer =
    batch.format === "xlsx"
      ? (o: Uint8Array, c: readonly string[], v: ReadonlyMap<number, readonly string[]>) =>
          writeXlsx(o, sheet ?? "", c, v)
      : (o: Uint8Array, c: readonly string[], v: ReadonlyMap<number, readonly string[]>) => {
          const check = checkCsv(o);
          if (!check.ok) return { ok: false as const, findings: [{ code: check.reason }] };
          return writeCsv(o, check.format, c, v);
        };
  const built = buildMasterList(batch.original, form, list, writer);
  const pending = plan.counts.needs_review;
  if (pending > 0) notes.push(`${pending} records not reviewed yet: kept as the original`);
  if (plan.counts.unknown > 0)
    notes.push(`${plan.counts.unknown} records marked unknown: kept as the original`);
  const counts = { ...plan.counts, total: plan.total, changed: plan.changed };
  if (built.ok) {
    const check = batch.format === "csv" ? checkCsv(batch.original) : null;
    artefacts.push({
      kind: "corrected-list",
      bytes: built.bytes,
      meta: {
        counts,
        columns: plan.columns,
        ...(check?.ok
          ? {
              encoding: check.format.encoding,
              delimiter: check.format.delimiter,
              eol: check.format.eol === "\r\n" ? "CRLF" : check.format.eol === "\n" ? "LF" : "CR",
              bom: check.format.bom,
            }
          : {}),
        ...(sheet === null ? {} : { sheet }),
      },
    });
  } else {
    notes.push(`corrected list not built: ${JSON.stringify(built.findings).slice(0, 300)}`);
  }
  const auditRecords: AuditRecordInput[] = cells.map(({ record, loc }) => {
    const d = decisions.get(record.id);
    return {
      recordId: record.id,
      location: locationText(loc, record.partyRole),
      status: record.status,
      before: record.originalLines,
      after: record.status === "unknown" ? [] : auditFields(fieldsOf(proposals.get(record.id))),
      decision: d?.action ?? null,
      approver: d?.actorId ?? null,
      actorKind: d?.actorKind ?? null,
      decidedAt: d?.at.toISOString() ?? null,
    };
  });
  return {
    artefacts,
    records: auditRecords,
    pack: packOf(batch.packId, batch.packVersion),
    signature: null,
    notes,
  };
}

/** pain.001: the corrected file from the latest pre-flight run (byte splice, then the XSD check). */
async function buildPain001(
  r: ExportRepository,
  batch: BatchRow,
  request: ExportRequest,
  actor: Actor,
): Promise<Built | ExportRefusal> {
  const run = await r.latestRun(batch.id);
  if (!run) return "no_preflight";
  const doc = readPaymentFile(batch.original);
  if (!doc) return "not_ready";
  if (doc.signed && !request.confirmSignature) return "signature_unconfirmed";
  if (request.newMsgId && !doc.signed) return "msgid_unsigned";
  const results = run.results as StoredResults;
  const summary = run.summary as RunSummaryData;
  const records = await r.records(batch.id);
  const byStart = new Map<number, RecordRow>();
  for (const x of records) {
    const loc = x.location as RecordLocation;
    if (loc.kind === "xml") byStart.set(loc.byteStart, x);
  }
  const parties: PartySplice[] = doc.parties.map((p) => {
    const id = byStart.get(p.location.byteStart)?.id ?? `byte-${p.location.byteStart}`;
    const stored: RunParty | undefined = results.parties[id];
    return {
      partyId: id,
      byteStart: p.location.byteStart,
      byteEnd: p.location.byteEnd,
      afterXml: stored?.afterXml ?? null,
    };
  });
  const msgId = request.newMsgId ? freshMsgId() : null;
  const signature: AuditSignature | null = doc.signed
    ? { signed: true, confirmed: request.confirmSignature, confirmedBy: actor.id, newMsgId: msgId }
    : null;
  const notes: string[] = [];
  const artefacts: Artefact[] = [];
  const req = {
    version: doc.version,
    signed: doc.signed,
    confirmSignature: request.confirmSignature,
    newMsgId: msgId,
  };
  const refusal = paymentFileRefusal(req);
  const pack = packOf(run.packId, run.packVersion);
  const base = {
    messageVersion: doc.version,
    pack: pack.ref,
    runId: run.id,
    runAt: run.at.toISOString(),
    remaining: summary.remaining,
    transactions: summary.transactions,
  };
  let withheld: Built["withheld"] = null;
  if (refusal === "version_read_only") {
    withheld = { reason: "version_read_only", detail: null };
    notes.push(`${doc.version} is read-only: no corrected file is offered`);
  } else {
    const out = buildPaymentFile(batch.original, parties, req, { splice, replaceMsgId });
    const xsd = xsdText(doc.version as MessageVersion);
    if (xsd === null) {
      withheld = { reason: "xsd_unavailable", detail: null };
      notes.push(
        "corrected payment file not offered: the schema files are not available on this server",
      );
    } else {
      const check = await validateXsd(out.bytes, doc.version as MessageVersion, xsd);
      if (check.valid) {
        artefacts.push({
          kind: "payment-file",
          bytes: out.bytes,
          meta: {
            ...base,
            changed: out.changed,
            total: out.total,
            newMsgId: msgId,
            xsdValid: true,
          },
        });
      } else {
        withheld = { reason: "schema", detail: check.errors.slice(0, 3).join("; ") };
        notes.push(
          `corrected payment file not offered: it did not pass the ${doc.version} schema check (${check.errors.slice(0, 3).join("; ")})`,
        );
      }
    }
  }
  if (summary.remaining > 0) {
    notes.push(`${summary.remaining} transactions still fail when checked against ${pack.ref}`);
  }

  // Audit rows: one per applied party, with the linked master record's latest decision.
  const applied = new Map<
    string,
    { partyId: string; masterRecordId: string; placed: { element: string; value: string }[] }
  >();
  for (const t of results.transactions) {
    for (const p of t.parties) {
      if (
        p.link === "applied" &&
        p.masterRecordId !== null &&
        p.placed &&
        !applied.has(p.partyId)
      ) {
        applied.set(p.partyId, {
          partyId: p.partyId,
          masterRecordId: p.masterRecordId,
          placed: [...p.placed],
        });
      }
    }
  }
  const masterIds = [...new Set([...applied.values()].map((a) => a.masterRecordId))];
  const decisions = await r.latestDecisions(masterIds);
  const masterRecords = new Map<string, RecordRow>();
  for (const id of masterIds) {
    const m = await r.repos.records.get(id);
    if (m) masterRecords.set(id, m);
  }
  const masterProposals = new Map<string, ProposalRow>();
  for (const [id, m] of masterRecords) {
    const p = (await r.latestProposals(m.batchId, [id])).get(id);
    if (p) masterProposals.set(id, p);
  }
  const auditRecords: AuditRecordInput[] = [...applied.values()].map((a) => {
    const party = records.find((x) => x.id === a.partyId);
    const m = masterRecords.get(a.masterRecordId);
    const d = decisions.get(a.masterRecordId);
    const provenance = fieldsOf(masterProposals.get(a.masterRecordId));
    return {
      recordId: a.partyId,
      location: party ? locationText(party.location as RecordLocation, party.partyRole) : a.partyId,
      status: m?.status ?? "needs_review",
      before: party?.originalLines ?? [],
      after: a.placed.map((e, i) => ({
        element: e.element,
        index: i,
        value: e.value,
        provenance:
          provenance.find((f) => f.element === e.element && f.value === e.value)?.provenance
            ?.kind ?? "transform",
      })),
      decision: d?.action ?? null,
      approver: d?.actorId ?? null,
      actorKind: d?.actorKind ?? null,
      decidedAt: d?.at.toISOString() ?? null,
    };
  });
  return { artefacts, records: auditRecords, pack, signature, notes, withheld };
}

/** MT101: the corrected file through the M2-04 writer (party fields only; all else unchanged). */
async function buildMt101(r: ExportRepository, batch: BatchRow): Promise<Built> {
  const records = await r.records(batch.id);
  const proposals = await r.latestProposals(
    batch.id,
    records.map((x) => x.id),
  );
  const decided = records.filter((x) => ["approved", "edited", "unknown"].includes(x.status));
  const decisions = await r.latestDecisions(decided.map((x) => x.id));
  const read = readMt101(batch.original);
  const notes: string[] = [];
  const artefacts: Artefact[] = [];
  if (!read.ok) {
    notes.push("corrected MT101 file not built: the file could not be read");
  } else {
    const edits: { location: { byteStart: number; byteEnd: number }; text: string }[] = [];
    let refused = 0;
    for (const x of records) {
      if (x.status !== "approved" && x.status !== "edited") continue;
      const loc = x.location as RecordLocation;
      if (loc.kind !== "mt") continue;
      const party = read.parties.find((p) => p.location.byteStart === loc.byteStart);
      if (!party) continue;
      const fields: Record<string, string | string[]> = {};
      const adr: string[] = [];
      for (const f of fieldsOf(proposals.get(x.id))) {
        if (f.element === "AdrLine") adr.push(f.value);
        else fields[f.element] = f.value;
      }
      const address = { ...fields, ...(adr.length ? { AdrLine: adr } : {}) } as Mt101AddressFields;
      const nameLines = party.nameLines.map((l) => l.replace(/^1\//, ""));
      const rendered =
        party.partyRole === "debtor"
          ? renderField50F(
              party.account !== null ? `/${party.account}` : (party.partyIdentifier ?? ""),
              nameLines,
              address,
              { eol: read.eol },
            )
          : renderField59F(party.account, nameLines, address, { eol: read.eol });
      if (rendered.ok) edits.push({ location: party.location, text: rendered.text });
      else refused += 1;
    }
    if (refused > 0)
      notes.push(
        `${refused} parties kept their original field: the MT101 writer refused the value`,
      );
    artefacts.push({
      kind: "payment-file",
      bytes: spliceFields(batch.original, edits),
      meta: { messageVersion: "MT101", changed: edits.length, total: read.parties.length },
    });
  }
  const auditRecords: AuditRecordInput[] = records.map((x) => {
    const d = decisions.get(x.id);
    return {
      recordId: x.id,
      location: locationText(x.location as RecordLocation, x.partyRole),
      status: x.status,
      before: x.originalLines,
      after: x.status === "unknown" ? [] : auditFields(fieldsOf(proposals.get(x.id))),
      decision: d?.action ?? null,
      approver: d?.actorId ?? null,
      actorKind: d?.actorKind ?? null,
      decidedAt: d?.at.toISOString() ?? null,
    };
  });
  return {
    artefacts,
    records: auditRecords,
    pack: packOf(batch.packId, batch.packVersion),
    signature: null,
    notes,
  };
}

/** Whether a batch can be exported now, and how many records it has. */
export async function exportable(
  r: ExportRepository,
  batch: BatchRow,
): Promise<ExportRefusal | null> {
  if (batch.status === "purged") return "gone";
  const states = batch.format === "pain001" ? PAYMENT_STATES : LIST_STATES;
  if (!states.includes(batch.status)) return "not_ready";
  if (batch.format === "pain001" && !(await r.latestRun(batch.id))) return "no_preflight";
  return null;
}

/**
 * Builds and stores every artefact of one export (the caller passes the transaction). Returns the
 * rows, or the refusal. The original upload's sha256 is checked first: stored bytes never change.
 */
export async function runExport(
  tx: Executor,
  caller: ExportCaller,
  batchId: string,
  setId: string,
  request: ExportRequest,
): Promise<ExportOutcome> {
  const r = exportRepository(caller.workspaceId, tx);
  const batch = await r.batch(batchId, true);
  if (!batch) return { kind: "refused", reason: "missing" };
  const refusal = await exportable(r, batch);
  if (refusal) return { kind: "refused", reason: refusal };
  const originalHash = sha256Hex(batch.original);
  if (originalHash !== batch.sha256) throw new Error("export: stored bytes do not match sha256");

  const built =
    batch.format === "pain001"
      ? await buildPain001(r, batch, request, caller.actor)
      : batch.format === "mt101"
        ? await buildMt101(r, batch)
        : await buildList(r, batch);
  if (typeof built === "string") return { kind: "refused", reason: built };

  const artefacts: Artefact[] = [...built.artefacts];
  artefacts.push({ kind: "original", bytes: batch.original, meta: {} });
  if (batch.format === "csv") {
    artefacts.push({
      kind: "findings-csv",
      bytes: await buildFindingsCsv(tx, caller.workspaceId, batch),
      meta: {},
    });
  }
  const generatedAt = new Date().toISOString();
  const listed: AuditArtefact[] = artefacts.map((a) => ({
    kind: a.kind,
    fileName: downloadName(batch.fileName, a.kind),
    sha256: a.kind === "original" ? originalHash : sha256Hex(a.bytes),
    size: a.bytes.byteLength,
  }));
  const input = {
    batch: {
      id: batch.id,
      fileName: batch.fileName ?? "",
      format: batch.format,
      sha256: batch.sha256,
    },
    pack: built.pack,
    generatedAt,
    actor: { id: caller.actor.id, kind: caller.actor.kind },
    artefacts: listed,
    records: built.records,
    signature: built.signature,
    notes: built.notes,
  };
  const encoder = new TextEncoder();
  const decidedCount = built.records.filter((x) =>
    ["approved", "edited", "unknown"].includes(x.status),
  ).length;
  const auditMeta = {
    pack: built.pack.ref,
    records: decidedCount,
    notes: built.notes,
    withheld: built.withheld ?? null,
  };
  artefacts.push(
    { kind: "audit-csv", bytes: encoder.encode(auditReportCsv(input)), meta: auditMeta },
    {
      kind: "audit-json",
      bytes: encoder.encode(`${JSON.stringify(auditReportJson(input), null, 2)}\n`),
      meta: auditMeta,
    },
  );
  artefacts.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));

  const rows = await r.insert(
    artefacts.map((a) => ({
      batchId: batch.id,
      setId,
      kind: a.kind,
      bytes: a.bytes,
      sha256: a.kind === "original" ? originalHash : sha256Hex(a.bytes),
      actorId: caller.actor.id,
      actorKind: caller.actor.kind,
      meta: { ...a.meta, fileName: downloadName(batch.fileName, a.kind), pack: built.pack.ref },
    })),
  );
  // ExportCreated: ids, kinds and hashes only (never a payment value), plus the signature answer.
  await r.audit(caller.actor, "export.created", `batch:${batch.id}`, {
    setId,
    exports: rows.map((e) => `${e.id}:${e.kind}:${e.sha256}`),
    ...(built.signature
      ? { signatureConfirmed: built.signature.confirmed, newMsgId: built.signature.newMsgId }
      : {}),
  });
  // The batch moves to `exported` along a drawn edge only (reviewed → exported, exported → exported).
  const from = batch.status as BatchStatus;
  if (canTransitionBatch(from, "exported")) {
    await r.repos.batches.transition(batch.id, [from], "exported");
  }
  return { kind: "done", setId, rows };
}
