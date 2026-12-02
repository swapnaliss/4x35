// Linking fixtures (M2-20): a small synthetic master list and payment file of one workspace, with
// accounts on the record locations, so a link run gives one matched, one ambiguous and one unmatched
// party. Every value is synthetic.
import type { RecordStatus } from "@4x35/core";
import { type Database, forWorkspace, withTx } from "@4x35/db";
import { sql } from "drizzle-orm";
import { type LinkChunk, linkChunk } from "../src/modules/linking/job.js";
import { LINK_JOB } from "../src/modules/linking/repository.js";
import { startLinkRun } from "../src/modules/linking/service.js";
import { seedReviewBatch } from "./review-support.js";

/** Master rows: account and name. m1 and m2 differ only in case and a doubled space. */
export const MASTER_ROWS = [
  { account: "DE44500105175407324931", name: "Alpha Trading GmbH" },
  { account: "39546991786716", name: "Beta Supplies Ltd" },
  { account: "39546991786716", name: "BETA  supplies ltd" },
  { account: "3144342", name: "Gamma Works" },
] as const;
/** Payment parties: matched (m0, IBAN with spaces), ambiguous (m1/m2), none (no such account). */
export const PARTY_ROWS = [
  { account: "DE44 5001 0517 5407 3249 31", name: "ALPHA TRADING" },
  { account: "39546991786716", name: "beta supplies" },
  { account: "999000111", name: "Delta Unknown" },
] as const;

export interface LinkFixture {
  readonly paymentBatchId: string;
  readonly masterBatchId: string;
  readonly masterIds: readonly string[];
  readonly partyIds: readonly string[];
}

/** A master list (CSV, accounts in `location.account.other`) and a pain.001 payment file. */
export async function seedLinkFixture(
  db: Database,
  o: { workspaceId: string; userId: string; masterStatuses?: readonly RecordStatus[] },
): Promise<LinkFixture> {
  const master = await seedReviewBatch(db, {
    workspaceId: o.workspaceId,
    userId: o.userId,
    n: MASTER_ROWS.length,
    statuses: o.masterStatuses ?? ["approved"],
  });
  const payment = await seedReviewBatch(db, {
    workspaceId: o.workspaceId,
    userId: o.userId,
    n: PARTY_ROWS.length,
    statuses: ["needs_review"],
    messageVersion: "pain.001.001.09",
  });
  // The seeder writes no accounts: add them (test setup, straight SQL on this test's database).
  for (const [i, r] of master.records.entries()) {
    const row = MASTER_ROWS[i];
    if (!row) continue;
    await db.execute(
      sql`update records set name = ${row.name}, location = location || jsonb_build_object('account', jsonb_build_object('iban', null, 'other', ${row.account}::text)) where id = ${r.id}`,
    );
  }
  for (const [i, r] of payment.records.entries()) {
    const row = PARTY_ROWS[i];
    if (!row) continue;
    await db.execute(
      sql`update records set name = ${row.name}, location = location || jsonb_build_object('account', jsonb_build_object('iban', ${row.account}::text, 'other', null, 'bic', null)) where id = ${r.id}`,
    );
  }
  return {
    paymentBatchId: payment.batchId,
    masterBatchId: master.batchId,
    masterIds: master.records.map((r) => r.id),
    partyIds: payment.records.map((r) => r.id),
  };
}

/** Runs every queued `linking.link` job of a payment batch in-process (the worker's handler). */
export async function runLinkJobs(db: Database, paymentBatchId: string): Promise<LinkChunk[]> {
  const rows = await db.execute<{ data: { payload: LinkChunk } }>(
    sql`select data from pgboss.job where name = ${LINK_JOB} and singleton_key like ${`${paymentBatchId}/%`} order by singleton_key`,
  );
  const payloads = rows.rows.map((r) => r.data.payload);
  for (const p of payloads) await withTx(db, (tx) => linkChunk(tx, p));
  return payloads;
}

/** A finished link run of a fresh fixture; returns the fixture and the ambiguous link's id. */
export async function seedOpenLink(
  db: Database,
  o: { workspaceId: string; userId: string },
): Promise<LinkFixture & { ambiguousLinkId: string; noneLinkId: string }> {
  const f = await seedLinkFixture(db, o);
  const caller = {
    workspaceId: o.workspaceId,
    userId: o.userId,
    actor: { kind: "session" as const, id: o.userId },
  };
  const out = await startLinkRun(db, caller, f.paymentBatchId, f.masterBatchId);
  if (out.kind !== "ok") throw new Error(`link run: ${out.kind}`);
  await runLinkJobs(db, f.paymentBatchId);
  const links = await forWorkspace({ workspaceId: o.workspaceId }, db).paymentFileLinks.listByRun(
    out.run.id,
  );
  const ambiguous = links.find((l) => l.status === "ambiguous");
  const none = links.find((l) => l.status === "none");
  if (!ambiguous || !none) throw new Error("link fixture: expected an ambiguous and a none link");
  return { ...f, ambiguousLinkId: ambiguous.id, noneLinkId: none.id };
}
