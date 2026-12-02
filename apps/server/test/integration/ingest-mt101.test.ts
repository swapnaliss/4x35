/**
 * MT101 ingest through the HTTP app and real pg-boss workers on a real Postgres 17 (M2-04).
 *   AC 5  uploading an MT101 fixture creates the expected Records: one per 50F/50H/59/59F, with the
 *         MT location (message, txIndex, tag, option, byte range), party role, name, the address
 *         lines verbatim (F lines with their codes) and the country hint; none for 50C/50G/50L/59A
 * Also: the batch is a `payment_file` (format mt101, encoding utf-8, EOL crlf); a `.txt` upload with
 * no `kind` is read as MT101; a broken MT101 file is 422 with a `failed` batch and no parse job;
 * more than 20,000 parties is `rows.limit`; a replayed parse job changes nothing.
 * Every value is synthetic (fictional parties, accounts and BICs).
 */
import { readFileSync } from "node:fs";
import { forWorkspace, withTx } from "@4x35/db";
import { readMt101 } from "@4x35/formats";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  hasDatabase,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import type { App } from "../../src/app.js";
import { PARSE_MT101_JOB, parseMt101Batch } from "../../src/ingest/parse-mt101.job.js";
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

const FIXTURES = new URL("../../../../fixtures/ingest/mt101/", import.meta.url);
const fixture = (file: string) => new Uint8Array(readFileSync(new URL(file, FIXTURES)));

function mtForm(bytes: Uint8Array, name: string, kind?: string): FormData {
  const fd = new FormData();
  fd.append("file", new File([bytes], name, { type: "text/plain" }));
  if (kind) fd.append("kind", kind);
  return fd;
}

