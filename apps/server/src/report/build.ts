// Health report (M1-07, core journey step 4): one batch checked against core-minimal@0.1.0. Every
// number is a count of this batch's records; a record passes when it has no finding. Findings are
// the pack's checks over the record's latest proposal, plus any finding the proposal itself carries
// (`length.exceeded`). Built on request from the stored proposals; nothing is cached.
import { CORE_MINIMAL, CORE_MINIMAL_CHECKS, CORE_MINIMAL_REF, type TargetForm } from "@4x35/core";
import { type Executor, forWorkspace, type RecordRow } from "@4x35/db";
import { batchPack, proposalFindings } from "../packs/batch-pack.js";

export interface RecordCheck {
  readonly record: RecordRow;
  /** Proposed `Ctry`, or null (no proposal yet, or no country span). */
  readonly country: string | null;
  /** Rule ids, in check order; empty = pass. Null when the record has no proposal yet. */
  readonly findings: readonly string[] | null;
}

export interface HealthReport {
  readonly batchId: string;
  readonly status: string;
  readonly form: TargetForm;
  readonly pack: { id: string; version: string; ref: string; description: string };
  /** "checked against core-minimal@0.1.0": the only claim the report makes. */
  readonly checkedAgainst: string;
  /** True when every record has its proposal (the batch reached ready_for_review). */
  readonly complete: boolean;
  readonly totals: { records: number; checked: number; pass: number; fail: number };
  /** Sorted by fail count, then country code; `country: null` = no country proposed. */
  readonly byCountry: { country: string | null; records: number; pass: number; fail: number }[];
  readonly byCheck: { ruleId: string; description: string; records: number }[];
}

interface StoredField {
  element: string;
  value: string;
}
interface StoredFinding {
  ruleId: string;
  severity: string;
}

/**
 * Each record of the batch with its latest proposal's country and findings, over the batch's pack
 * (M2-16: a batch confirmed against a rule pack has its Proposals and findings under that pack; a
 * core-minimal batch runs its two checks over the fields exactly as in M1-07). Used by the findings
 * export; the M1-07 JSON report below passes a core-minimal view.
 */
export async function checkRecords(
  db: Executor,
  workspaceId: string,
  batch: { id: string; form: string; packId?: string; packVersion?: string },
): Promise<RecordCheck[]> {
  const repos = forWorkspace({ workspaceId }, db);
  const pack = batchPack(
    batch.packId ?? CORE_MINIMAL.id,
    batch.packVersion ?? CORE_MINIMAL.version,
  );
  const records = await repos.records.listByBatch(batch.id);
  const latest = new Map<string, { fields: StoredField[]; findings: StoredFinding[] }>();
  for (const p of await repos.proposals.listByBatch(batch.id, pack)) {
    latest.set(p.recordId, {
      fields: p.fields as StoredField[],
      findings: p.findings as StoredFinding[],
    });
  }
  const rowOf = (r: RecordRow) => (r.location.kind === "cell" ? r.location.row : 0);
  return [...records]
    .sort((a, b) => rowOf(a) - rowOf(b))
    .map((record) => {
      const p = latest.get(record.id);
      if (!p) return { record, country: null, findings: null };
      const found = proposalFindings(pack, p, batch.form as TargetForm).map((f) => f.ruleId);
      return {
        record,
        country: p.fields.find((f) => f.element === "Ctry")?.value ?? null,
        findings: [...new Set(found)],
      };
    });
}

export async function buildHealthReport(
  db: Executor,
  workspaceId: string,
  batch: { id: string; form: string; status: string },
): Promise<HealthReport> {
  // The M1-07 report stays a core-minimal view (its schema names only core-minimal checks).
  const checked = await checkRecords(db, workspaceId, { id: batch.id, form: batch.form });
  const done = checked.filter((r) => r.findings !== null);
  const pass = done.filter((r) => r.findings?.length === 0).length;

  const countries = new Map<string | null, { records: number; pass: number; fail: number }>();
  for (const r of done) {
    const row = countries.get(r.country) ?? { records: 0, pass: 0, fail: 0 };
    row.records += 1;
    if (r.findings?.length === 0) row.pass += 1;
    else row.fail += 1;
    countries.set(r.country, row);
  }
  const byCountry = [...countries.entries()]
    .map(([country, v]) => ({ country, ...v }))
    .sort((a, b) => b.fail - a.fail || (a.country ?? "~").localeCompare(b.country ?? "~"));

  const byCheck = CORE_MINIMAL_CHECKS.map((check) => ({
    ruleId: check.id,
    description: check.description,
    records: done.filter((r) => r.findings?.includes(check.id)).length,
  }));

  return {
    batchId: batch.id,
    status: batch.status,
    form: batch.form as TargetForm,
    pack: {
      id: CORE_MINIMAL.id,
      version: CORE_MINIMAL.version,
      ref: CORE_MINIMAL_REF,
      description: CORE_MINIMAL.description,
    },
    checkedAgainst: `checked against ${CORE_MINIMAL_REF}`,
    complete:
      done.length === checked.length &&
      ["ready_for_review", "reviewed", "exported"].includes(batch.status),
    totals: { records: checked.length, checked: done.length, pass, fail: done.length - pass },
    byCountry,
    byCheck,
  };
}
