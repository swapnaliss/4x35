/**
 * Upload hardening and parse limits (M1-08 AC 3, AC 1 at the route, AC 6), against a real Postgres
 * 17 and real pg-boss workers. Every file is synthetic and built here.
 *   rows.limit        a 20,001-row CSV fails its batch with reason `rows.limit`; 20,000 rows pass
 *   parse.timeout     a parse that exceeds the worker timeout fails its batch, and `/healthz` keeps
 *                     answering while it runs and after it
 *   parse.crashed     a parse that runs out of worker heap fails its batch; the process lives on
 *   body limit        413 before the body is fully read (a streamed body is cut off early)
 *   guard at route    XLSX bytes named `.csv` → 415; DOCTYPE XML → 422; since M2-02 an XLSX
 *                     container that passes the guard reaches the XLSX check (here: 422
 *                     `xlsx.unreadable`, its batch failed)
 *   quota             `settings.quotas.rowsPerDay` fails the batch that passes it, then 429
 *   dead letters      owner 200 with only the workspace's batches, reviewer 403, other workspace 404
 */
import { randomUUID } from "node:crypto";
import { crc32, deflateRawSync } from "node:zlib";
import { MAX_DATA_ROWS, ROWS_LIMIT_REASON } from "@4x35/core";
import { forWorkspace, withTx } from "@4x35/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createTestDatabase, hasDatabase, type TestDb } from "../../../packages/db/test/harness.js";
import type { App } from "../src/app.js";
import { configureParseWorker, PARSE_FAILURES, parsesRunning } from "../src/ingest/parse-worker.js";
import { type JobRuntime, startBoss } from "../src/jobs/boss.js";
import { enqueueInTx } from "../src/jobs/enqueue.js";
import { defineJob } from "../src/jobs/registry.js";
import { QUOTA_REASON } from "../src/security/quota.js";
import {
  addMember,
  call,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  type TestSession,
  testApp,
} from "./identity-support.js";
import { csvForm } from "./slice-support.js";
import { urlFor, waitFor } from "./support.js";

class SyntheticJobError extends Error {
  override name = "SyntheticJobError";
}
defineJob({
  kind: "test.m1-08-dead",
  schema: z.object({ note: z.string() }),
  retryDelaySeconds: 1,
  async handler() {
    throw new SyntheticJobError("synthetic failure");
  },
});

const enc = new TextEncoder();

/** A synthetic list with `rows` data rows (unique per call, so it never dedups). */
function listCsv(rows: number, pad = 0): Uint8Array {
  const tag = randomUUID().slice(0, 8);
  const filler = "x".repeat(pad);
  const lines = ["name,address1,address2,country"];
  for (let i = 0; i < rows; i++)
    lines.push(`Supplier ${tag}-${i},${i + 1} Sample Road${filler},Testville,DE`);
  return enc.encode(`${lines.join("\n")}\n`);
}

/** A minimal real XLSX container (stored entries), as the guard expects one. */
function xlsxBytes(): Uint8Array {
  const parts = [
    ["[Content_Types].xml", '<?xml version="1.0"?><Types/>'],
    ["xl/workbook.xml", '<?xml version="1.0"?><workbook/>'],
  ] as const;
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [n, text] of parts) {
    const name = Buffer.from(n);
    const data = Buffer.from(text);
    const body = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(parts.length, 8);
  eocd.writeUInt16LE(parts.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, eocd]));
}

function namedForm(bytes: Uint8Array, name: string, kind?: string): FormData {
  const fd = new FormData();
  fd.append("file", new File([bytes], name));
  if (kind) fd.append("kind", kind);
  return fd;
}

