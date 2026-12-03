// The demo storyboard (PROJECT.md §2, scenes 0:35 → 2:10) end to end on production (M2-26;
// `.kiro/specs/storyboard-e2e/`). One serial walk against the deployed service with the synthetic
// demo set `data/demo/` (M2-24): the real API, database, jobs and rule packs, no stubbed request.
//   1. upload contractors.csv on the Batches screen, accept the detected mapping, pick
//      cbpr-plus-generic and Structured;
//   2. read the health report (before/after totals, review buckets, per-country table);
//   3. review: open the seeded Japanese, Indian and German records (per-field provenance, a field left
//      empty rather than guessed), bulk-approve every auto-approvable record, clear the rest by
//      keyboard (timed: "time to clear 500 rows");
//   4. upload payroll.pain.001.001.09.xml, link it to this run's list, resolve the open parties by
//      keyboard, pre-flight it against one bank pack (red → green);
//   5. export the corrected pain.001, the corrected list and their audit reports; check sha256 against
//      the audit reports, XSD validity (xmllint-wasm) and that the corrected list re-imports with its
//      original columns unchanged.
// Every measurement is appended to docs/evidence/storyboard-run-<date>.json (one entry per run).
// Repeatable: each run appends a `run` column (run ID) to the list and suffixes the pain.001 MsgId,
// so the uploads are new batches and upload deduplication never short-circuits a run.
// Writes go only to the e2e user's dedicated `e2e` workspace. The span labeller stays off (no LLM).
// CI runs this after deploy only when the e2e credentials are CI secrets; otherwise /gate runs it.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { validateXML } from "xmllint-wasm";
import { ACCENTS, FILLER } from "../apps/web/scripts/pseudo-locale.mjs";

const REPO = join(import.meta.dirname, "..");
const DEMO = join(REPO, "data", "demo");
const OUT = join(REPO, ".review", "M2-26");
mkdirSync(OUT, { recursive: true });
const RUN = `sb${Date.now().toString(36)}`;
const DAY = new Date().toISOString().slice(0, 10);
const EVIDENCE = join(REPO, "docs", "evidence", `storyboard-run-${DAY}.json`);
const MASTER_PACK = /cbpr-plus-generic@1\.1\.0/;
const BANK_PACK = "nordea";
const OPEN = ["auto_approvable", "needs_review"];
const SETTLED = ["approved", "edited", "unknown", "already_valid"];
const PROVENANCE = ["span", "transform", "dataset", "inferred", "human", "external", "empty"];
const PROMISE = /will (accept|reject)/i;
/** The seeded records the scene opens: Japanese in kanji (r0061), Indian (r0002), German (r0003). */
const SEEDED = { JP: "r0061", IN: "r0002", DE: "r0003" } as const;

// M3-10 AC 3: PLAYWRIGHT_LNG=en-XA walks the storyboard in the pseudo-locale (accented, ≥ 35 %
// longer copy). Each navigation carries `?lng=`, each UI-copy matcher also accepts the accented
// form, and every address value shown is checked against its source string (never cut off).
const LNG = process.env.PLAYWRIGHT_LNG ?? "";
const withLng = (path: string): string => {
  if (!LNG) return path;
  const [p, hash] = path.split("#");
  const url = `${p}${p?.includes("?") ? "&" : "?"}lng=${encodeURIComponent(LNG)}`;
  return hash === undefined ? url : `${url}#${hash}`;
};
const letterClass = (c: string): string => {
  const accented = ACCENTS[c];
  return accented ? `[${c}${accented}]` : c;
};
/** Escapes a literal string for a RegExp, letters widened to their pseudo-locale form. */
const widen = (text: string): string =>
  [...text]
    .map((c) => (/[A-Za-z]/.test(c) ? letterClass(c) : c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")))
    .join("");
/** The pseudo-locale's frame: `[` before, ` ···]` after. */
const OPEN_FRAME = "\\[?";
const CLOSE_FRAME = `(?: ${FILLER}+\\])?`;
/** Widens a RegExp source: letters outside escapes and classes, `^` / `$` past the frame. */
function widenSource(src: string): string {
  let out = "";
  let inClass = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i] as string;
    if (c === "\\") {
      out += c + (src[i + 1] ?? "");
      i++;
    } else if (inClass) {
      out += c;
      if (c === "]") inClass = false;
    } else if (c === "[") {
      out += c;
      inClass = true;
    } else if (c === "^" && i === 0) out += `^${OPEN_FRAME}`;
    else if (c === "$" && i === src.length - 1) out += `${CLOSE_FRAME}$`;
    else out += /[A-Za-z]/.test(c) ? letterClass(c) : c;
  }
  return out;
}
/** UI copy as written in en.json, matching the en-XA form too when PLAYWRIGHT_LNG=en-XA. */
function ui(copy: string, exact?: boolean): string | RegExp;
function ui(copy: RegExp): RegExp;
function ui(copy: string | RegExp, exact = false): string | RegExp {
  if (LNG !== "en-XA") return copy;
  if (copy instanceof RegExp) return new RegExp(widenSource(copy.source), copy.flags);
  return new RegExp(exact ? `^${OPEN_FRAME}${widen(copy)}${CLOSE_FRAME}$` : widen(copy));
}

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const stripBom = (s: string) => s.replace(/^﻿/, "");
const fmt = (n: number) => n.toLocaleString("en-US");

