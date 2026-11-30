/**
 * pain.001 ingest through the HTTP app and real pg-boss workers on a real Postgres 17 (M2-03).
 *   AC 8  uploading the .09 fixture creates one `payment_file` batch and one Record per party with
 *         an address; each Record's location (XPath, byte range, PmtInf/tx indexes, role) and
 *         payment context are stored, and the byte range slices the `PstlAdr` out of the original
 *   AC 3  the DOCTYPE and XXE fixtures are refused with problem+json and no batch is written; a
 *         non-UTF-8 declaration is a failed batch (`pain001.encoding_unsupported`) and no parse job
 * Every value is synthetic (fictional names, addresses and accounts).
 */
import { readFileSync } from "node:fs";
import { forWorkspace } from "@4x35/db";
import { readPain001 } from "@4x35/formats";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  hasDatabase,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import type { App } from "../../src/app.js";
import { PARSE_PAIN001_JOB } from "../../src/ingest/parse-pain001.job.js";
import { type JobRuntime, startBoss } from "../../src/jobs/boss.js";
import {
  call,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  type TestSession,
  testApp,
} from "../identity-support.js";
import { urlFor, waitFor } from "../support.js";

const FIXTURES = new URL("../../../../fixtures/ingest/pain001/", import.meta.url);
const fixture = (file: string) => new Uint8Array(readFileSync(new URL(file, FIXTURES)));

function xmlForm(bytes: Uint8Array, name: string): FormData {
  const fd = new FormData();
  fd.append("file", new File([bytes], name, { type: "application/xml" }));
  return fd;
}