describe.skipIf(!hasDatabase)("MT101 ingest (M2-04, real Postgres + pg-boss)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime;
  let ws: SeededWorkspace;
  let owner: TestSession;

  beforeAll(async () => {
    t = await createTestDatabase("ingest-mt101", { migrate: true });
    app = testApp(t.db, t.pool);
    jobs = await startBoss({
      connectionString: urlFor(t.name),
      mode: "all",
      db: t.db,
      pollingIntervalSeconds: 0.5,
    });
    ws = await seedWorkspace(t.db, "ingest-mt101");
    owner = await sessionFor(t.db, ws.owner.id);
  }, 120_000);
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  }, 120_000);

  const upload = (form: FormData) =>
    call(app, `/api/v1/workspaces/${ws.id}/batches`, {
      method: "POST",
      session: owner,
      body: form,
    });

  const batchRow = async (id: string) => {
    const { rows } = await t.pool.query<{
      kind: string;
      format: string;
      status: string;
      failure_reason: string | null;
      encoding: string;
      delimiter: string | null;
      eol: string | null;
    }>(
      "select kind, format, status, failure_reason, encoding, delimiter, eol from batches where id = $1",
      [id],
    );
    return rows[0];
  };

  const parsed = (id: string) =>
    waitFor("batch structured", async () => {
      const row = await batchRow(id);
      return row && !["uploaded", "parsing", "parsed", "structuring"].includes(row.status)
        ? row
        : undefined;
    });

  it("AC 5: uploading an MT101 fixture creates the expected Records", async () => {
    const bytes = fixture("seq-b-ordering-customers-crlf.txt");
    const res = await upload(mtForm(bytes, "synthetic-payments.mt101"));
    expect(res.status).toBe(201);
    const { batch } = (await res.json()) as { batch: { id: string } };
    expect(await batchRow(batch.id)).toMatchObject({
      kind: "payment_file",
      format: "mt101",
      encoding: "utf-8",
      delimiter: null,
      eol: "crlf",
    });
    expect((await parsed(batch.id))?.status).toBe("ready_for_review");

    // Read back through SQL, in file order.
    const { rows } = await t.pool.query<{
      location: Record<string, unknown>;
      party_role: string;
      name: string | null;
      original_lines: string[];
      country_hint: string | null;
      status: string;
    }>(
      `select location, party_role, name, original_lines, country_hint, status from records
        where batch_id = $1 order by (location->>'byteStart')::int`,
      [batch.id],
    );
    const text = new TextDecoder().decode(bytes);
    const at = (needle: string) => text.indexOf(needle);
    // M2-20: the account (first line without "/"), or null, is stored for linking.
    const loc = (
      txIndex: number,
      tag: string,
      option: string,
      field: string,
      account: string | null = null,
    ) => ({
      kind: "mt",
      account,
      message: 0,
      txIndex,
      tag,
      option,
      byteStart: at(field),
      byteEnd: at(field) + field.length,
    });
    expect(rows.map(({ status: _s, ...r }) => r)).toEqual([
      {
        location: loc(
          1,
          "50",
          "F",
          ":50F:/SYNTHACC10010001\r\n1/BEISPIEL HANDEL AG\r\n2/MUSTERALLEE 7\r\n3/DE/80331 MUENCHEN",
          "SYNTHACC10010001",
        ),
        party_role: "debtor",
        name: "BEISPIEL HANDEL AG",
        original_lines: ["2/MUSTERALLEE 7", "3/DE/80331 MUENCHEN"],
        country_hint: "DE",
      },
      {
        location: loc(
          1,
          "59",
          "F",
          ":59F:1/FICTIVE SUPPLIES SAS\r\n2/12 RUE IMAGINAIRE\r\n3/FR/69001 LYON",
        ),
        party_role: "creditor",
        name: "FICTIVE SUPPLIES SAS",
        original_lines: ["2/12 RUE IMAGINAIRE", "3/FR/69001 LYON"],
        country_hint: "FR",
      },
      {
        location: loc(
          2,
          "59",
          "",
          ":59:EXEMPEL VERKSTAD AB\r\nPATTERNGATAN 3\r\nPO BOX 812\r\n111 22 STOCKHOLM",
        ),
        party_role: "creditor",
        name: "EXEMPEL VERKSTAD AB",
        original_lines: ["PATTERNGATAN 3", "PO BOX 812", "111 22 STOCKHOLM"],
        country_hint: null,
      },
      {
        location: loc(
          3,
          "50",
          "F",
          ":50F:IDNO/GB/SYNTH00012345\r\n1/JANE EXAMPLE\r\n1/AND JOHN SPECIMEN\r\n2/FLAT 2, 9 FICTION ROAD\r\n3/GB/SAMPLEBURY\r\n4/19800101",
        ),
        party_role: "debtor",
        name: "JANE EXAMPLE\nAND JOHN SPECIMEN",
        original_lines: ["2/FLAT 2, 9 FICTION ROAD", "3/GB/SAMPLEBURY"],
        country_hint: "GB",
      },
      {
        location: loc(
          3,
          "59",
          "F",
          ":59F:/SYNTHACC10030003\r\n1/PLACEHOLDER IMPORTS SPA\r\n2/VIA ESEMPIO 45\r\n3/IT/00184 ROMA",
          "SYNTHACC10030003",
        ),
        party_role: "creditor",
        name: "PLACEHOLDER IMPORTS SPA",
        original_lines: ["2/VIA ESEMPIO 45", "3/IT/00184 ROMA"],
        country_hint: "IT",
      },
    ]);
    // Every record went through structuring (no record left pending).
    expect(rows.every((r) => r.status !== "pending")).toBe(true);
    // The stored byte range addresses the field in the stored original.
    const { rows: orig } = await t.pool.query<{ original: Buffer }>(
      "select original from batches where id = $1",
      [batch.id],
    );
    const original = new Uint8Array(orig[0]?.original ?? []);
    expect(Buffer.from(original).equals(Buffer.from(bytes))).toBe(true);
    for (const r of rows) {
      const { byteStart, byteEnd } = r.location as { byteStart: number; byteEnd: number };
      expect(new TextDecoder().decode(original.subarray(byteStart, byteEnd))).toMatch(/^:5[09]/);
    }
  }, 120_000);

  it("AC 5: every fixture's stored Records match the reader; a .txt upload with no kind is MT101", async () => {
    for (const file of ["seq-a-ordering-customer-crlf.txt", "two-messages-crlf.txt"]) {
      const bytes = fixture(file);
      // The fixture's own `.txt` name and no `kind` field: read as MT101, not refused as CSV.
      const res = await upload(mtForm(bytes, file));
      expect(res.status).toBe(201);
      const { batch } = (await res.json()) as { batch: { id: string } };
      expect((await parsed(batch.id))?.status).toBe("ready_for_review");
      const expected = readMt101(bytes);
      if (!expected.ok) throw new Error("fixture not read");
      const records = await forWorkspace({ workspaceId: ws.id }, t.db).records.listByBatch(
        batch.id,
      );
      const sorted = [...records].sort(
        (a, b) =>
          ((a.location as { byteStart: number }).byteStart ?? 0) -
          ((b.location as { byteStart: number }).byteStart ?? 0),
      );
      expect(
        sorted.map((r) => ({
          location: r.location,
          partyRole: r.partyRole,
          name: r.name,
          originalLines: r.originalLines,
          countryHint: r.countryHint,
        })),
      ).toEqual(
        expected.parties.map((p) => ({
          location: { ...p.location, account: p.account },
          partyRole: p.partyRole,
          name: p.name,
          originalLines: p.addressLines,
          countryHint: p.countryHint,
        })),
      );
      // No record for 50C, 50G, 50L or 59A.
      const options = sorted.map((r) => {
        const l = r.location as { tag: string; option: string };
        return `${l.tag}${l.option}`;
      });
      for (const none of ["50C", "50G", "50L", "59A"]) expect(options).not.toContain(none);
    }
    // The C/O + PO box 4 × 35 address of the sequence A fixture is stored verbatim.
    const { rows } = await t.pool.query<{ original_lines: string[] }>(
      "select original_lines from records where name = 'SOCIETE EXEMPLE SARL'",
    );
    expect(rows[0]?.original_lines).toEqual(["C/O CABINET IMAGINAIRE", "BP 4521", "75001 PARIS"]);
  }, 120_000);

  it("a broken MT101 file → 422 problem+json, the batch is failed(mt101.malformed), no parse job", async () => {
    const bytes = new TextEncoder().encode(
      "{1:F01EXMPGB2LAXXX0000000009}{2:I101EXMPDEFFXXXXN}{4:\r\n:20:SYNTH-REF-0009\r\n:21:TX\r\n",
    );
    const res = await upload(mtForm(bytes, "broken.mt101"));
    expect(res.status).toBe(422);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    const body = (await res.json()) as { batchId: string; reason: string; detail: string };
    expect(body.reason).toBe("mt101.malformed");
    expect(body.detail).toContain("{4:");
    expect(await batchRow(body.batchId)).toMatchObject({
      kind: "payment_file",
      format: "mt101",
      status: "failed",
      failure_reason: "mt101.malformed",
    });
    const parse = await t.pool.query(
      "select 1 from pgboss.job where name = $1 and data->>'batchId' = $2",
      [PARSE_MT101_JOB, body.batchId],
    );
    expect(parse.rows).toHaveLength(0);
  }, 120_000);

  it("more than 20,000 parties → 422 rows.limit, the batch is failed, no parse job", async () => {
    const lines = ["{1:F01EXMPGB2LAXXX0000000010}{2:I101EXMPDEFFXXXXN}{4:", ":20:SYNTH-REF-0010"];
    for (let i = 0; i < 20_001; i++) lines.push(`:21:T${i}`, ":32B:EUR1,", ":59:N", "A 1");
    const bytes = new TextEncoder().encode(`${lines.join("\r\n")}\r\n-}`);
    const res = await upload(mtForm(bytes, "many.mt101"));
    expect(res.status).toBe(422);
    const body = (await res.json()) as { batchId: string; reason: string; detail: string };
    expect(body.reason).toBe("rows.limit");
    expect(body.detail).toContain("20,000 parties");
    expect(await batchRow(body.batchId)).toMatchObject({ status: "failed", eol: "crlf" });
    const parse = await t.pool.query(
      "select 1 from pgboss.job where name = $1 and data->>'batchId' = $2",
      [PARSE_MT101_JOB, body.batchId],
    );
    expect(parse.rows).toHaveLength(0);
  }, 120_000);

  it("a replayed parse job leaves the batch and its records unchanged", async () => {
    const { rows } = await t.pool.query<{ id: string }>(
      "select id from batches where format = 'mt101' and status = 'ready_for_review' limit 1",
    );
    const batchId = rows[0]?.id as string;
    expect(batchId).toBeDefined();
    const snapshot = async () =>
      (
        await t.pool.query(
          "select id, location, name, original_lines, status, version from records where batch_id = $1 order by id",
          [batchId],
        )
      ).rows;
    const before = await snapshot();
    expect(before.length).toBeGreaterThan(0);
    await withTx(t.db, (tx) =>
      parseMt101Batch(tx, { type: "BatchUploaded", workspaceId: ws.id, batchId }),
    );
    expect(await snapshot()).toEqual(before);
    expect((await batchRow(batchId))?.status).toBe("ready_for_review");
  }, 120_000);
});
