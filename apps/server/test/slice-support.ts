// Helpers for the thin-slice tests (M1-07). Test-only; every value is synthetic.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { type Database, forWorkspace, withTx } from "@4x35/db";
import { createExports } from "../src/export/build.js";
import { parseCsvBatch } from "../src/ingest/parse-csv.job.js";
import { ingestUpload } from "../src/ingest/upload.js";
import { structureChunk } from "../src/modules/structuring/structure.job.js";

export const FIXTURE = new URL("./fixtures/m1-slice-50.csv", import.meta.url);
export const fixtureBytes = (): Uint8Array => new Uint8Array(readFileSync(FIXTURE));

/** A small synthetic CSV, unique per call (so it never dedups against another test's upload). */
export function syntheticCsv(rows = 2): Uint8Array {
  const tag = randomBytes(4).toString("hex");
  const lines = ["name,address1,address2,country"];
  for (let i = 0; i < rows; i++)
    lines.push(`Example Supplier ${tag}-${i},${i + 1} Sample Road,Testville,DE`);
  return new TextEncoder().encode(`${lines.join("\n")}\n`);
}

export function csvForm(bytes: Uint8Array, form?: string): FormData {
  const fd = new FormData();
  fd.append("file", new File([bytes], "synthetic.csv", { type: "text/csv" }));
  if (form) fd.append("form", form);
  return fd;
}

/**
 * Runs the slice's jobs in-process for one upload (no worker): parse, then every structuring chunk.
 * Requires a started pg-boss (enqueue happens in the upload transaction).
 */
export async function uploadAndProcess(
  db: Database,
  workspaceId: string,
  userId: string,
  bytes: Uint8Array = syntheticCsv(),
): Promise<{ batchId: string; exportIds: string[] }> {
  const { batch } = await ingestUpload(db, { workspaceId, userId, bytes, form: "hybrid" });
  await withTx(db, (tx) =>
    parseCsvBatch(tx, { type: "BatchUploaded", workspaceId, batchId: batch.id }),
  );
  const records = await forWorkspace({ workspaceId }, db).records.listByBatch(batch.id);
  const ids = records.map((r) => r.id);
  for (let i = 0; i < ids.length; i += 200) {
    await withTx(db, (tx) =>
      structureChunk(tx, { workspaceId, batchId: batch.id, recordIds: ids.slice(i, i + 200) }),
    );
  }
  const exportIds = await withTx(db, async (tx) => {
    const row = await forWorkspace({ workspaceId }, tx).batches.get(batch.id);
    if (!row) throw new Error("batch gone");
    return (await createExports(tx, workspaceId, row, userId)).map((e) => e.id);
  });
  return { batchId: batch.id, exportIds };
}
