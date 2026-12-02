/**
 * The optional LLM step in the structuring job on a real Postgres 17 (M2-14, `.kiro/specs/llm-labeller/`).
 * The provider is replaced by a client that replays the 50 recorded v1 responses
 * (`packages/llm/fixtures/v1/`) and the constructed adversarial ones: no test calls the API.
 *
 *   AC 1  opt-in off (the default): zero adapter calls for a batch whose records all need help
 *   AC 2  every stored LLM field is a span whose offsets reproduce the value from the NFC input
 *   AC 3  repeated / absent / paraphrased substrings: element empty, finding, needs_review
 *   AC 4  malformed output and a provider 5xx after 2 retries: deterministic partial, needs_review
 *   AC 5  a second run on the same records: no provider call, same proposal, hits in llm_usage
 *   AC 6  per-batch token cap and daily spend cap: further records skip the call, needs_review
 *   AC 9  PATCH settings: 403 reviewer, 200 owner, audit event, Idempotency-Key replay
 *   AC 10 the captured pino output of a full fixture run holds no address line
 * Plus the restricted app role's grants on the two tables (migration 0009).
 */
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { Writable } from "node:stream";
import { LLM_SUBSTRING_NOT_UNIQUE, LLM_UNAVAILABLE, nfc } from "@4x35/core";
import { forWorkspace, withTx } from "@4x35/db";
import {
  AnthropicLabeller,
  labellerInput,
  type MessagesClient,
  type ProviderMessage,
  STAGE_CONCURRENCY,
  userMessage,
} from "@4x35/llm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  hasDatabase,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import type { App } from "../../src/app.js";
import type { LlmRuntime } from "../../src/modules/structuring/llm.js";
import { structureChunk } from "../../src/modules/structuring/structure.job.js";
import { createLogger } from "../../src/obs/logger.js";
import {
  call,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  testApp,
} from "../identity-support.js";
import { logsContain } from "../log-content.js";

interface Fixture {
  case: string;
  input: { lines: string[]; countryHint?: string; name?: string; mtOptionF?: boolean };
  response: ProviderMessage;
}
const ROOT = new URL("../../../../packages/llm/", import.meta.url);
const load = (dir: string): Fixture[] =>
  readdirSync(new URL(dir, ROOT))
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(new URL(`${dir}${f}`, ROOT), "utf8")) as Fixture);
const RECORDED = load("fixtures/v1/");
const CONSTRUCTED = load("test/fixtures/constructed/");
const byCase = (c: string) => {
  const f = [...RECORDED, ...CONSTRUCTED].find((x) => x.case === c);
  if (!f) throw new Error(c);
  return f;
};

/** The address lines a request carries, without the country hint line. */
const linesOf = (content: string) =>
  content.slice(content.indexOf("<address_data>\n") + 15, content.lastIndexOf("\n</address_data>"));

/** Answers each request from the fixture whose address lines it carries; counts calls. */
function replay(fixtures: readonly Fixture[]): MessagesClient & { calls: () => number } {
  const map = new Map<string, ProviderMessage>();
  for (const f of fixtures) map.set(linesOf(userMessage(labellerInput(f.input))), f.response);
  let n = 0;
  return {
    calls: () => n,
    create: async (body) => {
      n += 1;
      const r = map.get(linesOf(body.messages[0]?.content ?? ""));
      if (!r) throw Object.assign(new Error("no fixture for request"), { status: 400 });
      return r;
    },
  };
}

const failing = (status: number): MessagesClient & { calls: () => number } => {
  let n = 0;
  return {
    calls: () => n,
    create: async () => {
      n += 1;
      throw Object.assign(new Error("x"), { status });
    },
  };
};

const MODEL = "claude-haiku-5-5";

