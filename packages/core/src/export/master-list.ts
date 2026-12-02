/**
 * Corrected master list (M2-22, ADR 0011 "same columns and values back", `.kiro/specs/export/`).
 * Pure: it plans the appended columns and each row's new cells; the M2-01 CSV or M2-02 XLSX writer,
 * injected by the caller, splices them into the original layout.
 *
 * Columns appended per target form (structured: every structured element in element-map order;
 * hybrid: TwnNm, Ctry, AdrLine1, AdrLine2) plus a status column. Only approved and edited records get
 * values (from their latest Proposal); unknown and undecided records get empty new cells, never a
 * guess (E2). New cells are escaped by the writer (`escapeCell`), original cells never (E3).
 */

import type { TargetForm } from "../rules/core-minimal.js";
import { STRUCTURED_ELEMENTS } from "../rules/element-map.js";

/** The status column's values. */
export const EXPORT_ROW_STATUSES = ["approved", "edited", "unknown", "needs_review"] as const;
export type ExportRowStatus = (typeof EXPORT_ROW_STATUSES)[number];

/** The appended status column's header. */
export const STATUS_COLUMN = "4x35 status";

/** Hybrid columns: the two mandatory elements and at most two address lines. */
export const HYBRID_COLUMNS = ["TwnNm", "Ctry", "AdrLine1", "AdrLine2"] as const;

/** The appended columns for a target form, the status column last. */
export function newColumns(form: TargetForm): readonly string[] {
  const address = form === "structured" ? [...STRUCTURED_ELEMENTS] : [...HYBRID_COLUMNS];
  return [...address, STATUS_COLUMN];
}

/** The status column's value for a record status: settled decisions as such, anything else open. */
export function exportRowStatus(recordStatus: string): ExportRowStatus {
  if (recordStatus === "approved" || recordStatus === "edited" || recordStatus === "unknown") {
    return recordStatus;
  }
  return "needs_review";
}

/** One element of the latest Proposal (provenance is the audit report's, not the list's). */
export interface ListField {
  readonly element: string;
  readonly index: number;
  readonly value: string;
}

export interface ListRecord {
  /** The writer's row key: CSV `ParsedRow.index`, XLSX `sheetRow`. */
  readonly row: number;
  readonly status: string;
  /** The latest Proposal's fields (an edit writes a new Proposal); empty when there is none. */
  readonly fields: readonly ListField[];
}

/** The column a field fills, or undefined when the form has no column for it. */
function columnOf(form: TargetForm, f: ListField): string | undefined {
  if (f.element === "AdrLine") return form === "hybrid" ? `AdrLine${f.index + 1}` : undefined;
  return f.element;
}

/** A row's new cells, one per `newColumns(form)`. Values only for approved and edited records. */
export function rowValues(form: TargetForm, record: ListRecord): string[] {
  const columns = newColumns(form);
  const status = exportRowStatus(record.status);
  const values = columns.map(() => "");
  values[columns.length - 1] = status;
  if (status !== "approved" && status !== "edited") return values;
  for (const f of record.fields) {
    const column = columnOf(form, f);
    const at = column === undefined ? -1 : columns.indexOf(column);
    if (at >= 0 && at < columns.length - 1) values[at] = f.value;
  }
  return values;
}

export interface MasterListPlan {
  readonly columns: readonly string[];
  readonly valuesByRow: ReadonlyMap<number, readonly string[]>;
  /** Rows given values (approved or edited). */
  readonly changed: number;
  readonly total: number;
  readonly counts: Readonly<Record<ExportRowStatus, number>>;
}

export function planMasterList(form: TargetForm, records: readonly ListRecord[]): MasterListPlan {
  const valuesByRow = new Map<number, readonly string[]>();
  const counts: Record<ExportRowStatus, number> = {
    approved: 0,
    edited: 0,
    unknown: 0,
    needs_review: 0,
  };
  for (const r of records) {
    const status = exportRowStatus(r.status);
    counts[status] += 1;
    valuesByRow.set(r.row, rowValues(form, r));
  }
  return {
    columns: newColumns(form),
    valuesByRow,
    changed: counts.approved + counts.edited,
    total: records.length,
    counts,
  };
}

/** The M2-01 / M2-02 writer: original bytes plus appended columns, or the writer's findings. */
export type MasterListWriter = (
  original: Uint8Array,
  columns: readonly string[],
  valuesByRow: ReadonlyMap<number, readonly string[]>,
) =>
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly findings: readonly unknown[] };

export function buildMasterList(
  original: Uint8Array,
  form: TargetForm,
  records: readonly ListRecord[],
  writer: MasterListWriter,
):
  | { readonly ok: true; readonly bytes: Uint8Array; readonly plan: MasterListPlan }
  | { readonly ok: false; readonly findings: readonly unknown[] } {
  const plan = planMasterList(form, records);
  const r = writer(original, plan.columns, plan.valuesByRow);
  return r.ok ? { ok: true, bytes: r.bytes, plan } : r;
}
