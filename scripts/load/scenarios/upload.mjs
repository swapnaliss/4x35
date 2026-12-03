// S1 and S2: uploads of distinct synthetic lists → time to `ready_for_review` (`.kiro/specs/performance/`).
// Timed from the upload request start to the first list poll (1 s) that shows the batch in
// `ready_for_review` (the health report is complete then); resolution ±1 s, stated in the report.
import { stats, uploadList, waitForStates } from "../lib.mjs";

/**
 * Uploads `files` with at most `inFlight` batches processing at once. Returns per-batch timings,
 * the summary and the batch states. A batch that fails or times out stays in the result as such.
 */
export async function runUploads(ctx, scenario, files, { inFlight, timeoutMs }) {
  const s = ctx.sessions[0];
  const batches = [];
  const queue = files.map((f, i) => ({ ...f, i }));
  const active = [];
  const results = new Map();
  while (queue.length || active.length) {
    while (active.length < inFlight && queue.length) {
      const f = queue.shift();
      let up;
      try {
        up = await uploadList(s, ctx.ws, f.name, f.bytes, scenario);
      } catch (e) {
        // A refused upload (quota, 422) is a failed attempt in the result, not a lost scenario.
        batches.push({
          id: null,
          name: f.name,
          sha256: f.sha256,
          rows: f.rows,
          status: "refused",
          ms: null,
          error: String(e instanceof Error ? e.message : e).slice(0, 300),
        });
        continue;
      }
      active.push({ ...up, name: f.name, sha256: f.sha256 });
      batches.push({ id: up.id, name: f.name, sha256: f.sha256, rows: f.rows });
    }
    const done = await waitForStates(s, ctx.ws, active, ["ready_for_review", "reviewed"], {
      everyMs: 1000,
      timeoutMs,
      scenario,
      untilFirst: true,
    });
    for (const [id, r] of done) {
      if (r.status === "pending") continue;
      results.set(id, r);
      active.splice(
        active.findIndex((a) => a.id === id),
        1,
      );
    }
  }
  const ok = batches
    .map((b) => results.get(b.id))
    .filter((r) => r?.status === "ready_for_review" || r?.status === "reviewed");
  for (const b of batches) if (b.id) Object.assign(b, results.get(b.id));
  return {
    ...stats(ok.map((r) => r.ms)),
    unit: "ms",
    attempted: batches.length,
    failed: batches.length - ok.length,
    inFlight,
    pollResolutionMs: 1000,
    batches: batches.map((b) => ({
      id: b.id,
      rows: b.rows,
      sha256: b.sha256,
      status: b.status,
      ms: b.ms === null ? null : Math.round(b.ms),
    })),
  };
}