describe.skipIf(!hasDatabase)(
  "LLM span labeller in the structuring job (M2-14, real Postgres)",
  () => {
    let t: TestDb;
    let app: App;
    let ws: SeededWorkspace;

    beforeAll(async () => {
      t = await createTestDatabase("llm-structuring", { migrate: true });
      app = testApp(t.db, t.pool);
      ws = await seedWorkspace(t.db, "llm");
    }, 120_000);
    afterAll(async () => {
      await t?.dropAndClose();
    }, 120_000);

    const runtime = (
      client: MessagesClient,
      caps = { batchTokenCap: 1_900_000, dailySpendCapUsd: 0.32 },
    ): LlmRuntime => ({
      labeller: new AnthropicLabeller({ client, model: MODEL, sleep: async () => {} }),
      caps,
      db: t.db,
    });

    /** A batch in `structuring` with one pending record per fixture (synthetic lines and names). */
    async function seedBatch(workspaceId: string, fixtures: readonly Fixture[]) {
      const repos = forWorkspace({ workspaceId }, t.db);
      const bytes = randomBytes(16);
      const batch = await repos.batches.insert({
        kind: "master_list",
        format: "csv",
        original: bytes,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        encoding: "utf-8",
        packId: "core-minimal",
        packVersion: "0.1.0",
        form: "hybrid",
        createdBy: ws.owner.id,
      });
      await t.pool.query("update batches set status = 'structuring' where id = $1", [batch.id]);
      const recordIds: string[] = [];
      const caseOf = new Map<string, string>();
      for (const [i, f] of fixtures.entries()) {
        const r = await repos.records.insert({
          batchId: batch.id,
          location: f.input.mtOptionF
            ? {
                kind: "mt",
                message: 1,
                txIndex: 0,
                tag: "59F",
                option: "F",
                byteStart: 0,
                byteEnd: 1,
              }
            : {
                kind: "cell",
                sheet: null,
                row: i + 2,
                columns: f.input.lines.map((_, j) => `L${j}`),
              },
          partyRole: "creditor",
          name: f.input.name ?? null,
          originalLines: f.input.lines,
        });
        recordIds.push(r.id);
        caseOf.set(r.id, f.case);
      }
      return { batchId: batch.id, recordIds, caseOf };
    }

    async function structure(
      workspaceId: string,
      fixtures: readonly Fixture[],
      rt: LlmRuntime | null,
      logger?: ReturnType<typeof createLogger>,
    ) {
      const s = await seedBatch(workspaceId, fixtures);
      for (let i = 0; i < s.recordIds.length; i += 200) {
        await withTx(t.db, (tx) =>
          structureChunk(
            tx,
            { workspaceId, batchId: s.batchId, recordIds: s.recordIds.slice(i, i + 200) },
            logger,
            { llm: rt, correlationId: "llm-structuring-test" },
          ),
        );
      }
      const { rows } = await t.pool.query<{
        id: string;
        status: string;
        original_lines: string[];
        fields: {
          element: string;
          value: string;
          origin?: string;
          provenance: { kind: string; span?: { start: number; end: number } };
        }[];
        findings: { ruleId: string; target: { element: string } | null }[];
      }>(
        `select r.id, r.status, r.original_lines, p.fields, p.findings
         from records r join proposals p on p.record_id = r.id where r.batch_id = $1`,
        [s.batchId],
      );
      const byFixture = new Map(rows.map((r) => [s.caseOf.get(r.id) ?? "", r]));
      return { ...s, rows, byFixture };
    }

    const setOptIn = async (workspaceId: string, value: boolean) => {
      await forWorkspace({ workspaceId }, t.db).workspace.setLlmOptIn(value);
    };

    const usageRows = async (workspaceId: string) =>
      forWorkspace({ workspaceId }, t.db).llmUsage.list();

    it("AC 1: with llm_opt_in false (the default) the job makes zero provider calls", async () => {
      const w = await seedWorkspace(t.db, "llm-off");
      const settings = (await forWorkspace({ workspaceId: w.id }, t.db).workspace.get())?.settings;
      expect(settings?.llmOptIn).toBe(false);
      const client = replay(RECORDED);
      const r = await structure(w.id, RECORDED, runtime(client));
      expect(r.rows).toHaveLength(50);
      expect(client.calls()).toBe(0);
      expect(await usageRows(w.id)).toHaveLength(0);
      expect(r.rows.every((x) => x.fields.every((f) => f.origin === undefined))).toBe(true);
    });

    let firstRun: Awaited<ReturnType<typeof structure>>;
    let firstCalls = 0;
    const logLines: string[] = [];

    it("AC 2, AC 10: opted in, every stored LLM field reproduces its value from the NFC input; logs hold no address line", async () => {
      await setOptIn(ws.id, true);
      const client = replay(RECORDED);
      const sink = new Writable({
        write(chunk, _enc, done) {
          logLines.push(String(chunk));
          done();
        },
      });
      const logger = createLogger({ level: "info", destination: sink });
      firstRun = await structure(ws.id, RECORDED, runtime(client), logger);
      firstCalls = client.calls();
      expect(firstCalls).toBeGreaterThanOrEqual(46);
      let llmFields = 0;
      for (const row of firstRun.rows) {
        const text = nfc(row.original_lines.join("\n"));
        for (const f of row.fields.filter((x) => x.origin === "llm")) {
          llmFields += 1;
          expect(f.provenance.kind).toBe("span");
          expect(text.slice(f.provenance.span?.start, f.provenance.span?.end)).toBe(f.value);
        }
        // M2-15 rule: an LLM field is auto-approvable only when an independent deterministic
        // validator agrees (zip match, a unique dataset town, a chromium subdivision) and none
        // disagrees. With the datasets empty here, every record with an LLM field stays in review.
        if (row.fields.some((x) => x.origin === "llm")) expect(row.status).toBe("needs_review");
      }
      expect(llmFields).toBeGreaterThan(100);
      const usage = await usageRows(ws.id);
      expect(usage.filter((u) => u.outcome === "ok")).toHaveLength(firstCalls);
      expect(usage.every((u) => u.batchId === firstRun.batchId && u.model === MODEL)).toBe(true);

      // AC 10: one line per LLM call, and not one fixture address line anywhere in the output.
      const out = logLines.join("");
      expect(logLines.filter((l) => l.includes('"llm"')).length).toBeGreaterThanOrEqual(firstCalls);
      expect(out).toContain('"correlationId":"llm-structuring-test"');
      // Content fields only: the timestamp, ids, durations and counts are skipped (BL-01 7334212311).
      for (const f of RECORDED) {
        for (const line of f.input.lines) {
          expect(logsContain(logLines, line), `${f.case}: ${line}`).toBe(false);
        }
        if (f.input.name) expect(logsContain(logLines, f.input.name)).toBe(false);
      }
      console.log(
        `llm-structuring: ${firstCalls} calls, ${llmFields} LLM fields, ${logLines.length} log lines`,
      );
    });

    it("AC 5: a second run on the same records makes no provider call and returns the same proposals; hits are counted", async () => {
      const client = replay(RECORDED);
      const second = await structure(ws.id, RECORDED, runtime(client));
      expect(client.calls()).toBe(0);
      for (const [c, row] of firstRun.byFixture) {
        expect(second.byFixture.get(c)?.fields, c).toEqual(row.fields);
        expect(second.byFixture.get(c)?.findings, c).toEqual(row.findings);
      }
      const hits = (await usageRows(ws.id)).filter(
        (u) => u.batchId === second.batchId && u.cacheHit && u.outcome === "cache_hit",
      );
      expect(hits).toHaveLength(firstCalls);
      expect(hits.every((h) => h.inputTokens === 0 && h.costUsd === 0)).toBe(true);
    });

    it("AC 3: repeated (recorded), absent and paraphrased (constructed) substrings leave the element empty, with the finding, in needs_review", async () => {
      const cases = [
        ["hw-repeated-token", "TwnNm"],
        ["absent-substring", "PstCd"],
        ["paraphrase", "StrtNm"],
      ] as const;
      // The recorded repeated-token response is replayed against a copy of its record without the
      // postcode and country line: the deterministic stages then leave TwnNm to the LLM, which
      // labelled "Lyon" (twice in the input) as TwnNm. (With its full lines the French parser
      // fills TwnNm itself and the LLM is not asked.)
      const repeated = byCase("hw-repeated-token");
      const fixtures = [
        { ...repeated, input: { lines: ["12 Rue de Lyon", "Lyon"] } },
        byCase("absent-substring"),
        byCase("paraphrase"),
      ];
      const client = replay(fixtures);
      const w = await seedWorkspace(t.db, "llm-ac3");
      await setOptIn(w.id, true);
      const r = await structure(w.id, fixtures, runtime(client));
      for (const [c, element] of cases) {
        const row = r.byFixture.get(c);
        if (!row) throw new Error(c);
        expect(row.status, c).toBe("needs_review");
        const llm = row.fields.filter((f) => f.origin === "llm").map((f) => f.element);
        expect(llm, c).not.toContain(element);
        expect(row.findings, c).toContainEqual({
          ruleId: LLM_SUBSTRING_NOT_UNIQUE,
          severity: "warn",
          target: { element, index: 0 },
          message: expect.any(String),
        });
      }
    });

    it("AC 4: a malformed response and a provider 5xx after 2 retries leave the deterministic partial in needs_review; nothing throws", async () => {
      // Fresh lines: the absent-substring record itself is already in the (global) cache.
      const src = byCase("absent-substring");
      const f = { ...src, input: { ...src.input, lines: ["Musterweg 9", "Berlin", "GERMANY"] } };
      const off = await seedWorkspace(t.db, "llm-ac4-off");
      const base = await structure(off.id, [f], null);
      const w = await seedWorkspace(t.db, "llm-ac4");
      await setOptIn(w.id, true);
      const malformed = replay([{ ...f, response: byCase("malformed-json").response }]);
      const down = failing(503);
      for (const client of [malformed, down]) {
        const r = await structure(w.id, [f], runtime(client));
        const row = r.rows[0];
        expect(row?.status).toBe("needs_review");
        expect(row?.fields).toEqual(base.rows[0]?.fields);
        expect(row?.findings.map((x) => x.ruleId)).toContain(LLM_UNAVAILABLE);
      }
      expect(malformed.calls()).toBe(1);
      expect(down.calls()).toBe(3);
      const outcomes = (await usageRows(w.id)).map((u) => u.outcome).sort();
      expect(outcomes).toEqual(["invalid_response", "provider_error"]);
    });

    it("AC 6: when the per-batch token cap or the daily spend cap is reached, further records skip the call and go to needs_review", async () => {
      const fixtures = RECORDED.filter((f) => f.case.startsWith("demo-")).slice(0, 20);
      const w = await seedWorkspace(t.db, "llm-ac6");
      await setOptIn(w.id, true);
      // Fresh lines (these records are cached from AC 2, and a cache hit is never capped).
      const capped = fixtures.map((f) => ({
        ...f,
        input: { ...f.input, lines: [...f.input.lines, "BATCH CAP COPY"] },
      }));
      const batchCap = replay(capped);
      const r = await structure(
        w.id,
        capped,
        runtime(batchCap, { batchTokenCap: 1, dailySpendCapUsd: 0.32 }),
      );
      expect(batchCap.calls()).toBeGreaterThan(0);
      expect(batchCap.calls()).toBeLessThanOrEqual(STAGE_CONCURRENCY);
      const skipped = r.rows.filter((x) => x.findings.some((f) => f.ruleId === LLM_UNAVAILABLE));
      expect(skipped.length).toBeGreaterThanOrEqual(capped.length - STAGE_CONCURRENCY - 1);
      expect(skipped.every((x) => x.status === "needs_review")).toBe(true);

      // The daily cap counts every workspace: another workspace's spend today is enough.
      const daily = replay(fixtures);
      const other = await seedWorkspace(t.db, "llm-ac6-spender");
      await forWorkspace({ workspaceId: other.id }, t.db).llmUsage.insert({
        batchId: null,
        day: new Date().toISOString().slice(0, 10),
        model: MODEL,
        promptVersion: "labeller-v1",
        cacheHit: false,
        outcome: "ok",
        inputTokens: 1,
        outputTokens: 1,
        costUsd: 0.01,
        latencyMs: 1,
      });
      const w2 = await seedWorkspace(t.db, "llm-ac6-daily");
      await setOptIn(w2.id, true);
      const fresh = fixtures.map((f) => ({
        ...f,
        input: { ...f.input, lines: [...f.input.lines, "DAILY CAP COPY"] },
      }));
      const d = await structure(
        w2.id,
        fresh,
        runtime(daily, { batchTokenCap: 1e9, dailySpendCapUsd: 0.005 }),
      );
      expect(daily.calls()).toBe(0);
      for (const row of d.rows.filter((x) =>
        x.findings.some((f) => f.ruleId === LLM_UNAVAILABLE),
      )) {
        expect(row.status).toBe("needs_review");
      }
      expect(d.rows.some((x) => x.findings.some((f) => f.ruleId === LLM_UNAVAILABLE))).toBe(true);
    });

    it("opted in with no labeller configured: records that need help get llm.unavailable and are reviewed", async () => {
      const w = await seedWorkspace(t.db, "llm-unconfigured");
      await setOptIn(w.id, true);
      const r = await structure(w.id, [byCase("absent-substring")], null);
      expect(r.rows[0]?.findings.map((x) => x.ruleId)).toContain(LLM_UNAVAILABLE);
      expect(r.rows[0]?.status).toBe("needs_review");
    });

    it("AC 9: PATCH settings answers 403 to a reviewer and 200 to an owner, writes an audit event and honours Idempotency-Key", async () => {
      const w = await seedWorkspace(t.db, "llm-settings");
      const path = `/api/v1/workspaces/${w.id}/settings`;
      const reviewer = await sessionFor(t.db, w.reviewer.id);
      const owner = await sessionFor(t.db, w.owner.id);
      const denied = await call(app, path, {
        method: "PATCH",
        session: reviewer,
        body: { llmOptIn: true },
      });
      expect(denied.status).toBe(403);
      const noCsrf = await call(app, path, {
        method: "PATCH",
        session: owner,
        csrf: null,
        body: { llmOptIn: true },
      });
      expect(noCsrf.status).toBe(403);
      const ok = await call(app, path, {
        method: "PATCH",
        session: owner,
        body: { llmOptIn: true },
        headers: { "Idempotency-Key": "llm-opt-in-1" },
      });
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ llmOptIn: true, inferenceGeography: "global" });
      const again = await call(app, path, {
        method: "PATCH",
        session: owner,
        body: { llmOptIn: true },
        headers: { "Idempotency-Key": "llm-opt-in-1" },
      });
      expect(again.status).toBe(200);
      expect(again.headers.get("Idempotent-Replayed")).toBe("true");
      const repos = forWorkspace({ workspaceId: w.id }, t.db);
      expect((await repos.workspace.get())?.settings.llmOptIn).toBe(true);
      const audit = (await repos.auditEvents.list()).filter(
        (a) => a.action === "workspace.llm_opt_in_changed",
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        actorId: w.owner.id,
        actorKind: "session",
        subject: `workspace:${w.id}`,
      });
      const bad = await call(app, path, {
        method: "PATCH",
        session: owner,
        body: { llmOptIn: "yes" },
      });
      expect(bad.status).toBe(400);
    });

    it("the restricted app role: llm_cache read, insert, delete; llm_usage read and insert only", async () => {
      const role = await t.pool.query("select 1 from pg_roles where rolname = 'fourx35_app'");
      if (role.rowCount === 0) return; // the migrating role may not create roles (0006)
      const want = {
        llm_cache: { s: true, i: true, u: false, d: true, t: false },
        llm_usage: { s: true, i: true, u: false, d: false, t: false },
      };
      for (const [table, expected] of Object.entries(want)) {
        const { rows } = await t.pool.query<Record<string, boolean>>(
          `select has_table_privilege('fourx35_app', $1, 'SELECT') as s,
                has_table_privilege('fourx35_app', $1, 'INSERT') as i,
                has_table_privilege('fourx35_app', $1, 'UPDATE') as u,
                has_table_privilege('fourx35_app', $1, 'DELETE') as d,
                has_table_privilege('fourx35_app', $1, 'TRUNCATE') as t`,
          [table],
        );
        expect(rows[0], table).toEqual(expected);
      }
    });
  },
);
