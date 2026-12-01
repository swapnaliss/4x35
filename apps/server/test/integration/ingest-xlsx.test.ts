/**
 * XLSX ingest through the HTTP app and real pg-boss workers on a real Postgres 17 (M2-02).
 *   AC 5  uploading the .xls, .xlsb, .xlsm and .ods fixtures answers 415 problem+json with a distinct
 *         `type` for each, and no batch or Record is created
 *   AC 6  uploading the two-sheet fixture creates Records from the default sheet (the first with a
 *         header row) with location {kind, sheet, row (sheet row number), columns}
 *   AC 4  (server side) the German row whose postcode cell holds the number 1234 carries
 *         `ingest.xlsx.leading_zero_lost` on its record, and its cell text stays 1234
 * Also: the batch is a `master_list` (format xlsx, encoding utf-8, no delimiter or EOL); a sheet with
 * no address columns fails `xlsx.no_address_columns`; an unreadable workbook is 422
 * `xlsx.unreadable` with a failed batch and no parse job; a replayed parse job changes nothing.
 * Every value is synthetic (fictional names and addresses).
 */
import { readFileSync } from "node:fs";
import { withTx } from "@4x35/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  createTestDatabase,
  hasDatabase,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import type { App } from "../../src/app.js";
import { PARSE_XLSX_JOB, parseXlsxBatch } from "../../src/ingest/parse-xlsx.job.js";
import { REFUSED_WORKBOOKS } from "../../src/ingest/routes.js";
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

const FIXTURES = new URL("../../../../fixtures/ingest/xlsx/", import.meta.url);
const fixture = (file: string) => new Uint8Array(readFileSync(new URL(file, FIXTURES)));
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function form(bytes: Uint8Array, name: string): FormData {
  const fd = new FormData();
  fd.append("file", new File([bytes], name, { type: XLSX_MIME }));
  return fd;
}

