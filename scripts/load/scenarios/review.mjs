// S3: review actions at 5 concurrent sessions (`.kiro/specs/performance/`). The latency of each
// admitted decision request (approve, edit, unknown) and of each bulk approve of 50 records.
// Records come from the S1 batches, partitioned per session so no two sessions touch one record.
import { allRecords, stats } from "../lib.mjs";

const BULK = 50;

/** Plans `total` actions: `bulks` bulk approves of 50, the rest single decisions (3 approve : 1 edit : 1 unknown). */
export async function runReview(ctx, batchIds, { total, bulks }) {
  const s0 = ctx.sessions[0];
  const groups = [];
  const rest = [];
  for (const b of batchIds) {
    const auto = [];
    for (const r of await allRecords(s0, ctx.ws, b, "S3")) {
      const rec = { ...r, batchId: b };
      if (r.status === "auto_approvable") auto.push(rec);
      else if (r.status === "needs_review") rest.push(rec);
    }
    // Bulk approves stay inside one batch: whole groups of 50; the remainder joins the singles.
    while (auto.length >= BULK) groups.push(auto.splice(0, BULK));
    rest.push(...auto);
  }
  const singles = total - bulks;
  if (groups.length < bulks)
    throw new Error(`S3: ${groups.length} groups of 50 auto-approvable records, ${bulks} needed`);
  if (rest.length < singles) throw new Error(`S3: ${rest.length} open records, ${singles} needed`);
  const pool = rest;
  const plan = [];
  for (let k = 0; k < bulks; k++) plan.push({ kind: "bulk", items: groups[k] });
  for (let k = 0; k < singles; k++) {
    const kind = ["approve", "approve", "approve", "edit", "unknown"][k % 5];
    plan.push({ kind, record: pool[k] });
  }
  const sessions = ctx.sessions.slice(0, 5);
  const per = sessions.map(() => []);
  for (const [i, p] of plan.entries()) per[i % sessions.length].push(p);
  const lat = { approve: [], edit: [], unknown: [], bulk: [] };
  const failures = [];
  const t0 = Date.now();
  await Promise.all(
    sessions.map(async (s, si) => {
      for (const p of per[si]) {
        const r = await act(ctx, s, p);
        if (r.status >= 200 && r.status < 300) lat[p.kind].push(r.ms);
        else failures.push({ kind: p.kind, status: r.status, detail: r.detail });
      }
    }),
  );
  const all = [...lat.approve, ...lat.edit, ...lat.unknown, ...lat.bulk];
  return {
    ...stats(all),
    unit: "ms",
    attempted: plan.length,
    failed: failures.length,
    failures: failures.slice(0, 10),
    sessions: sessions.length,
    wallSeconds: Math.round((Date.now() - t0) / 100) / 10,
    byAction: Object.fromEntries(Object.entries(lat).map(([k, v]) => [k, stats(v)])),
  };
}

async function act(ctx, s, p) {
  const ws = ctx.ws;
  if (p.kind === "bulk") {
    const r = await s.call(
      "POST",
      `/api/v1/workspaces/${ws}/batches/${p.items[0].batchId}/bulk-approve`,
      {
        json: { items: p.items.map((x) => ({ id: x.id, proposalVersion: x.version })) },
        scenario: "S3",
      },
    );
    return { ...r, detail: r.status >= 300 ? JSON.stringify(r.body).slice(0, 200) : undefined };
  }
  const rec = p.record;
  const json = { action: p.kind, proposalVersion: rec.version };
  if (p.kind === "edit") {
    // An edit sends the record's full field list; the reviewer's edit is timed, not the read.
    const d = await s.call("GET", `/api/v1/workspaces/${ws}/records/${rec.id}`, {
      scenario: "S3-read",
    });
    const fields = (d.body?.proposal?.fields ?? [])
      .filter((f) => f.value)
      .map((f) => ({ element: f.element, index: f.index, value: f.value }));
    if (fields.length === 0) json.action = "unknown";
    else json.fields = fields.slice(0, 20);
  }
  const r = await s.call("POST", `/api/v1/workspaces/${ws}/records/${rec.id}/decisions`, {
    json,
    scenario: "S3",
  });
  return { ...r, detail: r.status >= 300 ? JSON.stringify(r.body).slice(0, 200) : undefined };
}
