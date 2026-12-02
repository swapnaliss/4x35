/**
 * Column mapping through the HTTP app on a real Postgres 17 with pg-boss (M2-05 AC 3).
 *   - a valid PUT moves the batch to `parsing` and enqueues exactly one job, in the same transaction
 *     (a failing enqueue rolls the move back)
 *   - replaying the same Idempotency-Key returns the same response without a second job
 *   - a duplicate (sha256, pack, version, form) answers 409 with the existing batch id
 *   - a form the pack does not allow answers 422 problem+json
 * Then the confirmed map drives the parse: the German-header file's records carry the street,
 * number, postcode, town and region cells as address lines. Every value is synthetic.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createTestDatabase,
  hasDatabase,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import type { App } from "../../src/app.js";
import { type JobRuntime, startBoss } from "../../src/jobs/boss.js";
import { configurePacks, defaultPacks } from "../../src/modules/ingest/mapping/packs.js";
import {
  call,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  type TestSession,
  testApp,
} from "../identity-support.js";
import { syntheticCsv } from "../slice-support.js";
import { jobsOfBatch, urlFor, waitFor } from "../support.js";

// Run from the repo root (the gate) without the integration config: its timeouts, set here.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const FIXTURES = new URL("../../../../fixtures/ingest/", import.meta.url);
const fixture = (rel: string) => new Uint8Array(readFileSync(new URL(rel, FIXTURES)));

interface MappingJson {
  editable: boolean;
  sheets: string[];
  sheet: string | null;
  columns: { column: number; key: string; header: string }[];
  sampleRows: string[][];
  rowCount: number;
  suggestions: { column: number; role: string; confidence: string; reason: string }[];
  confirmed: { column: number; role: string }[] | null;
  packs: { id: string; version: string; ref: string; forms: string[] }[];
  batch: { id: string; status: string; mapping: string; format: string };
}

const CORE = { id: "core-minimal", version: "0.1.0" };
const CBPR = { id: "cbpr-plus-generic", version: "1.1.0" };
const SYNTHETIC_COLUMNS = [
  { column: 0, role: "name" },
  { column: 1, role: "addressLine1" },
  { column: 2, role: "addressLine2" },
  { column: 3, role: "country" },
];

describe.skipIf(!hasDatabase)("column mapping (M2-05, real Postgres + pg-boss)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime | undefined;
  let ws: SeededWorkspace;
  let owner: TestSession;

  beforeAll(async () => {
    t = await createTestDatabase("mapping", { migrate: true });
    app = testApp(t.db, t.pool);
    // Send-only first: queued jobs stay queued, so the PUT's job can be counted.
    jobs = await startBoss({ connectionString: urlFor(t.name), mode: "web", db: t.db });
    ws = await seedWorkspace(t.db, "mapping");
    owner = await sessionFor(t.db, ws.owner.id);
  }, 120_000);
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  }, 120_000);

  const base = () => `/api/v1/workspaces/${ws.id}/batches`;

  async function uploadForReview(
    bytes: Uint8Array,
    name = "synthetic.csv",
    form = "hybrid",
  ): Promise<string> {
    const body = new FormData();
    body.append("file", new File([bytes], name));
    body.append("form", form);
    body.append("mapping", "review");
    const res = await call(app, base(), { method: "POST", session: owner, body });
    expect(res.status).toBe(201);
    const json = (await res.json()) as { batch: { id: string; status: string; mapping: string } };
    expect(json.batch).toMatchObject({ status: "uploaded", mapping: "pending" });
    return json.batch.id;
  }

  const put = (batchId: string, body: unknown, key?: string) =>
    call(app, `${base()}/${batchId}/mapping`, {
      method: "PUT",
      session: owner,
      body,
      ...(key ? { headers: { "idempotency-key": key } } : {}),
    });

  const statusOf = async (id: string) =>
    (
      await t.pool.query<{ status: string; column_map: Record<string, string> | null }>(
        "select status, column_map from batches where id = $1",
        [id],
      )
    ).rows[0];

  const auditCount = async (id: string) =>
    Number(
      (
        await t.pool.query<{ n: string }>(
          "select count(*) as n from audit_events where action = 'batch.mapping_confirmed' and subject = $1",
          [`batch:${id}`],
        )
      ).rows[0]?.n,
    );

  it("upload for review: the batch waits in `uploaded` with no parse job; GET shows columns, suggestions and packs", async () => {
    const id = await uploadForReview(fixture("mapping/german-headers.csv"), "german-headers.csv");
    expect(await jobsOfBatch(t.db, id)).toEqual([]);
    const res = await call(app, `${base()}/${id}/mapping`, { session: owner });
    expect(res.status).toBe(200);
    const m = (await res.json()) as MappingJson;
    expect(m.editable).toBe(true);
    expect(m.batch).toMatchObject({ format: "csv", mapping: "pending", status: "uploaded" });
    expect(m.columns.map((c) => c.key)).toEqual([
      "Firmenname",
      "Straße",
      "Hausnummer",
      "PLZ",
      "Ort",
      "Bundesland",
      "Land",
      "IBAN",
      "Kundennummer",
    ]);
    expect(m.suggestions.map((s) => s.role)).toEqual([
      "name",
      "street",
      "buildingNumber",
      "postcode",
      "town",
      "region",
      "country",
      "iban",
      "ignore",
    ]);
    expect(m.sampleRows).toHaveLength(4);
    expect(m.rowCount).toBe(4);
    expect(m.confirmed).toBeNull();
    expect(m.packs.map((p) => p.ref)).toEqual([
      "core-minimal@0.1.0",
      "bnp-paribas@1.1.0",
      "cbpr-plus-generic@1.1.0",
      "danske@1.1.0",
      "deutsche-bank@1.1.0",
      "handelsbanken@1.1.0",
      "ing@1.1.0",
      "nordea@1.1.0",
      "seb@1.1.0",
      "zkb@1.1.0",
    ]);
    expect(m.packs.every((p) => p.forms.includes("hybrid") && p.forms.includes("structured"))).toBe(
      true,
    );
  });

  it("AC 3: a valid PUT moves the batch to parsing and enqueues exactly one job; the same Idempotency-Key replays it without a second job", async () => {
    const id = await uploadForReview(syntheticCsv());
    const body = { columns: SYNTHETIC_COLUMNS, pack: CBPR, form: "hybrid" };
    const first = await put(id, body, `m2-05-${id}`);
    expect(first.status).toBe(200);
    const firstText = await first.text();
    expect(JSON.parse(firstText).batch).toMatchObject({
      status: "parsing",
      mapping: "confirmed",
      pack: CBPR,
      form: "hybrid",
    });
    const row = await statusOf(id);
    expect(row?.status).toBe("parsing");
    expect(row?.column_map).toEqual({
      "@mapping": "confirmed",
      name: "name",
      addressLine1: "address1",
      addressLine2: "address2",
      country: "country",
    });
    const queued = await jobsOfBatch(t.db, id);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ name: "ingest.parse-csv", state: "created" });
    expect(await auditCount(id)).toBe(1);

    const replay = await put(id, body, `m2-05-${id}`);
    expect(replay.status).toBe(200);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
    expect(await replay.text()).toBe(firstText);
    expect(await jobsOfBatch(t.db, id)).toHaveLength(1);
    expect(await auditCount(id)).toBe(1);
    console.log(
      `AC 3: PUT → parsing, ${queued.length} job (${queued[0]?.name}); replay → same body, 1 job`,
    );

    // Without the key, a second confirmation finds the batch past `uploaded`: 409.
    const again = await put(id, body);
    expect(again.status).toBe(409);
    expect(again.headers.get("content-type")).toBe("application/problem+json");
    expect(await jobsOfBatch(t.db, id)).toHaveLength(1);
  });

  it("AC 3: a duplicate (sha256, pack, version, form) answers 409 with the existing batch's id", async () => {
    const bytes = syntheticCsv();
    const first = await uploadForReview(bytes, "synthetic.csv", "hybrid");
    expect(
      (await put(first, { columns: SYNTHETIC_COLUMNS, pack: CBPR, form: "hybrid" })).status,
    ).toBe(200);
    // The same file uploaded for the other form is a new batch; confirming it with the first one's
    // pack and form would make two batches with one key.
    const second = await uploadForReview(bytes, "synthetic.csv", "structured");
    expect(second).not.toBe(first);
    const res = await put(second, { columns: SYNTHETIC_COLUMNS, pack: CBPR, form: "hybrid" });
    expect(res.status).toBe(409);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    const p = (await res.json()) as { status: number; batchId: string; detail: string };
    expect(p).toMatchObject({ status: 409, batchId: first });
    expect((await statusOf(second))?.status).toBe("uploaded");
    expect(await jobsOfBatch(t.db, second)).toEqual([]);
    console.log(
      `AC 3: duplicate → 409 batchId ${p.batchId === first ? "= the first batch" : p.batchId}`,
    );
  });

  it("BL-01 7301083196: the picker offers only the latest version, but an older version named explicitly still confirms", async () => {
    const id = await uploadForReview(syntheticCsv());
    const m = (await (await call(app, `${base()}/${id}/mapping`, { session: owner })).json()) as {
      packs: { ref: string }[];
    };
    const refs = m.packs.map((p) => p.ref);
    expect(refs).toContain("cbpr-plus-generic@1.1.0");
    expect(refs).not.toContain("cbpr-plus-generic@1.0.0");
    const older = { id: "cbpr-plus-generic", version: "1.0.0" };
    const res = await put(id, { columns: SYNTHETIC_COLUMNS, pack: older, form: "hybrid" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { batch: { pack: unknown } }).batch.pack).toEqual(older);
    expect((await statusOf(id))?.status).toBe("parsing");
  });

  it("AC 3: a form the pack does not allow answers 422 problem+json; so do an unknown pack and an invalid map", async () => {
    const restore = configurePacks(() => [
      ...defaultPacks(),
      {
        id: "structured-only",
        version: "0.0.1",
        ref: "structured-only@0.0.1",
        title: "Synthetic test pack: structured addresses only",
        effectiveFrom: null,
        sources: [],
        messageVersions: [{ version: "pain.001.001.09", forms: ["structured"] }],
        forms: ["structured"],
      },
    ]);
    try {
      const id = await uploadForReview(syntheticCsv());
      const cases: [unknown, string][] = [
        [
          {
            columns: SYNTHETIC_COLUMNS,
            pack: { id: "structured-only", version: "0.0.1" },
            form: "hybrid",
          },
          "mapping.form_not_allowed",
        ],
        [
          { columns: SYNTHETIC_COLUMNS, pack: { id: "no-such", version: "1.0.0" }, form: "hybrid" },
          "mapping.pack_unknown",
        ],
        [
          {
            columns: [
              { column: 0, role: "name" },
              { column: 1, role: "country" },
              { column: 3, role: "country" },
            ],
            pack: CORE,
            form: "hybrid",
          },
          "mapping.role_twice",
        ],
        [
          {
            columns: [
              { column: 1, role: "addressLine1" },
              { column: 1, role: "town" },
            ],
            pack: CORE,
            form: "hybrid",
          },
          "mapping.column_twice",
        ],
        [
          { columns: [{ column: 2, role: "addressLine2" }], pack: CORE, form: "hybrid" },
          "mapping.address_order",
        ],
        [
          { columns: [{ column: 0, role: "name" }], pack: CORE, form: "hybrid" },
          "mapping.no_address",
        ],
        [
          { columns: [{ column: 9, role: "town" }], pack: CORE, form: "hybrid" },
          "mapping.column_unknown",
        ],
        [
          { columns: SYNTHETIC_COLUMNS, pack: CORE, form: "hybrid", sheet: "Sheet1" },
          "mapping.sheet_unknown",
        ],
      ];
      for (const [body, reason] of cases) {
        const res = await put(id, body);
        expect(res.status, reason).toBe(422);
        expect(res.headers.get("content-type")).toBe("application/problem+json");
        expect(((await res.json()) as { reason: string }).reason).toBe(reason);
      }
      expect((await statusOf(id))?.status).toBe("uploaded");
      expect(await jobsOfBatch(t.db, id)).toEqual([]);
      // The same pack accepts its own form.
      const ok = await put(id, {
        columns: SYNTHETIC_COLUMNS,
        pack: { id: "structured-only", version: "0.0.1" },
        form: "structured",
      });
      expect(ok.status).toBe(200);
      console.log(`AC 3: 422 problem+json for ${cases.map((c) => c[1]).join(", ")}`);
    } finally {
      restore();
    }
  });

  it("a payment file's mapping is fixed by its format: GET is read-only, PUT answers 409", async () => {
    const body = new FormData();
    body.append(
      "file",
      new File([fixture("pain001/pain.001.001.09-default-lf-spaces.xml")], "payments.xml"),
    );
    body.append("mapping", "review");
    const up = await call(app, base(), { method: "POST", session: owner, body });
    expect(up.status).toBe(201);
    const id = ((await up.json()) as { batch: { id: string; mapping: string } }).batch.id;
    const m = (await (
      await call(app, `${base()}/${id}/mapping`, { session: owner })
    ).json()) as MappingJson;
    expect(m).toMatchObject({ editable: false, columns: [], suggestions: [] });
    expect(m.batch).toMatchObject({ format: "pain001", mapping: "auto" });
    const res = await put(id, { columns: SYNTHETIC_COLUMNS, pack: CORE, form: "hybrid" });
    expect(res.status).toBe(409);
  });

  it("XLSX: GET lists the sheets; a sheet without a header row answers 422; PUT stores the sheet", async () => {
    const id = await uploadForReview(fixture("xlsx/two-sheet.xlsx"), "two-sheet.xlsx");
    const m = (await (
      await call(app, `${base()}/${id}/mapping`, { session: owner })
    ).json()) as MappingJson;
    expect(m.sheets).toEqual(["Summary", "Suppliers"]);
    expect(m.sheet).toBe("Suppliers");
    const summary = await call(app, `${base()}/${id}/mapping?sheet=Summary`, { session: owner });
    expect(summary.status).toBe(422);
    expect(((await summary.json()) as { reason: string }).reason).toBe("xlsx.no_header");
    const res = await put(id, {
      columns: m.suggestions.map(({ column, role }) => ({ column, role })),
      sheet: "Suppliers",
      pack: CORE,
      form: "structured",
    });
    expect(res.status).toBe(200);
    expect((await statusOf(id))?.column_map).toMatchObject({
      "@mapping": "confirmed",
      "@sheet": "Suppliers",
      postcode: "postcode",
    });
    expect((await jobsOfBatch(t.db, id))[0]?.name).toBe("ingest.parse-xlsx");
  });

  it("same transaction: when the enqueue fails, the batch stays `uploaded` with its map pending and no audit event", async () => {
    const id = await uploadForReview(syntheticCsv());
    await jobs?.stop(); // no active pg-boss: enqueueInTx throws inside the transaction
    jobs = undefined;
    const res = await put(id, { columns: SYNTHETIC_COLUMNS, pack: CORE, form: "hybrid" });
    expect(res.status).toBe(500);
    const row = await statusOf(id);
    expect(row).toEqual({ status: "uploaded", column_map: { "@mapping": "pending" } });
    expect(await auditCount(id)).toBe(0);
    console.log(
      "AC 3: enqueue failure → batch still uploaded, map pending, no audit row (one transaction)",
    );
  });

  it("the confirmed map drives the parse: German headers → records with street, number, postcode, town and region lines", async () => {
    jobs = await startBoss({
      connectionString: urlFor(t.name),
      mode: "all",
      db: t.db,
      pollingIntervalSeconds: 0.5,
    });
    // Uploaded for the other form than the first test's, so it is a new batch.
    const id = await uploadForReview(
      fixture("mapping/german-headers.csv"),
      "german-headers.csv",
      "structured",
    );
    const m = (await (
      await call(app, `${base()}/${id}/mapping`, { session: owner })
    ).json()) as MappingJson;
    const res = await put(id, {
      columns: m.suggestions.map(({ column, role }) => ({ column, role })),
      pack: CORE,
      form: "structured",
    });
    expect(res.status).toBe(200);
    await waitFor(
      "the German batch to finish",
      async () => {
        const s = (await statusOf(id))?.status;
        return s === "ready_for_review" || s === "failed" ? s : undefined;
      },
      60_000,
    );
    expect((await statusOf(id))?.status).toBe("ready_for_review");
    const { rows } = await t.pool.query<{
      name: string;
      original_lines: string[];
      location: { columns: string[] };
      country_hint: string | null;
    }>(
      "select name, original_lines, location, country_hint from records where batch_id = $1 order by (location->>'row')::int",
      [id],
    );
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      name: "Muster Werkzeug GmbH",
      original_lines: ["Beispielweg", "12", "80331", "München", "Bayern", "DE"],
      location: { columns: ["Straße", "Hausnummer", "PLZ", "Ort", "Bundesland", "Land"] },
      country_hint: "DE",
    });
    // The confirmed map is still the stored one after the parse (pack and form too).
    const after = (await (
      await call(app, `${base()}/${id}/mapping`, { session: owner })
    ).json()) as MappingJson;
    expect(after.editable).toBe(false);
    expect(after.confirmed?.map((a) => a.role)).toEqual([
      "name",
      "street",
      "buildingNumber",
      "postcode",
      "town",
      "region",
      "country",
      "iban",
    ]);
  });
});
