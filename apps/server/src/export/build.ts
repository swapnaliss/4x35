// Export (M1-07, core journey step 8 in its thinnest honest form). No change has been approved yet
// (review arrives in M2), so the export is two artefacts, each a new `exports` row with its sha256
// and actor:
//   original      the uploaded bytes, unchanged (P-original-bytes-unchanged)
//   findings-csv  one row per record: its location, the original row's cells, its findings, and the
//                 proposed Ctry in the column "proposed (not approved)". Every cell passes core
//                 `escapeCell`. Outside that column and the location/findings metadata, every value
//                 is the original row's own cell.
// M2-22 replaces this with the corrected artefacts.
import { csvLine } from "@4x35/core";
import { type BatchRow, type Executor, type ExportRow, forWorkspace } from "@4x35/db";
import { checkCsv } from "../ingest/csv.js";
import { sha256Hex } from "../ingest/upload.js";
import { checkRecords } from "../report/build.js";

export const EXPORT_KINDS = ["original", "findings-csv"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

export const PROPOSED_HEADER = "proposed (not approved)";
export const LOCATION_HEADER = "location";
export const FINDINGS_HEADER = "findings";

/** Batch states an export may be built from: structuring is done. */
export const EXPORTABLE_STATES: readonly string[] = ["ready_for_review", "reviewed", "exported"];

/** The findings CSV of a batch (CRLF line ends, UTF-8). */
export async function buildFindingsCsv(
  db: Executor,
  workspaceId: string,
  batch: BatchRow,
): Promise<Uint8Array> {
  // The original is read in its own encoding (M2-01); the findings CSV itself is UTF-8.
  const check = checkCsv(batch.original);
  if (!check.ok) throw new Error(`findings export: batch bytes do not parse (${check.reason})`);
  const { table } = check;
  const byRow = new Map(table.rows.map((r) => [r.index, r.cells]));
  const width = table.headers.length;
  const lines = [csvLine([LOCATION_HEADER, ...table.headers, FINDINGS_HEADER, PROPOSED_HEADER])];
  for (const r of await checkRecords(db, workspaceId, batch)) {
    if (r.record.location.kind !== "cell") continue;
    const row = r.record.location.row;
    const cells = byRow.get(row) ?? [];
    const original = Array.from({ length: width }, (_, i) => cells[i] ?? "");
    lines.push(
      csvLine([
        `row ${row}`,
        ...original,
        (r.findings ?? []).join("; "),
        r.country === null ? "" : `Ctry=${r.country}`,
      ]),
    );
  }
  return new TextEncoder().encode(`${lines.join("\r\n")}\r\n`);
}

/** Writes both artefacts as new `exports` rows; the caller passes a transaction. */
export async function createExports(
  tx: Executor,
  workspaceId: string,
  batch: BatchRow,
  actorId: string,
): Promise<ExportRow[]> {
  const repos = forWorkspace({ workspaceId }, tx);
  const originalHash = sha256Hex(batch.original);
  if (originalHash !== batch.sha256) throw new Error("export: stored bytes do not match sha256");
  const findings = await buildFindingsCsv(tx, workspaceId, batch);
  const base = { batchId: batch.id, actorId, actorKind: "session" };
  return [
    await repos.exports.insert({
      ...base,
      kind: "original",
      bytes: batch.original,
      sha256: originalHash,
    }),
    await repos.exports.insert({
      ...base,
      kind: "findings-csv",
      bytes: findings,
      sha256: sha256Hex(findings),
    }),
  ];
}