interface Health {
  complete: boolean;
  batch: { status: string };
  totals: {
    records: number;
    before: Record<string, number>;
    after: Record<string, number>;
    review: Record<string, number>;
  };
  byCountry: { country: string | null; records: number }[];
}
interface Item {
  id: string;
  status: string;
  name: string | null;
}

/** The input list with a `run` column, so each run is a new upload. */
function demoList(): { text: string; originalLines: string[] } {
  const raw = readFileSync(join(DEMO, "contractors.csv"), "utf8");
  const lines = raw.split("\r\n").filter((l) => l !== "");
  const out = lines.map((l, i) => `${l};${i === 0 ? "run" : RUN}`);
  return { text: `${out.join("\r\n")}\r\n`, originalLines: lines.map(stripBom) };
}

/** The demo payment file with this run's MsgId (no other byte changes). */
function demoPayment(): Buffer {
  const xml = readFileSync(join(DEMO, "payroll.pain.001.001.09.xml"), "utf8");
  const tagged = xml.replace(
    /<MsgId>([^<]*)<\/MsgId>/,
    (_m, id: string) => `<MsgId>${id}-${RUN}</MsgId>`,
  );
  expect(tagged).not.toBe(xml);
  return Buffer.from(tagged);
}

/** The CSV `name` cell of a gold row id. */
function nameOf(id: string): string {
  const row = readFileSync(join(DEMO, "contractors.csv"), "utf8")
    .split("\r\n")
    .find((l) => l.startsWith(`${id};`));
  return row?.split(";")[1] ?? "";
}

async function csrf(page: Page): Promise<string> {
  return ((await (await page.request.get("/api/v1/me")).json()) as { csrfToken: string }).csrfToken;
}

/** GET with the per-user API limit waited out (Retry-After), as the screens do. */
async function getJson<T>(page: Page, path: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await page.request.get(path);
    if (res.status() === 429 && attempt < 8) {
      const wait = Math.min(60, Math.max(1, Number(res.headers()["retry-after"] ?? 2)));
      await page.waitForTimeout(wait * 1000);
      continue;
    }
    expect(res.status(), `${path}: ${await res.text()}`).toBe(200);
    return (await res.json()) as T;
  }
}

/**
 * Navigate, waiting out a 429 'Too Many Requests' page (Retry-After) a few times, then fail at once
 * instead of waiting for the test timeout on a page that never shows the expected control.
 */
async function gotoPatient(page: Page, url: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const res = await page.goto(url);
    if (res?.status() !== 429) return;
    expect(attempt, `${url}: still 429 Too Many Requests after ${attempt} waits`).toBeLessThan(5);
    const wait = Math.min(60, Math.max(1, Number(res.headers()["retry-after"] ?? 2)));
    await page.waitForTimeout(wait * 1000);
  }
}

async function allItems(page: Page, base: string, batch: string): Promise<Item[]> {
  const out: Item[] = [];
  let cursor = "";
  do {
    const p = await getJson<{ items: Item[]; nextCursor: string | null }>(
      page,
      `${base}/batches/${batch}/records?limit=200${cursor ? `&cursor=${cursor}` : ""}`,
    );
    out.push(...p.items);
    cursor = p.nextCursor ?? "";
  } while (cursor);
  return out;
}