/** A one-sheet workbook (synthetic) written by SheetJS. */
function workbook(rows: (string | number)[][]): Uint8Array {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Sheet1");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

describe.skipIf(!hasDatabase)(
  "XLSX ingest (M2-02, real Postgres + pg-boss)",
  { timeout: 60_000 },
  () => {
    let t: TestDb;
    let app: App;
    let jobs: JobRuntime;
    let ws: SeededWorkspace;
    let owner: TestSession;

    beforeAll(async () => {
      t = await createTestDatabase("ingest-xlsx", { migrate: true });
      app = testApp(t.db, t.pool);
      jobs = await startBoss({
        connectionString: urlFor(t.name),
        mode: "all",
        db: t.db,
        pollingIntervalSeconds: 0.5,
      });
      ws = await seedWorkspace(t.db, "ingest-xlsx");
      owner = await sessionFor(t.db, ws.owner.id);
    }, 120_000);
    afterAll(async () => {
      await jobs?.stop();
      await t?.dropAndClose();
    }, 120_000);

    const upload = (fd: FormData) =>
      call(app, `/api/v1/workspaces/${ws.id}/batches`, {
        method: "POST",
        session: owner,
        body: fd,
      });

    const count = async (table: "batches" | "records") =>
      Number(
        (
          await t.pool.query<{ n: string }>(
            table === "batches"
              ? "select count(*) as n from batches where workspace_id = $1"
              : "select count(*) as n from records r join batches b on b.id = r.batch_id where b.workspace_id = $1",
            [ws.id],
          )
        ).rows[0]?.n,
      );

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

    const settled = (id: string) =>
      waitFor("batch settled", async () => {
        const row = await batchRow(id);
        return row && !["uploaded", "parsing", "parsed", "structuring"].includes(row.status)
          ? row
          : undefined;
      });

    it("AC 5: .xls, .xlsb, .xlsm and .ods answer 415 problem+json with a distinct type each; nothing is written", async () => {
      const batchesBefore = await count("batches");
      const recordsBefore = await count("records");
      const types: string[] = [];
      for (const ext of ["xls", "xlsb", "xlsm", "ods"] as const) {
        const res = await upload(form(fixture(`refused.${ext}`), `suppliers.${ext}`));
        expect(res.status).toBe(415);
        expect(res.headers.get("content-type")).toBe("application/problem+json");
        const body = (await res.json()) as { type: string; status: number; detail: string };
        expect(body).toMatchObject({
          type: REFUSED_WORKBOOKS[ext].type,
          status: 415,
          detail: REFUSED_WORKBOOKS[ext].detail,
        });
        types.push(body.type);
      }
      expect(new Set(types).size).toBe(4);
      expect(types).toEqual([
        "urn:4x35:problem:upload.xls_not_supported",
        "urn:4x35:problem:upload.xlsb_not_supported",
        "urn:4x35:problem:upload.xlsm_not_supported",
        "urn:4x35:problem:upload.ods_not_supported",
      ]);
      expect(await count("batches")).toBe(batchesBefore);
      expect(await count("records")).toBe(recordsBefore);
    });

    it("AC 6 + AC 4: the two-sheet fixture creates Records from the default sheet with {sheet, row, columns}", async () => {
      const res = await upload(form(fixture("two-sheet.xlsx"), "synthetic-suppliers.xlsx"));
      expect(res.status).toBe(201);
      const { batch } = (await res.json()) as { batch: { id: string } };
      expect(await batchRow(batch.id)).toMatchObject({
        kind: "master_list",
        format: "xlsx",
        encoding: "utf-8",
        delimiter: null,
        eol: null,
      });
      expect((await settled(batch.id))?.status).toBe("ready_for_review");

      const { rows } = await t.pool.query<{
        location: Record<string, unknown>;
        party_role: string;
        name: string | null;
        original_lines: string[];
        country_hint: string | null;
      }>(
        `select location, party_role, name, original_lines, country_hint from records
        where batch_id = $1 order by (location->>'row')::int`,
        [batch.id],
      );
      const columns = ["address1", "address2", "country"];
      expect(rows.map((r) => r.location)).toEqual([
        {
          kind: "cell",
          sheet: "Suppliers",
          row: 2,
          columns,
          findings: [{ code: "ingest.xlsx.leading_zero_lost", column: 3, digits: 4, expected: 5 }],
        },
        { kind: "cell", sheet: "Suppliers", row: 3, columns },
        { kind: "cell", sheet: "Suppliers", row: 4, columns },
        { kind: "cell", sheet: "Suppliers", row: 6, columns },
        { kind: "cell", sheet: "Suppliers", row: 7, columns },
      ]);
      expect(rows.map((r) => [r.name, r.original_lines, r.country_hint, r.party_role])).toEqual([
        ["Muster Werkzeug GmbH", ["Beispielweg 12", "Musterstadt", "DE"], "DE", "party"],
        ["Exemple Outils SARL", ["12 rue de l'Exemple", "Villexemple", "FR"], "FR", "party"],
        ["サンプル商事株式会社", ["見本町1-2-3", "架空市", "JP"], "JP", "party"],
        // Core's country list covers every ISO code since M2-10, so GR and RU get a hint too.
        ["Παράδειγμα Εμπορική ΑΕ", ["Οδός Υποδείγματος 7", "Δειγματούπολη", "GR"], "GR", "party"],
        ["Пример Торг ООО", ["ул. Образцовая, д. 5", "Примерск", "RU"], "RU", "party"],
      ]);
      // No record comes from the first sheet ("Summary" has no header row).
      expect(rows.every((r) => r.location.sheet === "Suppliers")).toBe(true);
    });

    it("a replayed parse job changes nothing", async () => {
      const res = await upload(form(fixture("numeric-postcodes.xlsx"), "numeric.xlsx"));
      expect(res.status).toBe(201);
      const { batch } = (await res.json()) as { batch: { id: string } };
      await settled(batch.id);
      const before = await count("records");
      await withTx(t.db, (tx) =>
        parseXlsxBatch(tx, { type: "BatchUploaded", workspaceId: ws.id, batchId: batch.id }),
      );
      expect(await count("records")).toBe(before);
    });

    it("a sheet without address columns fails xlsx.no_address_columns; an unreadable workbook is 422 xlsx.unreadable with no parse job", async () => {
      const res = await upload(
        form(
          workbook([
            ["name", "city"],
            ["Muster GmbH", "Musterstadt"],
          ]),
          "x.xlsx",
        ),
      );
      expect(res.status).toBe(201);
      const { batch } = (await res.json()) as { batch: { id: string } };
      expect(await settled(batch.id)).toMatchObject({
        status: "failed",
        failure_reason: "xlsx.no_address_columns",
      });

      // A ZIP that passes the guard (content types + workbook part) but whose workbook is not XML.
      const broken = XLSX.CFB.utils.cfb_new();
      XLSX.CFB.utils.cfb_add(
        broken,
        "[Content_Types].xml",
        new TextEncoder().encode(
          '<Types><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
        ),
      );
      XLSX.CFB.utils.cfb_add(broken, "xl/workbook.xml", new TextEncoder().encode("not xml"));
      const bytes = new Uint8Array(
        XLSX.CFB.write(broken, { type: "array", fileType: "zip" }) as ArrayBuffer,
      );
      const bad = await upload(form(bytes, "broken.xlsx"));
      expect(bad.status).toBe(422);
      const body = (await bad.json()) as { batchId: string; reason: string };
      expect(body.reason).toBe("xlsx.unreadable");
      expect((await batchRow(body.batchId))?.status).toBe("failed");
      const jobsFor = await t.pool.query(
        "select 1 from pgboss.job where name = $1 and data->>'batchId' = $2",
        [PARSE_XLSX_JOB, body.batchId],
      );
      expect(jobsFor.rowCount).toBe(0);
    });
  },
);
