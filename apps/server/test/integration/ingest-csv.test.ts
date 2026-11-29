/**
 * CSV ingest through the HTTP app and real pg-boss workers on a real Postgres 17 (M2-01).
 *   AC 7  an upload of 20,001 data rows → 422 problem+json; the batch is `failed`, no parse job
 *   AC 8  a Windows-1252 upload → Records whose `original_lines` are correct UTF-8; the batch row
 *         stores the detected encoding, delimiter and EOL
 * Every value is synthetic (fictional names and addresses).
 */
import { readFileSync } from "node:fs";
import { forWorkspace } from "@4x35/db";
import { decodeCsvText } from "@4x35/formats";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  hasDatabase,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import type { App } from "../../src/app.js";
import { PARSE_CSV_JOB } from "../../src/ingest/parse-csv.job.js";
import { type JobRuntime, startBoss } from "../../src/jobs/boss.js";
import {
  call,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  type TestSession,
  testApp,
} from "../identity-support.js";
import { csvForm } from "../slice-support.js";
import { urlFor, waitFor } from "../support.js";

const FIXTURES = new URL("../../../../fixtures/ingest/csv/", import.meta.url);
const fixture = (file: string) => new Uint8Array(readFileSync(new URL(file, FIXTURES)));

describe.skipIf(!hasDatabase)("CSV ingest (M2-01, real Postgres + pg-boss)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime;
  let ws: SeededWorkspace;
  let owner: TestSession;

  beforeAll(async () => {
    t = await createTestDatabase("ingest-csv", { migrate: true });
    app = testApp(t.db, t.pool);
    jobs = await startBoss({
      connectionString: urlFor(t.name),
      mode: "all",
      db: t.db,
      pollingIntervalSeconds: 0.5,
    });
    ws = await seedWorkspace(t.db, "ingest-csv");
    owner = await sessionFor(t.db, ws.owner.id);
  }, 120_000);
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  }, 120_000);

  const upload = (bytes: Uint8Array) =>
    call(app, `/api/v1/workspaces/${ws.id}/batches`, {
      method: "POST",
      session: owner,
      body: csvForm(bytes),
    });

  const batchRow = async (id: string) => {
    const { rows } = await t.pool.query<{
      status: string;
      failure_reason: string | null;
      encoding: string;
      delimiter: string | null;
      eol: string | null;
    }>("select status, failure_reason, encoding, delimiter, eol from batches where id = $1", [id]);
    return rows[0];
  };

  it("AC 7: 20,001 data rows → 422 problem+json, the batch is failed(csv.too_many_rows), no parse job", async () => {
    const lines = ["name,address1,country"];
    for (let i = 0; i < 20_001; i++) lines.push(`Example Supplier ${i},${i + 1} Sample Road,DE`);
    const bytes = new TextEncoder().encode(`${lines.join("\n")}\n`);
    expect(bytes.byteLength).toBeLessThan(10 * 1024 * 1024);

    const res = await upload(bytes);
    expect(res.status).toBe(422);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    const body = (await res.json()) as {
      type: string;
      title: string;
      status: number;
      detail: string;
      batchId: string;
      reason: string;
    };
    expect(body).toMatchObject({ type: "about:blank", status: 422, reason: "csv.too_many_rows" });
    expect(body.detail).toContain("20,000");

    const row = await batchRow(body.batchId);
    expect(row).toMatchObject({ status: "failed", failure_reason: "csv.too_many_rows" });
    // Detection succeeded, so the format is stored even on the failed batch.
    expect(row).toMatchObject({ encoding: "utf-8", delimiter: ",", eol: "lf" });
    const parse = await t.pool.query(
      "select 1 from pgboss.job where name = $1 and data->>'batchId' = $2",
      [PARSE_CSV_JOB, body.batchId],
    );
    expect(parse.rows).toHaveLength(0);
    const records = await forWorkspace({ workspaceId: ws.id }, t.db).records.listByBatch(
      body.batchId,
    );
    expect(records).toHaveLength(0);

    // The same file again is the same failed batch, answered the same way (P-upload-dedup).
    const again = await upload(bytes);
    expect(again.status).toBe(422);
    expect(((await again.json()) as { batchId: string }).batchId).toBe(body.batchId);
  }, 120_000);

  it("AC 8: a Windows-1252 upload creates Records with correct UTF-8 original_lines; the batch stores encoding, delimiter and EOL", async () => {
    const bytes = fixture("windows-1252-semicolon-crlf.csv");
    // The fixture really is Windows-1252: not valid UTF-8, and it holds 0x80–0x9F bytes.
    expect(() => new TextDecoder("utf-8", { fatal: true }).decode(bytes)).toThrow();
    expect(bytes.some((b) => b >= 0x80 && b <= 0x9f)).toBe(true);

    const res = await upload(bytes);
    expect(res.status).toBe(201);
    const { batch } = (await res.json()) as { batch: { id: string; fileName: string | null } };
    // The file name is kept as sent (BL-01 7254082472); `csvForm` names every upload this way.
    expect(batch.fileName).toBe("synthetic.csv");
    expect(await batchRow(batch.id)).toMatchObject({
      encoding: "windows-1252",
      delimiter: ";",
      eol: "crlf",
    });

    await waitFor("batch parsed", async () => {
      const row = await batchRow(batch.id);
      return row && !["uploaded", "parsing"].includes(row.status) ? row : undefined;
    });
    const records = await forWorkspace({ workspaceId: ws.id }, t.db).records.listByBatch(batch.id);
    expect(records).toHaveLength(11);
    const byName = new Map(records.map((r) => [r.name, r]));
    // Read back through SQL: the stored text is what Postgres holds (UTF-8), not a JS-side copy.
    const { rows } = await t.pool.query<{ name: string; original_lines: string[] }>(
      "select name, original_lines from records where batch_id = $1",
      [batch.id],
    );
    const stored = new Map(rows.map((r) => [r.name, r.original_lines]));
    expect(stored.get("O’Connell Trading Ltd")).toEqual([
      "Dock Road 2 – Unit 5",
      "Cork T12 X0Y1",
      "IE",
    ]);
    expect(stored.get("Prix €uro Brasserie")).toEqual(["8 quai d’Orsay", "75007 Paris", "FR"]);
    expect(stored.get("Fjordvik Handel AS")).toEqual(["Sjøgata 14", "4005 Stavanger", "NO"]);
    expect(stored.get("Müller & Weiß GmbH")).toEqual([
      "Hauptstraße 27",
      "Hinterhof",
      "80331 München",
      "DE",
    ]);
    expect(stored.get("Café Hélène SARL")).toEqual(["12 rue de l'Église", "75004 Paris", "FR"]);
    expect(stored.get("Søndergaard ApS")).toEqual([
      "Østergade 9\nbaghuset",
      "1100 København K",
      "DK",
    ]);
    // Every stored line is the Windows-1252 decoding of the original bytes, never a substitute.
    const text = decodeCsvText(bytes, {
      encoding: "windows-1252",
      bom: false,
      delimiter: ";",
      quote: '"',
      eol: "\r\n",
      quoteAll: false,
    });
    for (const lines of stored.values()) {
      for (const line of lines) {
        expect(line).not.toContain("�");
        expect(text).toContain(line);
      }
    }
    expect(byName.get("Åkerlund Trä AB")?.location).toMatchObject({ kind: "cell", row: 13 });
  }, 120_000);
});