describe.skipIf(!hasDatabase)("upload hardening and parse limits (M1-08)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime;
  let a: SeededWorkspace;
  let b: SeededWorkspace;

  beforeAll(async () => {
    t = await createTestDatabase("limits", { migrate: true });
    app = testApp(t.db, t.pool);
    jobs = await startBoss({
      connectionString: urlFor(t.name),
      mode: "all",
      db: t.db,
      pollingIntervalSeconds: 0.5,
    });
    a = await seedWorkspace(t.db, "limits-a");
    b = await seedWorkspace(t.db, "limits-b");
  });
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  });

  /** A fresh reviewer of `w` (each has its own upload limit of 10/min). */
  async function uploader(w: SeededWorkspace): Promise<TestSession> {
    const u = await addMember(t.db, w.id, "limits-uploader", "reviewer");
    return sessionFor(t.db, u.id);
  }

  async function upload(w: SeededWorkspace, s: TestSession, body: FormData) {
    return call(app, `/api/v1/workspaces/${w.id}/batches`, { method: "POST", session: s, body });
  }

  /** Waits until the batch is past parsing (its records are written, so they count against the
   *  quota), and returns it. Later steps can queue behind other tests' large batches. */
  async function parsed(w: SeededWorkspace, batchId: string, timeoutMs = 90_000) {
    return waitFor(
      "the batch to pass parsing",
      async () => {
        const row = await forWorkspace({ workspaceId: w.id }, t.db).batches.get(batchId);
        return row && !["uploaded", "parsing"].includes(row.status) ? row : undefined;
      },
      timeoutMs,
    );
  }

  /** A rejected upload: 422 problem+json naming the failed batch and its reason. */
  async function rejected(res: Response) {
    expect(res.status).toBe(422);
    const body = (await res.json()) as { batchId: string; reason: string };
    return body;
  }

  it(`AC 3: a ${MAX_DATA_ROWS + 1}-row CSV fails the batch with reason rows.limit; ${MAX_DATA_ROWS} rows pass the limit`, async () => {
    const s = await uploader(a);
    const over = await rejected(await upload(a, s, csvForm(listCsv(MAX_DATA_ROWS + 1))));
    expect(over.reason).toBe(ROWS_LIMIT_REASON);
    const failed = await forWorkspace({ workspaceId: a.id }, t.db).batches.get(over.batchId);
    expect(failed).toMatchObject({ status: "failed", failureReason: ROWS_LIMIT_REASON });
    const records = await forWorkspace({ workspaceId: a.id }, t.db).records.countByStatus(
      over.batchId,
    );
    expect(records).toEqual([]);

    const at = await upload(a, s, csvForm(listCsv(MAX_DATA_ROWS)));
    expect(at.status).toBe(201);
    const atId = ((await at.json()) as { batch: { id: string } }).batch.id;
    // Past the parse job (in the worker too): all 20,000 records written.
    const ok = await waitFor(
      "the 20,000-row batch to pass parsing",
      async () => {
        const row = await forWorkspace({ workspaceId: a.id }, t.db).batches.get(atId);
        return row && !["uploaded", "parsing"].includes(row.status) ? row : undefined;
      },
      90_000,
    );
    expect(ok.status).not.toBe("failed");
    const written = await forWorkspace({ workspaceId: a.id }, t.db).records.countByStatus(atId);
    expect(written.reduce((n, r) => n + r.n, 0)).toBe(MAX_DATA_ROWS);
    console.log(
      `AC 3: rows.limit at ${MAX_DATA_ROWS + 1} rows (422, batch failed); ${MAX_DATA_ROWS} rows → ${ok.status}`,
    );
  }, 180_000);

  it("AC 3: a parse that exceeds the worker timeout fails the batch, and /healthz keeps answering", async () => {
    // 25 ms from spawn: less than the worker needs to load its modules, so no machine finishes the
    // parse in time (400 ms was met on a fast CI runner).
    const restore = configureParseWorker({ timeoutMs: 25 });
    try {
      const s = await uploader(a);
      // While the worker reads the file, the main thread answers /healthz (each answer timed).
      const health: { status: number; ms: number }[] = [];
      let done = false;
      const probe = (async () => {
        while (!done) {
          if (parsesRunning() > 0) {
            const t0 = performance.now();
            const h = await app.request("/healthz");
            health.push({ status: h.status, ms: performance.now() - t0 });
          }
          await new Promise((r) => setTimeout(r, 5));
        }
      })();
      // About 9 MB: the worker cannot load, detect, decode and parse it in 25 ms.
      const res = await upload(a, s, csvForm(listCsv(19_000, 420)));
      done = true;
      await probe;
      const r = await rejected(res);
      expect(r.reason).toBe(PARSE_FAILURES.timeout);
      const failed = await forWorkspace({ workspaceId: a.id }, t.db).batches.get(r.batchId);
      expect(failed).toMatchObject({ status: "failed", failureReason: PARSE_FAILURES.timeout });
      expect(health.length).toBeGreaterThan(0);
      expect(health.every((h) => h.status === 200)).toBe(true);
      expect(Math.max(...health.map((h) => h.ms))).toBeLessThan(250);
      expect((await app.request("/healthz")).status).toBe(200);
      console.log(
        `AC 3: parse.timeout; /healthz answered 200 ${health.length} times during the parse, max ${Math.max(...health.map((h) => h.ms)).toFixed(1)} ms`,
      );
    } finally {
      restore();
    }
  }, 120_000);

  it("a parse that runs out of worker heap fails the batch with parse.crashed; the process lives on", async () => {
    const restore = configureParseWorker({
      maxOldGenerationSizeMb: 4,
      maxYoungGenerationSizeMb: 1,
    });
    try {
      const s = await uploader(a);
      const r = await rejected(await upload(a, s, csvForm(listCsv(19_000, 420))));
      expect(r.reason).toBe(PARSE_FAILURES.crashed);
      const failed = await forWorkspace({ workspaceId: a.id }, t.db).batches.get(r.batchId);
      expect(failed?.status).toBe("failed");
      expect((await app.request("/healthz")).status).toBe(200);
    } finally {
      restore();
    }
  }, 120_000);

  it("413 before the body is fully read: a streamed 50 MB body is cut off after the limit", async () => {
    const s = await uploader(a);
    let pulled = 0;
    const chunk = new Uint8Array(1024 * 1024).fill(0x61);
    const total = 50 * 1024 * 1024;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled >= total) return controller.close();
        pulled += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const res = await app.request(`/api/v1/workspaces/${a.id}/batches`, {
      method: "POST",
      headers: {
        cookie: s.cookie,
        "x-csrf-token": s.csrf,
        "content-type": "multipart/form-data; boundary=synthetic",
        "transfer-encoding": "chunked",
      },
      body: stream,
      // Node's fetch needs `duplex` for a stream body.
      duplex: "half",
    } as RequestInit);
    expect(res.status).toBe(413);
    // The limit is 10 MB + 64 KiB; the stream reads ahead by at most a chunk or two.
    expect(pulled).toBeLessThanOrEqual(13 * 1024 * 1024);
    console.log(`body limit: 413 after reading ${pulled} of ${total} bytes`);
  });

  it("413 for an 11 MB file with its content length declared", async () => {
    const s = await uploader(a);
    const res = await upload(a, s, csvForm(new Uint8Array(11 * 1024 * 1024).fill(0x61)));
    expect(res.status).toBe(413);
  });

  it("the guard at the route: XLSX bytes named .csv → 415, DOCTYPE XML → 422, a guard-passing XLSX container → the XLSX check (M2-02)", async () => {
    const s = await uploader(a);
    const mismatch = await upload(a, s, namedForm(xlsxBytes(), "suppliers.csv"));
    expect(mismatch.status).toBe(415);
    expect(((await mismatch.json()) as { detail: string }).detail).toMatch(/does not match/);
    const doctype = enc.encode('<?xml version="1.0"?><!DOCTYPE d [<!ENTITY x "y">]><Document/>');
    const xml = await upload(a, s, namedForm(doctype, "payments.xml"));
    expect(xml.status).toBe(422);
    // The stub container has no workbook content type: the XLSX check rejects it (M2-02).
    const xlsx = await upload(a, s, namedForm(xlsxBytes(), "suppliers.xlsx"));
    expect(xlsx.status).toBe(422);
    expect(((await xlsx.json()) as { reason: string }).reason).toBe("xlsx.unreadable");
    const batches = await forWorkspace({ workspaceId: a.id }, t.db).batches.list();
    expect(batches.filter((x) => x.format !== "csv").map((x) => [x.format, x.status])).toEqual([
      ["xlsx", "failed"],
    ]);
  });

  // BL-01 7303302592: `invoice.pdf` with no `kind` was declared CSV and answered 201.
  it("the guard at the route: a PDF (unknown extension, or named .csv) and PNG bytes → 415 unknown format, no batch written", async () => {
    const s = await uploader(a);
    const before = (await forWorkspace({ workspaceId: a.id }, t.db).batches.list()).length;
    const pdf = enc.encode("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n%%EOF\n");
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
    for (const [bytes, name] of [
      [pdf, "invoice.pdf"],
      [pdf, "invoice.csv"],
      [png, "scan.png"],
    ] as const) {
      const res = await upload(a, s, namedForm(bytes, name));
      expect(res.status, name).toBe(415);
      expect(res.headers.get("content-type"), name).toBe("application/problem+json");
      expect(((await res.json()) as { detail: string }).detail, name).toBe(
        "The file is not a CSV, XLSX, pain.001 or MT101 file.",
      );
    }
    expect((await forWorkspace({ workspaceId: a.id }, t.db).batches.list()).length).toBe(before);
  });

  it("the daily row quota: the batch that passes it fails with quota.rows_per_day, then uploads answer 429", async () => {
    const q = await seedWorkspace(t.db, "limits-quota");
    await t.pool.query(
      `update workspaces set settings = jsonb_set(settings, '{quotas}', '{"rowsPerDay": 3}'::jsonb) where id = $1`,
      [q.id],
    );
    const s = await sessionFor(t.db, q.reviewer.id);
    const first = await upload(q, s, csvForm(listCsv(2)));
    const firstId = ((await first.json()) as { batch: { id: string } }).batch.id;
    expect((await parsed(q, firstId)).status).not.toBe("failed");
    // 2 used + 2 > 3: the upload is written as a failed batch (422).
    const second = await rejected(await upload(q, s, csvForm(listCsv(2))));
    expect(second.reason).toBe(QUOTA_REASON);
    const failed = await forWorkspace({ workspaceId: q.id }, t.db).batches.get(second.batchId);
    expect(failed?.failureReason).toBe(QUOTA_REASON);
    // 2 + 1 = 3 fits exactly; then the day's rows are used up.
    const third = await upload(q, s, csvForm(listCsv(1)));
    expect(third.status).toBe(201);
    const thirdId = ((await third.json()) as { batch: { id: string } }).batch.id;
    expect((await parsed(q, thirdId)).status).not.toBe("failed");
    const refused = await upload(q, s, csvForm(listCsv(1)));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    // The quota counts records, written by the parse job: waiting past parsing is enough. Structuring
    // can queue behind AC 3's 20,000-row batch, so the test does not wait for it (up to 2 × 90 s).
  }, 180_000);

  it("AC 6: GET …/admin/dead-letters is 200 for an owner (only this workspace's batches), 403 for a reviewer, 404 for another workspace", async () => {
    const batchOf = async (w: SeededWorkspace) =>
      (
        await forWorkspace({ workspaceId: w.id }, t.db).batches.insert({
          kind: "master_list",
          format: "csv",
          original: enc.encode(randomUUID()),
          sha256: randomUUID().replaceAll("-", "").padEnd(64, "0"),
          encoding: "utf-8",
          packId: "synthetic-pack",
          packVersion: "1.0.0",
          form: "hybrid",
          createdBy: w.owner.id,
        })
      ).id;
    const batchA = await batchOf(a);
    const batchB = await batchOf(b);
    await withTx(t.db, async (tx) => {
      for (const batchId of [batchA, batchB]) {
        await enqueueInTx(
          tx,
          "test.m1-08-dead",
          { note: "synthetic" },
          { batchId, packRef: "synthetic-pack@1.0.0", step: "dead", chunk: 0 },
        );
      }
    });
    await waitFor(
      "both dead letters",
      async () => {
        const r = await t.pool.query(
          "select count(*)::int as n from pgboss.job where name = 'test.m1-08-dead.dlq'",
        );
        return r.rows[0].n === 2 ? true : undefined;
      },
      60_000,
    );
    const path = (w: SeededWorkspace) => `/api/v1/workspaces/${w.id}/admin/dead-letters`;
    const owner = await call(app, path(a), { session: await sessionFor(t.db, a.owner.id) });
    expect(owner.status).toBe(200);
    const body = (await owner.json()) as { deadLetters: { batchId: string; errorClass: string }[] };
    expect(body.deadLetters.map((d) => d.batchId)).toEqual([batchA]);
    expect(body.deadLetters[0]?.errorClass).toBe("SyntheticJobError");
    expect(JSON.stringify(body)).not.toContain("synthetic failure");
    const reviewer = await call(app, path(a), { session: await sessionFor(t.db, a.reviewer.id) });
    expect(reviewer.status).toBe(403);
    const other = await call(app, path(a), { session: await sessionFor(t.db, b.owner.id) });
    expect(other.status).toBe(404);
  }, 60_000); // root vitest config allows 5 s per test (BL-01 7274859687)
});
