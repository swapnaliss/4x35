// S5: 20 concurrent virtual users for 5 minutes mixing S1, S3 and S4 (`.kiro/specs/performance/`).
// Every virtual user is the one e2e account (sessions shared round-robin), so all of them share its
// per-user limits; each acts at a human pace (think time) so the 20 together stay inside 300/min.
// Every non-2xx answer (429 included) and every network error counts as an error.
import { allRecords, isError, sleep, stats, uploadList } from "../lib.mjs";
import { BANK } from "./preflight.mjs";

export async function runMixed(
  ctx,
  { users, seconds, thinkMs, reviewBatches, preflightBatches, uploads },
) {
  const t0 = Date.now();
  const end = t0 + seconds * 1000;
  const s0 = ctx.sessions[0];
  const open = [];
  for (const b of reviewBatches)
    for (const r of await allRecords(s0, ctx.ws, b, "S5-setup"))
      if (r.status === "needs_review" || r.status === "auto_approvable")
        open.push({ ...r, batchId: b });
  const parts = Array.from({ length: users }, () => []);
  for (const [i, r] of open.entries()) parts[i % users].push(r);
  const startedAt = Date.now();
  const rnd = mulberry(ctx.seedBase);
  const uploaded = [];

  const vu = async (k) => {
    const s = ctx.sessions[k % ctx.sessions.length];
    await sleep(rnd() * thinkMs);
    while (Date.now() < end) {
      const x = rnd();
      const b = reviewBatches[k % reviewBatches.length];
      if (x < 0.55 && parts[k].length) {
        const rec = parts[k].shift();
        await s.call("POST", `/api/v1/workspaces/${ctx.ws}/records/${rec.id}/decisions`, {
          json: { action: rnd() < 0.8 ? "approve" : "unknown", proposalVersion: rec.version },
          scenario: "S5",
        });
      } else if (x < 0.75) {
        await s.call("GET", `/api/v1/workspaces/${ctx.ws}/batches/${b}/records?limit=50`, {
          scenario: "S5",
        });
      } else if (x < 0.9) {
        await s.call("GET", `/api/v1/workspaces/${ctx.ws}/batches/${b}/health`, { scenario: "S5" });
      } else {
        const p = preflightBatches[k % preflightBatches.length];
        await s.call("GET", `/api/v1/workspaces/${ctx.ws}/batches/${p}/preflight-runs`, {
          scenario: "S5",
        });
      }
      await sleep(thinkMs * (0.5 + rnd()));
    }
  };
  // Launch-rate background work: one 500-row upload per minute and a pre-flight every 150 s.
  const uploader = async () => {
    for (const f of uploads) {
      if (Date.now() >= end) break;
      try {
        const up = await uploadList(s0, ctx.ws, f.name, f.bytes, "S5");
        uploaded.push(up.id);
      } catch (e) {
        ctx.counters.s5UploadErrors.push(String(e).slice(0, 200));
      }
      await sleep(Math.min(60_000, Math.max(0, end - Date.now())));
    }
  };
  const preflighter = async () => {
    for (let i = 0; Date.now() < end; i++) {
      await sleep(Math.min(i === 0 ? 30_000 : 150_000, Math.max(0, end - Date.now())));
      if (Date.now() >= end) break;
      const p = preflightBatches[i % preflightBatches.length];
      await s0.call("POST", `/api/v1/workspaces/${ctx.ws}/batches/${p}/preflight`, {
        json: BANK,
        scenario: "S5",
      });
    }
  };
  await Promise.all([...Array.from({ length: users }, (_, k) => vu(k)), uploader(), preflighter()]);

  const rows = ctx.rec.since(startedAt, "S5");
  const errors = rows.filter(isError);
  const byRoute = {};
  for (const r of rows) {
    byRoute[r.route] ??= [];
    byRoute[r.route].push(r);
  }
  return {
    ...stats(rows.map((r) => r.ms)),
    unit: "ms",
    users,
    seconds,
    thinkMs,
    requests: rows.length,
    requestsPerMinute: Math.round((rows.length / ((Date.now() - startedAt) / 60_000)) * 10) / 10,
    errors: errors.length,
    errorRate: rows.length ? errors.length / rows.length : 1,
    throttled429: rows.filter((r) => r.status === 429).length,
    errorStatuses: countBy(errors.map((e) => (e.error ? "network" : String(e.status)))),
    perEndpoint: Object.fromEntries(
      Object.entries(byRoute).map(([k, v]) => [
        k,
        { ...stats(v.map((r) => r.ms)), errors: v.filter(isError).length },
      ]),
    ),
    uploadedBatches: uploaded,
  };
}

function countBy(xs) {
  const o = {};
  for (const x of xs) o[x] = (o[x] ?? 0) + 1;
  return o;
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
