// S4: pre-flights of distinct 500-transaction pain.001.001.09 files (`.kiro/specs/performance/`).
// Each file is uploaded and parsed first (not timed); the pre-flight is timed from
// `POST …/preflight` to the job reading `done` (poll every 500 ms; resolution ±0.5 s).
import { performance } from "node:perf_hooks";
import { sleep, stats, uploadPayment, waitForStates } from "../lib.mjs";

export const BANK = { packId: "nordea", packVersion: "1.1.0" };
const PARSED = ["parsed", "structuring", "ready_for_review", "reviewed"];

export async function runPreflight(ctx, files, { timeoutMs }) {
  const s = ctx.sessions[0];
  const runs = [];
  for (const f of files) {
    const id = await uploadPayment(s, ctx.ws, f.name, f.bytes, "S4-setup");
    const ready = await waitForStates(
      s,
      ctx.ws,
      [{ id, t0: performance.now(), startedAt: Date.now() }],
      PARSED,
      {
        everyMs: 1000,
        timeoutMs: 300_000,
        scenario: "S4-setup",
      },
    );
    const st = ready.get(id);
    if (!PARSED.includes(st.status)) {
      runs.push({ batch: id, ms: null, status: `upload ${st.status}` });
      continue;
    }
    const t0 = performance.now();
    const start = await s.call("POST", `/api/v1/workspaces/${ctx.ws}/batches/${id}/preflight`, {
      json: BANK,
      scenario: "S4",
    });
    if (start.status < 200 || start.status > 299) {
      runs.push({
        batch: id,
        ms: null,
        status: `HTTP ${start.status}`,
        detail: JSON.stringify(start.body).slice(0, 200),
      });
      continue;
    }
    let job = start.body.job;
    while (job.status === "queued" && performance.now() - t0 < timeoutMs) {
      await sleep(500);
      const o = await s.call("GET", `/api/v1/workspaces/${ctx.ws}/batches/${id}/preflight-runs`, {
        scenario: "S4-poll",
      });
      if (o.status === 200 && o.body.job) job = o.body.job;
    }
    const ms = performance.now() - t0;
    runs.push({
      batch: id,
      transactions: job.transactions,
      status: job.status,
      ms: job.status === "done" ? Math.round(ms) : null,
    });
  }
  const ok = runs.filter((r) => r.status === "done");
  return {
    ...stats(ok.map((r) => r.ms)),
    unit: "ms",
    attempted: runs.length,
    failed: runs.length - ok.length,
    pack: `${BANK.packId}@${BANK.packVersion}`,
    pollResolutionMs: 500,
    runs,
  };
}