describe.skipIf(!hasDatabase)("pain.001 ingest (M2-03, real Postgres + pg-boss)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime;
  let ws: SeededWorkspace;
  let owner: TestSession;

  beforeAll(async () => {
    t = await createTestDatabase("ingest-pain001", { migrate: true });
    app = testApp(t.db, t.pool);
    jobs = await startBoss({
      connectionString: urlFor(t.name),
      mode: "all",
      db: t.db,
      pollingIntervalSeconds: 0.5,
    });
    ws = await seedWorkspace(t.db, "ingest-pain001");
    owner = await sessionFor(t.db, ws.owner.id);
  }, 120_000);
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  }, 120_000);

  const upload = (bytes: Uint8Array, name: string) =>
    call(app, `/api/v1/workspaces/${ws.id}/batches`, {
      method: "POST",
      session: owner,
      body: xmlForm(bytes, name),
    });

  const batchCount = async () =>
    Number(
      (
        await t.pool.query<{ n: string }>(
          "select count(*) as n from batches where workspace_id = $1",
          [ws.id],
        )
      ).rows[0]?.n,
    );

  it("AC 8: a .09 upload creates one payment_file batch and one Record per party, with location and payment context stored", async () => {
    const file = "pain.001.001.09-default-lf-spaces.xml";
    const bytes = fixture(file);
    const read = readPain001(bytes);
    if (!read.ok) throw new Error(JSON.stringify(read.findings));
    const parties = read.document.parties;
    expect(parties).toHaveLength(12);

    const res = await upload(bytes, file);
    expect(res.status).toBe(201);
    const { batch } = (await res.json()) as { batch: { id: string } };
    const { rows: batchRows } = await t.pool.query<{
      kind: string;
      format: string;
      encoding: string;
      delimiter: string | null;
      eol: string | null;
    }>("select kind, format, encoding, delimiter, eol from batches where id = $1", [batch.id]);
    expect(batchRows[0]).toEqual({
      kind: "payment_file",
      format: "pain001",
      encoding: "utf-8",
      delimiter: null,
      eol: "lf",
    });

    await waitFor("payment file parsed", async () => {
      const { rows } = await t.pool.query<{ status: string }>(
        "select status from batches where id = $1",
        [batch.id],
      );
      const s = rows[0]?.status;
      return s && !["uploaded", "parsing"].includes(s) ? s : undefined;
    });
    const { rows: status } = await t.pool.query<{ status: string; failure_reason: string | null }>(
      "select status, failure_reason from batches where id = $1",
      [batch.id],
    );
    // The parse job ran and moved the batch on (structuring or ready_for_review), not to failed.
    expect(status[0]?.status).not.toBe("failed");
    expect(status[0]?.failure_reason).toBeNull();

    // Read back through SQL: what Postgres holds, not a JS-side copy.
    const { rows } = await t.pool.query<{
      location: {
        kind: string;
        xpath: string;
        byteStart: number;
        byteEnd: number;
        pmtInfIndex: number | null;
        txIndex: number | null;
        partyRole: string;
        lineElements: string[];
        account: { iban: string | null; other: string | null; bic: string | null };
        context: {
          version: string;
          serviceLevel: string | null;
          currencies: string[];
          debtorCountry: string | null;
          creditorCountry: string | null;
        };
      };
      party_role: string;
      name: string | null;
      original_lines: string[];
      country_hint: string | null;
    }>(
      "select location, party_role, name, original_lines, country_hint from records where batch_id = $1 order by (location->>'byteStart')::int",
      [batch.id],
    );
    // One Record per party with a PstlAdr: exactly the reader's parties, in document order.
    expect(rows).toHaveLength(parties.length);
    const latin1 = Buffer.from(bytes).toString("latin1");
    rows.forEach((row, i) => {
      const p = parties[i];
      if (!p) throw new Error(`party ${i}`);
      expect(row.party_role).toBe(p.partyRole);
      expect(row.name).toBe(p.name);
      expect(row.original_lines).toEqual(p.originalLines);
      expect(row.country_hint).toBe(p.countryHint);
      expect(row.location).toEqual({
        kind: "xml",
        xpath: p.location.xpath,
        byteStart: p.location.byteStart,
        byteEnd: p.location.byteEnd,
        pmtInfIndex: p.location.pmtInfIndex,
        txIndex: p.location.txIndex,
        partyRole: p.partyRole,
        lineElements: p.lineElements,
        account: p.account,
        context: { version: "pain.001.001.09", ...p.context },
      });
      // The stored range slices exactly one PstlAdr element out of the original bytes.
      const slice = latin1.slice(row.location.byteStart, row.location.byteEnd);
      expect(slice.startsWith("<PstlAdr>")).toBe(true);
      expect(slice.endsWith("</PstlAdr>")).toBe(true);
    });

    // Concrete values from the fixture: the first creditor and its transaction context.
    const creditor = rows.find(
      (r) =>
        r.location.xpath === "/Document/CstmrCdtTrfInitn/PmtInf[1]/CdtTrfTxInf[1]/Cdtr/PstlAdr",
    );
    expect(creditor?.party_role).toBe("creditor");
    expect(creditor?.name).toBe("Müller & Weiß GmbH");
    expect(creditor?.location).toMatchObject({ pmtInfIndex: 0, txIndex: 0 });
    expect(creditor?.location.account.iban).toMatch(/^[A-Z]{2}\d{2}/);
    expect(creditor?.location.context.currencies.length).toBeGreaterThan(0);
    const initg = rows.find((r) => r.party_role === "initiating_party");
    expect(initg?.location).toMatchObject({ pmtInfIndex: null, txIndex: null });

    // The repository reads the same records back (workspace-scoped).
    const viaRepo = await forWorkspace({ workspaceId: ws.id }, t.db).records.listByBatch(batch.id);
    expect(viaRepo).toHaveLength(parties.length);
  }, 120_000);

  for (const file of ["pain.001.001.09-doctype.xml", "pain.001.001.09-xxe.xml"]) {
    it(`AC 3: ${file} → 422 problem+json before any batch is written`, async () => {
      const before = await batchCount();
      const res = await upload(fixture(file), file);
      expect(res.status).toBe(422);
      expect(res.headers.get("content-type")).toBe("application/problem+json");
      const body = (await res.json()) as { status: number; detail: string; batchId?: string };
      expect(body.status).toBe(422);
      expect(body.detail).toMatch(/DOCTYPE/);
      expect(body.batchId).toBeUndefined();
      expect(await batchCount()).toBe(before);
    }, 60_000);
  }

  it("a non-UTF-8 declaration → 422 problem+json, the batch is failed(pain001.encoding_unsupported), no parse job", async () => {
    const file = "pain.001.001.09-iso-8859-1.xml";
    const res = await upload(fixture(file), file);
    expect(res.status).toBe(422);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    const body = (await res.json()) as { batchId: string; reason: string; detail: string };
    expect(body.reason).toBe("pain001.encoding_unsupported");
    expect(body.detail).toMatch(/UTF-8/);
    const { rows } = await t.pool.query<{ status: string; failure_reason: string; kind: string }>(
      "select status, failure_reason, kind from batches where id = $1",
      [body.batchId],
    );
    expect(rows[0]).toEqual({
      status: "failed",
      failure_reason: "pain001.encoding_unsupported",
      kind: "payment_file",
    });
    const parse = await t.pool.query(
      "select 1 from pgboss.job where name = $1 and data->>'batchId' = $2",
      [PARSE_PAIN001_JOB, body.batchId],
    );
    expect(parse.rows).toHaveLength(0);
  }, 60_000);
});