async function tabTo(page: Page, target: Locator, max = 80): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (
      await target.evaluate(
        (el) => el === document.activeElement || el.contains(document.activeElement),
      )
    )
      return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab never reached the target");
}

async function focusedRow(page: Page): Promise<{ id: string; status: string } | null> {
  return page.evaluate(() => {
    const el = document.activeElement?.closest('[role="row"][data-testid^="review-row-"]');
    if (!el) return null;
    return {
      id: (el.getAttribute("data-testid") ?? "").replace("review-row-", ""),
      status: el.getAttribute("data-status") ?? "",
    };
  });
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });

test("storyboard 0:35 → 2:10 on production", async ({ page }) => {
  const steps: Record<string, number> = {};
  let mark = Date.now();
  const step = (name: string) => {
    steps[name] = Number(((Date.now() - mark) / 1000).toFixed(1));
    mark = Date.now();
  };
  const runStarted = new Date().toISOString();

  // Deployed commit (the evidence names it; AC 1).
  const healthz = (await (await page.request.get("/healthz")).json()) as {
    status: string;
    commit: string;
    version: string;
  };
  expect(healthz.status).toBe("ok");
  expect((await page.request.get("/readyz")).status()).toBe(200);

  // Sign in as the dedicated e2e user (credentials from the environment, never printed).
  const email = process.env.E2E_USER_EMAIL ?? "";
  const password = process.env.E2E_USER_PASSWORD ?? "";
  expect(email, "E2E_USER_EMAIL is set").not.toBe("");
  await gotoPatient(page, withLng("/sign-in"));
  await page.getByLabel(ui("Email")).fill(email);
  await page.getByLabel(ui("Password", true)).fill(password);
  await page.getByRole("button", { name: ui("Sign in") }).click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}/);
  const me = await getJson<{
    memberships: { workspaceId: string; workspaceName: string; role: string }[];
  }>(page, "/api/v1/me");
  const ws = me.memberships.find((m) => m.workspaceName === "e2e")?.workspaceId;
  expect(ws, "the e2e user is a member of the dedicated `e2e` workspace").toBeTruthy();
  const base = `/api/v1/workspaces/${ws}`;
  step("signIn");

  // ── Scene 1: upload the list, accept the detected mapping, CBPR+ pack, Structured ──────────
  const list = demoList();
  const masterName = `contractors-${RUN}.csv`;
  await gotoPatient(page, withLng(`/w/${ws}`));
  await expect(page.getByRole("heading", { level: 1, name: ui("Batches") })).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: ui("Choose a file") }).click();
  await (await chooser).setFiles({
    name: masterName,
    mimeType: "text/csv",
    buffer: Buffer.from(list.text),
  });
  await page.getByRole("button", { name: ui("Upload and check") }).click();
  await expect(page).toHaveURL(/\/batches\/[0-9a-f-]{36}\/mapping$/, { timeout: 60_000 });
  const master = page.url().split("/").at(-2) ?? "";
  await expect(page.getByRole("heading", { level: 1, name: ui("Map columns") })).toBeVisible();
  // The detected mapping is accepted as it is: name in column 2, the four address lines after it.
  await expect(page.getByTestId("mapping-role-1")).toContainText(ui("Name"));
  await expect(page.getByTestId("mapping-role-3")).toContainText(ui("Address line 1"));
  const pack = page.getByTestId("mapping-pack").getByRole("combobox");
  await pack.click();
  await page.getByRole("option", { name: MASTER_PACK }).click();
  await expect(pack).toContainText(MASTER_PACK);
  await page.getByRole("radio", { name: ui(/Structured/) }).check();
  const confirm = page.getByTestId("mapping-confirm");
  await expect(confirm).toContainText(ui("500 records"));
  await shot(page, "1-mapping");
  await confirm.click();
  await expect(page).toHaveURL(new RegExp(`/batches/${master}$`), { timeout: 60_000 });
  const status = await getJson<{
    batch: { mapping: string; pack: { id: string; version: string }; form: string };
  }>(page, `${base}/batches/${master}/status`);
  expect(status.batch.mapping).toBe("confirmed");
  expect(status.batch.form).toBe("structured");
  const masterPackRef = `${status.batch.pack.id}@${status.batch.pack.version}`;
  step("upload");

  // ── Scene 2: the health report ──────────────────────────────────────────────────────────────
  let health: Health | undefined;
  await expect
    .poll(
      async () => {
        health = await getJson<Health>(page, `${base}/batches/${master}/health`);
        return health.complete;
      },
      { timeout: 900_000, intervals: [2000] },
    )
    .toBe(true);
  const h0 = health as Health;
  step("structure");
  await gotoPatient(page, withLng(`/w/${ws}/batches/${master}/health`));
  await expect(page.getByTestId("health-total")).toHaveText(
    ui(`${fmt(h0.totals.records)} records`, true),
    {
      timeout: 30_000,
    },
  );
  expect(h0.totals.records).toBe(500);
  for (const side of ["before", "after"] as const)
    for (const k of ["pass", "fail"] as const)
      await expect(page.getByTestId(`health-${side}-${k}`)).toHaveText(
        fmt(h0.totals[side][k] ?? 0),
      );
  await expect(page.getByTestId("health-before-sentence")).toContainText(masterPackRef);
  await expect(page.locator('tbody tr[data-testid^="health-country-"]')).toHaveCount(
    h0.byCountry.length,
  );
  expect(await page.locator("body").innerText()).not.toMatch(ui(PROMISE));
  await shot(page, "2-health");
  step("health");

  // ── Scene 3: review ────────────────────────────────────────────────────────────────────────
  const items = await allItems(page, base, master);
  expect(items).toHaveLength(500);
  const seeded: Record<string, { fields: number; provenance: Record<string, number> }> = {};
  let emptyNotGuessed = 0;
  let valuesChecked = 0;
  for (const [country, gold] of Object.entries(SEEDED)) {
    const name = nameOf(gold);
    const rec = items.find((i) => i.name === name);
    expect(rec, `${country} record ${gold} (${name})`).toBeDefined();
    await gotoPatient(page, withLng(`/w/${ws}/batches/${master}/records/${rec?.id}`));
    await expect(page.getByTestId("record-detail")).toBeVisible({ timeout: 30_000 });
    const rows = page.locator('[data-testid^="field-row-"]');
    await expect(rows.first()).toBeVisible();
    // M3-10 AC 3: every address value shown equals its source string, byte for byte (never cut).
    const detail = await getJson<{
      record: { originalLines: string[] };
      proposal: { fields: { element: string; index: number; value: string }[] } | null;
    }>(page, `${base}/records/${rec?.id}`);
    for (const [i, line] of detail.record.originalLines.entries()) {
      const shown = page.getByTestId(`ruler-line-${i + 1}`).locator("[dir=auto]");
      expect(await shown.textContent(), `${country} line ${i + 1}`).toBe(line.normalize("NFC"));
      await expect(shown).not.toHaveCSS("text-overflow", "ellipsis");
      valuesChecked++;
    }
    for (const f of detail.proposal?.fields ?? []) {
      const shown = page
        .getByTestId(`field-row-${f.element}-${f.index}`)
        .getByTestId("field-value");
      if ((await shown.count()) === 0) continue; // a field shown as an edit or a conflict
      expect(await shown.textContent(), `${country} ${f.element}`).toBe(f.value);
      await expect(shown).not.toHaveCSS("text-overflow", "ellipsis");
      valuesChecked++;
    }
    const kinds = await rows.evaluateAll((els) =>
      els.map((e) => e.getAttribute("data-provenance")),
    );
    const provenance: Record<string, number> = {};
    for (const k of kinds) {
      expect(PROVENANCE, `provenance ${k}`).toContain(k);
      provenance[k ?? ""] = (provenance[k ?? ""] ?? 0) + 1;
    }
    const empty = page.locator('[data-testid^="field-row-"][data-provenance="empty"]');
    for (const row of await empty.all()) {
      await expect(row.getByTestId("field-empty")).toHaveText(ui("Left empty", true));
      // The reason says why nothing was placed ("Not found in the input; not guessed." or "Nothing
      // in the input could be placed in this field.").
      await expect(row.getByTestId("field-reason")).toHaveText(
        ui(/not guessed|Nothing in the input could be placed/),
      );
      emptyNotGuessed++;
    }
    seeded[country] = { fields: kinds.length, provenance };
    await shot(page, `3-record-${country}`);
  }
  expect(emptyNotGuessed, "one field left empty, not guessed").toBeGreaterThan(0);
  expect(valuesChecked, "address values compared with their source").toBeGreaterThan(0);
  step("records");

  // Bulk approve every auto-approvable record, then clear the rest by keyboard: the timer runs
  // from the queue's first key to the last decision ("time to clear 500 rows").
  let limited429 = 0;
  page.on("response", (r) => {
    if (r.status() === 429) limited429++;
  });
  await gotoPatient(page, withLng(`/w/${ws}/batches/${master}/review?sort=risk`));
  await expect(page.getByTestId("review-grid")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-testid^="review-row-"][role="row"]').first()).toBeVisible();
  const clearStarted = Date.now();
  let bulkApproved = 0;
  if ((h0.totals.review.auto_approvable ?? 0) > 0) {
    await page.keyboard.press("Shift+A");
    await expect(page.getByTestId("review-selected-count")).toBeVisible();
    await page.keyboard.press("Shift+Enter");
    await expect(page.getByTestId("review-bulk-dialog")).toBeVisible();
    const bulk = page.getByTestId("review-bulk-confirm");
    await tabTo(page, bulk, 12);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: ui("Bulk approve results") })).toBeVisible({
      timeout: 120_000,
    });
    await shot(page, "3-bulk-result");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    bulkApproved = (await allItems(page, base, master)).filter(
      (i) => i.status === "approved",
    ).length;
    expect(bulkApproved).toBe(h0.totals.review.auto_approvable);
  }
  const bulkSeconds = (Date.now() - clearStarted) / 1000;
  await page.keyboard.press("j");
  await page.keyboard.press("k");
  let approvedByKey = 0;
  let unknownByKey = 0;
  let stuck = 0;
  for (let guard = 0; guard < 3000; guard++) {
    const row = await focusedRow(page);
    if (!row) {
      await page.keyboard.press("j");
      continue;
    }
    if (!OPEN.includes(row.status)) {
      if (await page.getByTestId("review-state-done").isVisible()) break;
      await page.keyboard.press("j");
      let next = await focusedRow(page);
      for (let w = 0; w < 20 && next?.id === row.id; w++) {
        await page.waitForTimeout(100);
        next = await focusedRow(page);
      }
      if (next?.id === row.id && ++stuck > 2) {
        stuck = 0;
        const h = await getJson<Health>(page, `${base}/batches/${master}/health`);
        if ((h.totals.review.auto_approvable ?? 0) + (h.totals.review.needs_review ?? 0) === 0)
          break;
        await page.keyboard.press("Home");
      }
      continue;
    }
    stuck = 0;
    // Every tenth record is marked unknown (the reviewer cannot tell), the rest approved.
    const key = (approvedByKey + unknownByKey) % 10 === 9 ? "u" : "a";
    await page.keyboard.press(key);
    const statusOf = () =>
      page.evaluate(
        (id) =>
          document.querySelector(`[data-testid="review-row-${id}"]`)?.getAttribute("data-status") ??
          "gone",
        row.id,
      );
    const confirmShown = () =>
      page.evaluate(
        (id) => !!document.querySelector(`[data-testid="review-confirm-${id}"]`),
        row.id,
      );
    await expect
      .poll(async () => (await confirmShown()) || (await statusOf()) !== row.status, {
        timeout: 300_000,
      })
      .toBe(true);
    if (await confirmShown()) {
      // A dataset / inferred / external value is never auto-approved: a second `a` confirms it.
      await page.keyboard.press("a");
      await expect.poll(statusOf, { timeout: 300_000 }).not.toBe(row.status);
    }
    if (key === "u") unknownByKey++;
    else approvedByKey++;
  }
  await expect
    .poll(
      async () =>
        (await allItems(page, base, master)).filter((i) => !SETTLED.includes(i.status)).length,
      { timeout: 120_000 },
    )
    .toBe(0);
  const clearSeconds = Number(((Date.now() - clearStarted) / 1000).toFixed(1));
  console.log(`storyboard ${RUN}: cleared 500 rows in ${clearSeconds} s (bulk ${bulkApproved})`);
  await expect(page.getByTestId("review-state-done")).toBeVisible({ timeout: 30_000 });
  await shot(page, "3-review-done");
  const h1 = await getJson<Health>(page, `${base}/batches/${master}/health`);
  const countStates = (list: Item[]) =>
    list.reduce<Record<string, number>>((acc, i) => {
      acc[i.status] = (acc[i.status] ?? 0) + 1;
      return acc;
    }, {});
  const statesBefore = countStates(items);
  const statesAfter = countStates(await allItems(page, base, master));
  expect(h1.batch.status).toBe("reviewed");
  step("review");

  // ── Scene 4: the payment file, linked and pre-flighted ─────────────────────────────────────
  // The clear spends the e2e user's per-minute API budget (M1-08). When it was hit (429s seen),
  // start Scene 4 in a fresh minute, so the link decisions are not refused (BL-01 7381102973); the
  // pause is outside every step timing.
  if (limited429 > 0) {
    await page.waitForTimeout(61_000);
    mark = Date.now();
  }
  const payName = `payroll-${RUN}.pain.001.001.09.xml`;
  await gotoPatient(page, withLng(`/w/${ws}`));
  const chooser2 = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: ui("Choose a file") }).click();
  await (await chooser2).setFiles({
    name: payName,
    mimeType: "application/xml",
    buffer: demoPayment(),
  });
  await page.getByRole("button", { name: ui("Upload and check") }).click();
  await expect(page).toHaveURL(/\/batches\/[0-9a-f-]{36}/, { timeout: 60_000 });
  const payment = /\/batches\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
  await expect
    .poll(
      async () =>
        (await getJson<{ batch: { status: string } }>(page, `${base}/batches/${payment}/status`))
          .batch.status,
      { timeout: 300_000, intervals: [2000] },
    )
    .toMatch(/parsed|structuring|ready_for_review|reviewed/);
  await gotoPatient(page, withLng(`/w/${ws}/batches/${payment}/links`));
  await expect(
    page.getByRole("heading", { level: 1, name: ui("Link to master list") }),
  ).toBeVisible();
  const select = page.getByRole("combobox", { name: ui("Master list") });
  await select.click();
  await page.getByRole("option", { name: new RegExp(masterName.replace(/\./g, "\\.")) }).click();
  await expect(select).toContainText(masterName);
  await page.getByRole("button", { name: ui("Link parties") }).click();
  const waiting = page.getByText(ui(/^Waiting for a decision: [1-9]/));
  await expect(
    waiting.or(page.getByRole("heading", { name: ui("No parties need a decision") })),
  ).toBeVisible({ timeout: 300_000 });
  const linkRun = await getJson<{
    counts: Record<string, number>;
    run: { status: string } | null;
  }>(page, `${base}/batches/${payment}/links`);
  expect(linkRun.run?.status).toBe("done");
  const linkCounts = { ...linkRun.counts };
  await shot(page, "4-links");
  // Resolve every open party by keyboard: 1 links an ambiguous party to its first candidate,
  // n keeps the original address of a party with no match.
  if (await waiting.isVisible()) {
    await tabTo(page, page.getByRole("grid"));
    const focused = page.locator("[role='gridcell']:focus");
    // The count's text without auto-waiting: the line can stop matching (count 0) between a
    // visibility check and a read, and a waiting read would then hang until the poll times out.
    const waitingText = async () => (await waiting.allTextContents())[0] ?? "done";
    for (let guard = 0; guard < 200 && (await waiting.isVisible()); guard++) {
      const before = await waitingText();
      const label = (await focused.getAttribute("aria-label")) ?? (await focused.innerText());
      await page.keyboard.press(ui(/No match/).test(label) ? "n" : "1");
      await expect.poll(waitingText, { timeout: 60_000 }).not.toBe(before);
    }
  }
  await expect(page.getByRole("heading", { name: ui("No parties need a decision") })).toBeVisible({
    timeout: 60_000,
  });
  step("link");

  // Pre-flight against one bank pack.
  const overview = await getJson<{
    packs: { id: string; version: string; ref: string; title: string }[];
  }>(page, `${base}/batches/${payment}/preflight-runs`);
  const bank = overview.packs.find((p) => p.id === BANK_PACK);
  expect(bank, `${BANK_PACK} is offered`).toBeDefined();
  await gotoPatient(page, withLng(`/w/${ws}/batches/${payment}/preflight`));
  await expect(page.getByRole("heading", { level: 1, name: ui("Pre-flight") })).toBeVisible();
  const packSelect = page.getByRole("combobox", { name: ui("Rule pack") });
  await packSelect.click();
  await page
    .getByRole("option", { name: bank?.title ?? "" })
    .first()
    .click();
  await page.getByRole("button", { name: ui("Run pre-flight") }).click();
  await expect(page.getByTestId("preflight-change")).toBeVisible({ timeout: 300_000 });
  const runs = await getJson<{
    runs: {
      id: string;
      pack: string;
      summary: {
        transactions: number;
        before: { red: number; amber: number; green: number };
        after: { red: number; amber: number; green: number };
        fixed: number;
        remaining: number;
        xsd: { checked: boolean; valid: boolean | null };
      };
    }[];
  }>(page, `${base}/batches/${payment}/preflight-runs`);
  const pf = runs.runs[0]?.summary;
  expect(pf).toBeDefined();
  const s = pf as NonNullable<typeof pf>;
  await expect(page.getByTestId("preflight-change")).toContainText(fmt(s.fixed));
  if (s.remaining > 0)
    await expect(page.getByTestId("preflight-remaining")).toContainText(fmt(s.remaining));
  await expect(page.getByText(ui(/^Checked against /)).first()).toContainText(bank?.ref ?? "");
  expect(s.before.red, "red before").toBeGreaterThan(0);
  expect(s.after.red, "fewer red after").toBeLessThan(s.before.red);
  expect(s.fixed, "red → green").toBeGreaterThan(0);
  expect(await page.locator("body").innerText()).not.toMatch(ui(PROMISE));
  await shot(page, "4-preflight");
  step("preflight");

  // ── Scene 5: export and verify ─────────────────────────────────────────────────────────────
  const download = async (kind: string): Promise<{ name: string; bytes: Buffer }> => {
    const [d] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId(`download-${kind}`).first().click(),
    ]);
    return { name: d.suggestedFilename(), bytes: readFileSync((await d.path()) as string) };
  };
  const exportOf = async (batch: string, kinds: string[]) => {
    await gotoPatient(page, withLng(`/w/${ws}/batches/${batch}/export`));
    await page.getByRole("button", { name: ui(/^Create (a new )?export$/) }).click();
    await expect(page.getByTestId(`download-${kinds[0]}`).first()).toBeVisible({
      timeout: 300_000,
    });
    const files: Record<string, { name: string; bytes: Buffer }> = {};
    for (const k of kinds) files[k] = await download(k);
    return files;
  };
  const payFiles = await exportOf(payment, ["payment-file", "audit-csv"]);
  await shot(page, "5-export-payment");
  const listFiles = await exportOf(master, ["corrected-list", "audit-csv"]);
  await shot(page, "5-export-list");
  const pain = payFiles["payment-file"] as { name: string; bytes: Buffer };
  const csv = listFiles["corrected-list"] as { name: string; bytes: Buffer };
  // AC 4: each artefact's sha256 is the one its audit report lists.
  const painSha = sha(pain.bytes);
  const csvSha = sha(csv.bytes);
  expect(payFiles["audit-csv"]?.bytes.toString("utf8")).toContain(painSha);
  expect(listFiles["audit-csv"]?.bytes.toString("utf8")).toContain(csvSha);
  // AC 4: the corrected pain.001 is valid against the pinned ISO 20022 XSD (scripts/fetch-xsd.sh).
  const xsdPath = join(REPO, "schemas", "xsd", "pain.001.001.09.xsd");
  expect(existsSync(xsdPath), "run scripts/fetch-xsd.sh first (make e2e-prod does)").toBe(true);
  const xsd = await validateXML({
    xml: [{ fileName: "corrected.xml", contents: pain.bytes.toString("utf8") }],
    schema: [{ fileName: "pain.001.001.09.xsd", contents: readFileSync(xsdPath, "utf8") }],
    modifyArguments: (args) => ["--nonet", ...args],
  });
  expect(xsd.errors.map((e) => e.rawMessage)).toEqual([]);
  expect(xsd.valid).toBe(true);
  // The corrected list keeps every original cell: each line is the uploaded line plus new columns.
  const corrected = stripBom(csv.bytes.toString("utf8"))
    .split("\r\n")
    .filter((l) => l !== "");
  expect(corrected).toHaveLength(501);
  const uploaded = stripBom(list.text)
    .split("\r\n")
    .filter((l) => l !== "");
  corrected.forEach((line, i) => {
    expect(line.startsWith(uploaded[i] ?? "\u0000"), `line ${i + 1} keeps its original cells`).toBe(
      true,
    );
  });
  // …and re-imports: the upload reads the same original headers first.
  const re = await page.request.post(`${base}/batches`, {
    multipart: {
      file: { name: `reimport-${RUN}.csv`, mimeType: "text/csv", buffer: csv.bytes },
      form: "structured",
      mapping: "review",
    },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 201]).toContain(re.status());
  const reId = ((await re.json()) as { batch: { id: string } }).batch.id;
  const reMap = await getJson<{ columns: { header: string }[] }>(
    page,
    `${base}/batches/${reId}/mapping`,
  );
  const originalHeaders = (uploaded[0] ?? "").split(";");
  expect(reMap.columns.slice(0, originalHeaders.length).map((c) => c.header)).toEqual(
    originalHeaders,
  );
  step("export");

  // ── Evidence (claims discipline: these are the numbers the video and README may use) ────────
  const entry = {
    run: RUN,
    startedAt: runStarted,
    finishedAt: new Date().toISOString(),
    deployed: { commit: healthz.commit, version: healthz.version },
    packs: { masterList: masterPackRef, preflight: bank?.ref, form: "structured" },
    input: {
      list: "data/demo/contractors.csv (+ run column)",
      payment: "data/demo/payroll.pain.001.001.09.xml (MsgId suffixed)",
    },
    health: {
      records: h0.totals.records,
      before: h0.totals.before,
      after: h0.totals.after,
      reviewBeforeClearing: h0.totals.review,
      reviewAfterClearing: h1.totals.review,
      byCountry: h0.byCountry,
    },
    recordStates: { beforeReview: statesBefore, afterReview: statesAfter },
    seededRecords: { ids: SEEDED, ...seeded, fieldsLeftEmptyNotGuessed: emptyNotGuessed },
    review: {
      bulkApproved,
      bulkSeconds: Number(bulkSeconds.toFixed(1)),
      approvedByKeyboard: approvedByKey,
      unknownByKeyboard: unknownByKey,
      clear500Seconds: clearSeconds,
      clear500TargetSeconds: 600,
      rateLimited429Waited: limited429,
    },
    links: linkCounts,
    preflight: {
      pack: bank?.ref,
      transactions: s.transactions,
      before: s.before,
      after: s.after,
      fixed: s.fixed,
      remaining: s.remaining,
      xsd: s.xsd,
    },
    export: {
      paymentFile: { name: pain.name, sha256: painSha, xsdValid: xsd.valid },
      correctedList: { name: csv.name, sha256: csvSha, lines: corrected.length },
      auditListsBothHashes: true,
      reimportOriginalHeadersUnchanged: true,
    },
    stepSeconds: steps,
  };
  if (LNG) {
    // A pseudo-locale walk on the local stack (M3-10) is not a production measurement.
    const local = join(REPO, ".review", "M3-10", `storyboard-${LNG}-${RUN}.json`);
    mkdirSync(join(REPO, ".review", "M3-10"), { recursive: true });
    writeFileSync(local, `${JSON.stringify({ lng: LNG, valuesChecked, ...entry }, null, 2)}\n`);
    console.log(`storyboard ${RUN} (${LNG}): ${valuesChecked} address values equal their source`);
    return;
  }
  const doc = existsSync(EVIDENCE)
    ? (JSON.parse(readFileSync(EVIDENCE, "utf8")) as { runs: unknown[] })
    : {
        ticket: "M2-26",
        spec: "e2e/storyboard.spec.ts",
        note: "Measured on production with the synthetic demo set (data/demo, seed 4035). Rule results are 'checked against <pack>@<version>', never a bank outcome. BL-01 7312356401: gold rows still reject under every pack (no Ctry in the text, charset).",
        runs: [] as unknown[],
      };
  doc.runs.push(entry);
  mkdirSync(join(REPO, "docs", "evidence"), { recursive: true });
  writeFileSync(EVIDENCE, `${JSON.stringify(doc, null, 2)}\n`);
  writeFileSync(join(OUT, `run-${RUN}.json`), `${JSON.stringify(entry, null, 2)}\n`);
  console.log(
    `storyboard ${RUN}: commit ${healthz.commit}; clear 500 in ${clearSeconds} s (bulk ${bulkApproved}); pre-flight ${bank?.ref} red ${s.before.red} → ${s.after.red}, fixed ${s.fixed}`,
  );
});
