/**
 * The dataset stage on a real Postgres 17 with real pg-boss workers (M2-11).
 *   AC 4  seeding from the committed extracts twice leaves the same row counts; `dataset_versions`
 *         holds the source URL, retrieval date and sha256
 *   AC 5  `〒112-0001 東京都文京区白山` → romanised prefecture, city and town (`dataset`, citing the
 *         Japan Post record); a different kanji town → no value, `dataset.no_match`
 *   AC 6  a postcode with two places in the extract → no value, `dataset.ambiguous` with the count
 *   AC 7  with the dataset tables empty the job completes and records carry the deterministic partial
 * Plus: one lookup query per chunk, a missing table or a timeout turns the stage off (never an
 * error), and the restricted app role may only read the dataset tables. Party names are synthetic;
 * the address lines use real public places from the CC-BY GeoNames and Japan Post extracts.
 */
import { buildProposal, type Candidate, CORE_MINIMAL, type Element, runPipeline } from "@4x35/core";
import { datasetLoader, datasetRepository, withTx } from "@4x35/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedGeonames } from "../../../../packages/db/seed/datasets/geonames.ts";
import { seedJpPost } from "../../../../packages/db/seed/datasets/jp-post.ts";
import {
  createTestDatabase,
  hasDatabase,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import type { App } from "../../src/app.js";
import { type JobRuntime, startBoss } from "../../src/jobs/boss.js";
import {
  chunkDatasetLookup,
  type DatasetsOffReason,
} from "../../src/modules/structuring/datasets.js";
import { structuringInput } from "../../src/modules/structuring/structure.job.js";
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

const CSV = [
  "name,address1,address2,country",
  "Example Party Hakusan,〒112-0001 東京都文京区白山,,JP",
  "Example Party Honkomagome,〒112-0001 東京都文京区本駒込,,JP",
  "Example Party Lausick,Musterweg 4,04651 BAD LAUSICK,DE",
  "Example Party Berlin,Musterweg 4,10115 BERLIN,DE",
  "Example Party Munich,Musterweg 4,80331 MUNCHEN,DE",
  "Example Party London,1 Example Street,LONDON EC1A 1BB,GB",
].join("\n");

interface StoredField {
  element: string;
  index: number;
  value: string;
  provenance: Candidate["provenance"];
}

interface ProposalRow {
  record_id: string;
  name: string;
  original_lines: string[];
  fields: StoredField[];
  findings: { ruleId: string; message: string }[];
  rejected: unknown[];
}

describe.skipIf(!hasDatabase)("dataset lookup (M2-11, real Postgres + pg-boss)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime;
  let ws: SeededWorkspace;
  let owner: TestSession;
  const tmpDir = process.env.TMPDIR ?? "/tmp";

  beforeAll(async () => {
    t = await createTestDatabase("datasets", { migrate: true });
    app = testApp(t.db, t.pool);
    jobs = await startBoss({
      connectionString: urlFor(t.name),
      mode: "all",
      db: t.db,
      pollingIntervalSeconds: 0.5,
    });
    ws = await seedWorkspace(t.db, "datasets");
    owner = await sessionFor(t.db, ws.owner.id);
  }, 120_000);
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  }, 120_000);

  /**
   * Upload the CSV (plus one row naming the run, so the second upload is not a duplicate of the
   * first) and wait until the batch is ready for review; returns its Proposals by name.
   */
  async function structure(run: string): Promise<Map<string, ProposalRow>> {
    const res = await call(app, `/api/v1/workspaces/${ws.id}/batches`, {
      method: "POST",
      session: owner,
      body: csvForm(new TextEncoder().encode(`${CSV}\nExample Party ${run},Sample Road 1,,\n`)),
    });
    expect(res.status).toBe(201);
    const batchId = ((await res.json()) as { batch: { id: string } }).batch.id;
    await waitFor("ready_for_review", async () => {
      const { rows } = await t.pool.query<{ status: string }>(
        "select status from batches where id = $1",
        [batchId],
      );
      return rows[0]?.status === "ready_for_review" ? true : undefined;
    });
    const { rows } = await t.pool.query<ProposalRow>(
      `select p.record_id, r.name, r.original_lines, p.fields, p.findings, p.rejected
         from proposals p join records r on r.id = p.record_id
        where r.batch_id = $1 order by r.name`,
      [batchId],
    );
    expect(rows).toHaveLength(7);
    return new Map(rows.map((r) => [r.name, r]));
  }

  const field = (row: ProposalRow | undefined, element: string) =>
    row?.fields.find((f) => f.element === element);

  it("AC 7: with the dataset tables empty the job completes and records carry the deterministic partial", async () => {
    expect(await datasetLoader(t.db).counts()).toEqual({
      geonamesPostal: 0,
      jpPost: 0,
      datasetVersions: 0,
    });
    const rows = await structure("empty");
    for (const row of rows.values()) {
      // Exactly what the pipeline gives with no dataset stage at all.
      const { proposal } = await runPipeline(
        structuringInput(
          {
            id: row.record_id,
            originalLines: row.original_lines,
            location: {
              kind: "cell",
              sheet: null,
              row: 2,
              columns: ["address1", "address2", "country"],
            },
          },
          { name: "name", address1: "address1", address2: "address2", country: "country" },
        ),
        { pack: CORE_MINIMAL, charset: null },
      );
      expect(
        row.fields.map((f) => [f.element, f.value, f.provenance]),
        row.name,
      ).toEqual(proposal.fields.map((f) => [f.element, f.value, f.provenance]));
      expect(
        row.findings.map((f) => f.ruleId),
        row.name,
      ).toEqual(proposal.findings.map((f) => f.ruleId));
      expect(row.fields.some((f) => f.provenance.kind === "dataset")).toBe(false);
    }
  });

  it("an empty dataset is reported off once per chunk, in one query", async () => {
    const reasons: DatasetsOffReason[] = [];
    const hits = await withTx(t.db, async (tx) => {
      const lookup = chunkDatasetLookup(datasetRepository(tx), { onOff: (r) => reasons.push(r) });
      const all = await Promise.all([
        lookup.lookup({ geonames: { country: "DE", postcodeKey: "10115" }, jpPost: null }),
        lookup.lookup({ geonames: { country: "DE", postcodeKey: "80331" }, jpPost: null }),
        lookup.lookup({ geonames: null, jpPost: "1120001" }),
      ]);
      expect(lookup.queries()).toBe(1);
      return all;
    });
    expect(hits.every((h) => h.geonames === null && h.jpPost === null)).toBe(true);
    expect(reasons).toEqual(["geonames-postal not loaded", "japanpost-roman not loaded"]);
  });

  it("a missing table turns the stage off without breaking the job transaction", async () => {
    const reasons: DatasetsOffReason[] = [];
    await withTx(t.db, async (tx) => {
      await tx.execute("alter table geonames_postal rename to geonames_postal_gone");
      const lookup = chunkDatasetLookup(datasetRepository(tx), { onOff: (r) => reasons.push(r) });
      const hits = await lookup.lookup({
        geonames: { country: "DE", postcodeKey: "10115" },
        jpPost: null,
      });
      expect(hits).toEqual({ geonames: null, jpPost: null });
      // The savepoint rolled back; the transaction still works.
      expect((await tx.execute("select 1 as one")).rows).toEqual([{ one: 1 }]);
      await tx.execute("alter table geonames_postal_gone rename to geonames_postal");
    });
    expect(reasons).toEqual(["dataset table missing"]);
  });

  it("a timeout (or any failure) turns the stage off; the adapter never rejects", async () => {
    const reasons: DatasetsOffReason[] = [];
    const timedOut = Object.assign(new Error("canceling statement due to statement timeout"), {
      code: "57014",
    });
    const lookup = chunkDatasetLookup(
      {
        versions: async () => [],
        lookupChunk: async () => {
          throw timedOut;
        },
      },
      { onOff: (r) => reasons.push(r) },
    );
    await expect(
      lookup.lookup({ geonames: { country: "DE", postcodeKey: "10115" }, jpPost: null }),
    ).resolves.toEqual({ geonames: null, jpPost: null });
    expect(reasons).toEqual(["lookup timed out"]);
  });

  it("AC 4: seeding the committed extracts twice leaves the same counts; versions carry url, date, sha256", async () => {
    const opts = { fixtures: true, fresh: false, tmpDir };
    const log = () => {};
    const g1 = await seedGeonames(t.db, opts, log);
    const j1 = await seedJpPost(t.db, opts, log);
    const first = await datasetLoader(t.db).counts();
    const g2 = await seedGeonames(t.db, opts, log);
    const j2 = await seedJpPost(t.db, opts, log);
    const second = await datasetLoader(t.db).counts();

    expect([g1.status, j1.status, g2.status, j2.status]).toEqual([
      "loaded",
      "loaded",
      "unchanged",
      "unchanged",
    ]);
    // 220 extract lines: AE and HK excluded (2), two exact duplicates dropped (FR 40210, IN 143002).
    expect(first).toEqual({ geonamesPostal: 216, jpPost: 30, datasetVersions: 2 });
    expect(g1).toMatchObject({ rows: 216, excluded: 2, skipped: 0 });
    // 32 Japan Post rows: 0660005's town is split over 3 rows and merged into 1.
    expect(j1).toMatchObject({ rows: 30 });
    expect(second).toEqual(first);

    const versions = await datasetRepository(t.db).versions();
    expect(versions.map((v) => [v.dataset, v.rowCount])).toEqual([
      ["geonames-postal", 216],
      ["japanpost-roman", 30],
    ]);
    for (const v of versions) {
      expect(v.sourceUrl).toMatch(/^fixtures\/datasets\/.+ \(extract of https:\/\/.+\.zip\)$/);
      expect(v.retrieved).toBe("2026-11-24");
      expect(v.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(v.id).toBe(`${v.dataset}@2026-11-24.${v.sha256.slice(0, 12)}`);
    }
    const merged = await t.pool.query<{ town_kanji: string; town_roman: string }>(
      "select town_kanji, town_roman from jp_post where postcode = '0660005'",
    );
    expect(merged.rows).toHaveLength(1);
    expect(merged.rows[0]?.town_roman).toMatch(/^KYOUWA\(.*BANCHI\)$/);
  });

  it("AC 5, AC 6: seeded datasets give cited dataset values, knownTown spans and the findings", async () => {
    const rows = await structure("seeded");
    for (const row of rows.values()) {
      const rebuilt = buildProposal(
        { id: row.record_id, originalLines: row.original_lines },
        CORE_MINIMAL,
        row.fields.map((f) => ({
          element: { element: f.element as Element, index: f.index },
          value: f.value,
          provenance: f.provenance,
        })),
      );
      expect(rebuilt.rejected, row.name).toEqual([]);
    }

    // AC 5: romanised prefecture, city and town from the Japan Post record matched by postcode.
    const hakusan = rows.get("Example Party Hakusan");
    const recordKey = "1120001|東京都|文京区|白山（２～５丁目）";
    const jpv = (await datasetRepository(t.db).versions()).find(
      (v) => v.dataset === "japanpost-roman",
    )?.id;
    for (const [element, value, start, end] of [
      ["CtrySubDvsn", "TOKYO TO", 10, 13],
      ["DstrctNm", "BUNKYOU KU", 13, 16],
      ["TwnLctnNm", "HAKUSAN", 16, 18],
    ] as const) {
      expect(field(hakusan, element), element).toEqual({
        element,
        index: 0,
        value,
        provenance: {
          kind: "dataset",
          datasetId: jpv,
          recordKey,
          unique: true,
          source: { start, end },
        },
        // M2-15: the stored field carries its confidence-table score (dataset, deterministic,
        // validators agree = 0.7); dataset values are never auto-approvable whatever the score.
        confidence: 0.7,
      });
    }
    expect(hakusan?.findings).toEqual([]);

    // AC 5: same postcode, different kanji town → no value, dataset.no_match.
    const honkomagome = rows.get("Example Party Honkomagome");
    expect(honkomagome?.fields.some((f) => f.provenance.kind === "dataset")).toBe(false);
    expect(honkomagome?.findings.map((f) => f.ruleId)).toEqual(["dataset.no_match"]);

    // AC 6: 04651 has two places in the extract (Eulatal, Bad Lausick).
    const lausick = rows.get("Example Party Lausick");
    expect(lausick?.fields.some((f) => f.provenance.kind === "dataset")).toBe(false);
    expect(lausick?.findings.map((f) => f.ruleId)).toEqual(["dataset.ambiguous"]);
    expect(lausick?.findings[0]?.message).toContain("2 distinct places");
    expect(field(lausick, "TwnNm")).toMatchObject({
      value: "BAD LAUSICK",
      provenance: { kind: "span" },
    });

    // Exact span: kept as written (knownTown is a pipeline result for M2-15, not stored).
    const berlin = rows.get("Example Party Berlin");
    expect(field(berlin, "TwnNm")).toMatchObject({ value: "BERLIN", provenance: { kind: "span" } });
    expect(berlin?.findings).toEqual([]);

    // Folded level: MUNCHEN → the GeoNames spelling München, cited.
    const munich = rows.get("Example Party Munich");
    expect(field(munich, "TwnNm")).toMatchObject({
      value: "München",
      provenance: { kind: "dataset", recordKey: "DE|80331|München", unique: true },
    });

    // GB: outward codes only in GeoNames → partial coverage, no value.
    const london = rows.get("Example Party London");
    expect(london?.findings.map((f) => f.ruleId)).toContain("dataset.partial_coverage");
    expect(london?.fields.some((f) => f.provenance.kind === "dataset")).toBe(false);
  });

  it("the restricted app role may read the dataset tables and nothing else", async () => {
    const role = await t.pool.query("select 1 from pg_roles where rolname = 'fourx35_app'");
    if (role.rowCount === 0) return; // the migrating role may not create roles (0006)
    for (const table of ["dataset_versions", "geonames_postal", "jp_post"]) {
      const { rows } = await t.pool.query<Record<string, boolean>>(
        `select has_table_privilege('fourx35_app', $1, 'SELECT') as s,
                has_table_privilege('fourx35_app', $1, 'INSERT') as i,
                has_table_privilege('fourx35_app', $1, 'UPDATE') as u,
                has_table_privilege('fourx35_app', $1, 'DELETE') as d,
                has_table_privilege('fourx35_app', $1, 'TRUNCATE') as t`,
        [table],
      );
      expect(rows[0], table).toEqual({ s: true, i: false, u: false, d: false, t: false });
    }
  });
});
