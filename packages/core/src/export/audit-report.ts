/**
 * Audit report (M2-22, `.kiro/specs/export/`): CSV and JSON. Pure: the caller passes the records,
 * their latest decision, the pack and the sha256 of the original upload and of every other artefact
 * of the export (core does no hashing I/O).
 *
 * E4: exactly one record row per decided record (status approved, edited or unknown), and the
 * artefact hashes in the report are the hashes of the stored artefacts.
 *
 * Wording: the pack is "checked against <pack>@<version>"; the report never claims a bank's
 * acceptance. Every CSV cell goes through `csvLine` (escaped against formulas, then quoted).
 */
import { csvLine } from "./escape-cell.js";

export const DECIDED_STATUSES = ["approved", "edited", "unknown"] as const;

export interface AuditPackSource {
  readonly title: string;
  readonly url: string;
  readonly retrieved: string;
}

export interface AuditPack {
  /** `<id>@<version>`. */
  readonly ref: string;
  readonly sources: readonly AuditPackSource[];
}

export interface AuditArtefact {
  readonly kind: string;
  readonly fileName: string;
  readonly sha256: string;
  readonly size: number;
}

export interface AuditField {
  readonly element: string;
  readonly index: number;
  readonly value: string;
  /** Provenance kind (`span | transform | dataset | inferred | human | external`). */
  readonly provenance: string;
}

export interface AuditRecordInput {
  readonly recordId: string;
  /** Where the record is in the original file (`row 12`, `PmtInf 1 / tx 3 / Cdtr`, …). */
  readonly location: string;
  readonly status: string;
  /** The original lines, unchanged. */
  readonly before: readonly string[];
  /** The latest Proposal's elements with provenance; empty for unknown. */
  readonly after: readonly AuditField[];
  /** The latest decision's action (`approve`, `edit`, `unknown`), or null. */
  readonly decision: string | null;
  readonly approver: string | null;
  readonly actorKind: string | null;
  /** ISO time of the latest decision. */
  readonly decidedAt: string | null;
}

export interface AuditSignature {
  readonly signed: boolean;
  /** The user confirmed that the address edit invalidates the signature. */
  readonly confirmed: boolean;
  readonly confirmedBy: string | null;
  /** The new `GrpHdr/MsgId`, when the user asked for one. */
  readonly newMsgId: string | null;
}

export interface AuditInput {
  readonly batch: {
    readonly id: string;
    readonly fileName: string;
    readonly format: string;
    readonly sha256: string;
  };
  readonly pack: AuditPack;
  readonly generatedAt: string;
  readonly actor: { readonly id: string; readonly kind: string };
  /** Every artefact of this export except the audit report itself. */
  readonly artefacts: readonly AuditArtefact[];
  readonly records: readonly AuditRecordInput[];
  readonly signature: AuditSignature | null;
  /** Notes shown on the export screen (undecided counts, transactions still failing, …). */
  readonly notes: readonly string[];
}

export const isDecided = (status: string): boolean =>
  (DECIDED_STATUSES as readonly string[]).includes(status);

/** The record rows: one per decided record, in input order. */
export function auditRecords(input: AuditInput): AuditRecordInput[] {
  return input.records.filter((r) => isDecided(r.status));
}

const fieldText = (f: AuditField): string =>
  `${f.element}${f.element === "AdrLine" ? `[${f.index}]` : ""}=${f.value} (${f.provenance})`;

export interface AuditReportJson {
  readonly report: "4x35 audit report";
  readonly batch: AuditInput["batch"];
  readonly checkedAgainst: AuditPack;
  readonly generatedAt: string;
  readonly generatedBy: AuditInput["actor"];
  readonly upload: { readonly fileName: string; readonly sha256: string };
  readonly artefacts: readonly AuditArtefact[];
  readonly signature: AuditSignature | null;
  readonly notes: readonly string[];
  readonly records: readonly AuditRecordInput[];
}

export function auditReportJson(input: AuditInput): AuditReportJson {
  return {
    report: "4x35 audit report",
    batch: input.batch,
    checkedAgainst: input.pack,
    generatedAt: input.generatedAt,
    generatedBy: input.actor,
    upload: { fileName: input.batch.fileName, sha256: input.batch.sha256 },
    artefacts: input.artefacts,
    signature: input.signature,
    notes: input.notes,
    records: auditRecords(input),
  };
}

/** The CSV header. `entry` is `upload`, `artefact`, `signature`, `note` or `record`. */
export const AUDIT_CSV_HEADER = [
  "entry",
  "location",
  "before",
  "after",
  "decision",
  "approver",
  "actor_kind",
  "decided_at",
  "pack",
  "pack_sources",
  "sha256",
  "note",
] as const;

/** The CSV report (UTF-8 text, CRLF line ends). */
export function auditReportCsv(input: AuditInput): string {
  const pack = input.pack.ref;
  const sources = input.pack.sources
    .map((s) => `${s.title} <${s.url}> retrieved ${s.retrieved}`)
    .join(" | ");
  const row = (cells: Partial<Record<(typeof AUDIT_CSV_HEADER)[number], string>>) =>
    csvLine(AUDIT_CSV_HEADER.map((h) => cells[h] ?? ""));
  const lines = [csvLine(AUDIT_CSV_HEADER)];
  lines.push(
    row({
      entry: "upload",
      location: input.batch.fileName,
      pack,
      pack_sources: sources,
      sha256: input.batch.sha256,
      note: `checked against ${pack}; generated ${input.generatedAt} by ${input.actor.kind} ${input.actor.id}`,
    }),
  );
  for (const a of input.artefacts) {
    lines.push(
      row({ entry: "artefact", location: a.fileName, decision: a.kind, pack, sha256: a.sha256 }),
    );
  }
  if (input.signature?.signed) {
    const s = input.signature;
    lines.push(
      row({
        entry: "signature",
        decision: s.confirmed ? "confirmed" : "not_confirmed",
        approver: s.confirmedBy ?? "",
        note: `The file carried an XML signature; the address edit invalidates it.${
          s.newMsgId === null ? "" : ` New MsgId: ${s.newMsgId}.`
        }`,
      }),
    );
  }
  for (const n of input.notes) lines.push(row({ entry: "note", note: n }));
  for (const r of auditRecords(input)) {
    lines.push(
      row({
        entry: "record",
        location: r.location,
        before: r.before.join(" / "),
        after: r.after.map(fieldText).join("; "),
        decision: r.decision ?? r.status,
        approver: r.approver ?? "",
        actor_kind: r.actorKind ?? "",
        decided_at: r.decidedAt ?? "",
        pack,
      }),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}
