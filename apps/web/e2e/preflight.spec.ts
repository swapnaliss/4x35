// Pre-flight end to end on the local stack (M2-21 AC 6, 7; docs/design/screens/preflight.md):
//   - keyboard only: pick a rule pack, run pre-flight, read the per-transaction Before / After as
//     text and icon (never colour alone), move with j / k, open the details with Enter, close with
//     Esc, filter with 1–4, run again with r (a new immutable run)
//   - the screen's states (idle, queued, results, details, shortcuts, loading, error, the three
//     failed-run reasons, master list, MT101, signed file, no pack, failed schema check, the .12
//     note, start error, no transactions) at 375 / 768 / 1440 in light and dark, each with an axe
//     scan (no WCAG 2.2 A/AA violation) and no sideways scroll. Screenshots and axe JSON go to
//     .review/M2-21/ (gitignored).
// Every party, account and address is synthetic and generated per run (a fresh tag).
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, type Route, test } from "@playwright/test";
import { e2eWorkspace, resetLimits, signIn } from "./helpers";

test.skip(!!process.env.E2E_BASE_URL, "the pre-flight states run against the local stack only");
test.beforeEach(resetLimits);
test.describe.configure({ mode: "serial" });

const REPO = join(import.meta.dirname, "..", "..", "..");
const OUT = join(REPO, ".review", "M2-21");
mkdirSync(OUT, { recursive: true });
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const PROMISE = /will (accept|reject)/i;

/** Synthetic accounts: a valid German IBAN and two domestic numbers. */
const IBAN_A = "DE89370400440532013000";
const ACCT_B = "70012345678";
const ACCT_D = "99900011122";

function masterCsv(tag: string): Buffer {
  return Buffer.from(
    [
      "name,account,address1,address2,country",
      `Kestrel Lantern Works ${tag} GmbH,${IBAN_A},Laternengasse 12,99999 Beispielstadt,DE`,
      `Orchard Fictive ${tag} Ltd,${ACCT_B},1 Sample Road,Testville TE1 1AA,GB`,
      `ORCHARD  fictive ${tag} ltd,${ACCT_B},Unit 4 Sample Park,Testville TE1 2BB,GB`,
    ].join("\n"),
  );
}

function creditor(n: number, name: string, account: string, iban: boolean): string {
  const acct = iban ? `<IBAN>${account}</IBAN>` : `<Othr><Id>${account}</Id></Othr>`;
  return `      <CdtTrfTxInf>
        <PmtId><EndToEndId>PF-${n}</EndToEndId></PmtId>
        <Amt><InstdAmt Ccy="EUR">${n}250.50</InstdAmt></Amt>
        <Cdtr>
          <Nm>${name}</Nm>
          <PstlAdr>
            <AdrLine>Line ${n} Sample Street</AdrLine>
            <AdrLine>Testville</AdrLine>
          </PstlAdr>
        </Cdtr>
        <CdtrAcct><Id>${acct}</Id></CdtrAcct>
      </CdtTrfTxInf>`;
}

function paymentXml(tag: string): Buffer {
  const txs = [
    creditor(1, `Kestrel Lantern Works ${tag}`, IBAN_A, true),
    creditor(2, `Orchard Fictive ${tag}`, ACCT_B, false),
    creditor(3, `Heron Unknown ${tag} AB`, ACCT_D, false),
  ];
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>PF-${tag}</MsgId>
      <CreDtTm>2026-12-02T09:00:00</CreDtTm>
      <NbOfTxs>${txs.length}</NbOfTxs>
      <InitgPty><Nm>Synthetic Payer ${tag}</Nm></InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>PF-${tag}</PmtInfId>
      <PmtMtd>TRF</PmtMtd>
      <ReqdExctnDt><Dt>2026-12-15</Dt></ReqdExctnDt>
      <Dbtr>
        <Nm>Synthetic Payer ${tag}</Nm>
        <PstlAdr>
          <TwnNm>Beispielstadt</TwnNm>
          <Ctry>DE</Ctry>
        </PstlAdr>
      </Dbtr>
      <DbtrAcct><Id><IBAN>DE02120300000000202051</IBAN></Id></DbtrAcct>
      <DbtrAgt><FinInstnId><BICFI>SYNTDEF1XXX</BICFI></FinInstnId></DbtrAgt>
${txs.join("\n")}
    </PmtInf>
  </CstmrCdtTrfInitn>
</Document>
`);
}

async function csrf(page: Page): Promise<string> {
  return ((await (await page.request.get("/api/v1/me")).json()) as { csrfToken: string }).csrfToken;
}

async function batchStatus(page: Page, ws: string, id: string): Promise<string> {
  const r = await page.request.get(`/api/v1/workspaces/${ws}/batches/${id}/status`);
  return ((await r.json()) as { batch: { status: string } }).batch.status;
}

async function upload(page: Page, ws: string, name: string, mimeType: string, buffer: Buffer) {
  const res = await page.request.post(`/api/v1/workspaces/${ws}/batches`, {
    multipart: { file: { name, mimeType, buffer }, form: "hybrid" },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 201]).toContain(res.status());
  const id = ((await res.json()) as { batch: { id: string } }).batch.id;
  await expect
    .poll(() => batchStatus(page, ws, id), { timeout: 60_000 })
    .toMatch(/structuring|ready_for_review|reviewed|parsed/);
  return id;
}

interface Pair {
  readonly ws: string;
  readonly master: string;
  readonly payment: string;
}

async function pair(page: Page): Promise<Pair> {
  const ws = await e2eWorkspace(page);
  const tag = randomBytes(3).toString("hex");
  const master = await upload(page, ws, `pf-master-${tag}.csv`, "text/csv", masterCsv(tag));
  const payment = await upload(page, ws, `pf-pay-${tag}.xml`, "application/xml", paymentXml(tag));
  return { ws, master, payment };
}

/** Links the payment file to its list and approves the matched record (M2-17 decisions API). */
async function linkAndApprove(page: Page, p: Pair): Promise<void> {
  const base = `/api/v1/workspaces/${p.ws}`;
  const start = await page.request.post(`${base}/batches/${p.payment}/links`, {
    data: { masterBatchId: p.master },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 202]).toContain(start.status());
  type L = {
    run: { status: string } | null;
    items: { status: string; candidates: { recordId: string }[] }[];
  };
  const links = async () =>
    (await (await page.request.get(`${base}/batches/${p.payment}/links`)).json()) as L;
  await expect.poll(async () => (await links()).run?.status, { timeout: 60_000 }).toBe("done");
  await expect
    .poll(() => batchStatus(page, p.ws, p.master), { timeout: 60_000 })
    .toBe("ready_for_review");
  const matched = (await links()).items.find((i) => i.status === "matched");
  const recordId = matched?.candidates[0]?.recordId;
  expect(recordId, "a matched party").toBeDefined();
  const r = (await (await page.request.get(`${base}/records/${recordId}`)).json()) as {
    record: { version: number; status: string };
  };
  if (r.record.status === "approved" || r.record.status === "edited") return;
  const res = await page.request.post(`${base}/records/${recordId}/decisions`, {
    data: { action: "approve", proposalVersion: r.record.version },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect(res.status()).toBe(200);
}

interface Overview {
  packs: { id: string; version: string; ref: string; title: string }[];
  job: { status: string; runId: string | null } | null;
  runs: { id: string }[];
}

async function overviewOf(page: Page, p: Pair): Promise<Overview> {
  return (await (
    await page.request.get(`/api/v1/workspaces/${p.ws}/batches/${p.payment}/preflight-runs`)
  ).json()) as Overview;
}

/** The pack every test checks against: Nordea (its rules reject an address-lines-only address). */
async function packOf(page: Page, p: Pair) {
  const o = await overviewOf(page, p);
  const pack = o.packs.find((x) => x.id === "nordea") ?? o.packs[0];
  expect(pack, "a pack for pain.001.001.09").toBeDefined();
  return pack as Overview["packs"][number];
}

async function runViaApi(page: Page, p: Pair): Promise<void> {
  const pack = await packOf(page, p);
  const before = (await overviewOf(page, p)).runs.length;
  const res = await page.request.post(`/api/v1/workspaces/${p.ws}/batches/${p.payment}/preflight`, {
    data: { packId: pack.id, packVersion: pack.version },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 202]).toContain(res.status());
  await expect
    .poll(async () => (await overviewOf(page, p)).runs.length, { timeout: 60_000 })
    .toBe(before + 1);
}

async function check(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  writeFileSync(join(OUT, `${name}.axe.json`), JSON.stringify(results, null, 2));
  const violations = results.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
  expect(violations, violations.join("\n")).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
  expect(await page.locator("body").innerText()).not.toMatch(PROMISE);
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

const results = (page: Page) => page.getByTestId("preflight-change");
const rowsOf = (page: Page) => page.getByTestId("tx-row");

test("AC 6, 7 keyboard: pick a pack, run, read Before / After as text, move, open, filter, run again", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const p = await pair(page);
  await linkAndApprove(page, p);
  const pack = await packOf(page, p);
  // BL-01 7340218808: the payment file's batch page leads to linking and pre-flight.
  await page.goto(`/w/${p.ws}/batches/${p.payment}`);
  await expect(page.getByRole("link", { name: "Link to master list" })).toHaveAttribute(
    "href",
    `/w/${p.ws}/batches/${p.payment}/links`,
  );
  const toPreflight = page.getByRole("link", { name: "Pre-flight", exact: true });
  await tabTo(page, toPreflight);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/batches/${p.payment}/preflight$`));
  await expect(page.getByRole("heading", { level: 1, name: "Pre-flight" })).toBeFocused();
  await expect(page.getByText("No pre-flight yet")).toBeVisible();
  await expect(
    page.getByText(
      "Pick a rule pack to check this file against. Your uploaded file is not changed.",
    ),
  ).toBeVisible();

  // Without a pack, the run button explains itself and moves focus to the Select.
  const select = page.getByRole("combobox", { name: "Rule pack" });
  const runButton = page.getByRole("button", { name: "Run pre-flight" });
  await tabTo(page, runButton);
  await page.keyboard.press("Enter");
  await expect(select).toBeFocused();

  // Choose the pack by type-ahead, then run.
  await page.keyboard.press("Enter");
  await page.keyboard.type(pack.title, { delay: 10 });
  await page.keyboard.press("Enter");
  await expect(select).toContainText(pack.title);
  await tabTo(page, runButton);
  await page.keyboard.press("Enter");

  // The run finishes: the scope line names the pack and version, never a bank outcome.
  await expect(results(page)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/^Checked against /).first()).toContainText(pack.ref);
  expect(await page.locator("body").innerText()).not.toMatch(PROMISE);

  // Status is text and icon: each row's name reads "Before: <status>. After: <status>".
  const grid = page.getByRole("grid");
  await tabTo(page, grid);
  const focused = page.locator("[role='gridcell']:focus");
  await expect(focused).toHaveAccessibleName(
    /^Transaction 1 of 3, PF-\d\. Before: (Fail|Warning|Pass)\. After: (Fail|Warning|Pass)/,
  );
  for (const label of await rowsOf(page).all()) {
    await expect(label.locator("svg").first()).toBeAttached();
  }
  await expect(
    rowsOf(page)
      .first()
      .getByText(/^(Fail|Warning|Pass)$/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  // The applied (approved, matched) party reads "Applied" in its Link column.
  await expect(page.getByText("Applied").filter({ visible: true }).first()).toBeVisible();

  // j / k move between transactions.
  await page.keyboard.press("j");
  await expect(focused).toHaveAccessibleName(/^Transaction 2 of 3/);
  await page.keyboard.press("k");
  await expect(focused).toHaveAccessibleName(/^Transaction 1 of 3/);
  await page.keyboard.press("End");
  await expect(focused).toHaveAccessibleName(/^Transaction 3 of 3/);
  await page.keyboard.press("Home");
  await expect(focused).toHaveAccessibleName(/^Transaction 1 of 3/);

  // Enter moves focus into the docked details; Esc returns it to the row.
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: /^Transaction PF-/ })).toBeFocused();
  await expect(page.getByText("Address before").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(focused).toHaveAccessibleName(/^Transaction 1 of 3/);

  // 4 = All, 1 = Still failing: the selected filter tab follows.
  await page.keyboard.press("1");
  await expect(page.getByRole("tab", { selected: true })).toHaveText(/^Still failing/);
  await page.keyboard.press("4");
  await expect(page.getByRole("tab", { selected: true })).toHaveText(/^All/);

  // r runs again: a new immutable run (two runs now; the first is unchanged).
  const first = await overviewOf(page, p);
  expect(first.runs).toHaveLength(1);
  await page.keyboard.press("r");
  await expect
    .poll(async () => (await overviewOf(page, p)).runs.length, { timeout: 60_000 })
    .toBe(2);
  const second = await overviewOf(page, p);
  expect(second.runs[1]?.id).toBe(first.runs[0]?.id);
  await expect(page.getByRole("button", { name: "Run pre-flight again" })).toBeVisible();
});

test.describe("pre-flight states", () => {
  test.describe.configure({ mode: "serial" });
  let shared: { fresh: Pair; done: Pair } | undefined;

  async function setup(page: Page) {
    await signIn(page);
    if (shared) return shared;
    const fresh = await pair(page);
    const done = await pair(page);
    await linkAndApprove(page, done);
    await runViaApi(page, done);
    shared = { fresh, done };
    return shared;
  }

  /** Answers the overview with the real body, changed by `edit`. */
  async function editOverview(
    page: Page,
    p: Pair,
    edit: (body: Record<string, unknown> & { batch: Record<string, unknown> }) => void,
  ) {
    await page.route(
      `**/api/v1/workspaces/*/batches/${p.payment}/preflight-runs`,
      async (route: Route) => {
        const res = await route.fetch();
        const body = (await res.json()) as Record<string, unknown> & {
          batch: Record<string, unknown>;
        };
        edit(body);
        await route.fulfill({ response: res, json: body });
      },
    );
  }

  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      test(`AC 6, 7 pre-flight states @ ${width} ${theme}: screenshots, axe, reflow`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        const s = await setup(page);
        const at = (state: string) => `preflight-${state}-${width}-${theme}`;
        const url = (p: Pair) => `/w/${p.ws}/batches/${p.payment}/preflight`;
        const overviewApi = (p: Pair) =>
          `**/api/v1/workspaces/*/batches/${p.payment}/preflight-runs`;

        // Idle: no run yet, not linked.
        await page.goto(url(s.fresh));
        await expect(page.getByText("No pre-flight yet")).toBeVisible();
        await expect(page.getByText("Not linked to a master list yet")).toBeVisible();
        await check(page, at("idle"));

        // Results.
        await page.goto(url(s.done));
        await expect(results(page)).toBeVisible();
        await expect(page.getByTestId("preflight-xsd")).toBeVisible();
        await check(page, at("results"));

        // A filter with rows, then the details of a transaction.
        await page.getByRole("tab", { name: /^Still failing/ }).click();
        await check(page, at("filter-failing"));
        await page.getByRole("tab", { name: /^All/ }).click();
        // The applied party's transaction: before and after XML, the changed lines, the record link.
        await rowsOf(page).filter({ hasText: "Kestrel" }).click();
        if (width === 1440) {
          await expect(page.getByRole("complementary")).toBeVisible();
        } else {
          await expect(page.getByRole("dialog")).toBeVisible();
        }
        await expect(page.getByText("Address before").first()).toBeVisible();
        await check(page, at("details"));
        if (width !== 1440) {
          await page.keyboard.press("Escape");
          await expect(page.getByRole("dialog")).toHaveCount(0);
        }

        // Keyboard focus on a row; the shortcuts dialog.
        await page.goto(url(s.done));
        await expect(results(page)).toBeVisible();
        await tabTo(page, page.getByRole("grid"));
        await check(page, at("focus-row"));
        await page.keyboard.press("?");
        await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
        await check(page, at("shortcuts"));
        await page.keyboard.press("Escape");

        // In progress: the real answer with the job shown as running, half done.
        await editOverview(page, s.done, (b) => {
          const job = b.job as Record<string, unknown>;
          b.job = { ...job, status: "queued", transactionsDone: 1, runId: null, finishedAt: null };
        });
        await page.goto(url(s.done));
        await expect(page.getByText(/^Pre-flighting /).first()).toBeVisible();
        await expect(page.getByText(/^Checking against /)).toBeVisible();
        await check(page, at("in-progress"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // Loading: the overview is held until the screenshot is taken.
        let release: () => void = () => {};
        const held = new Promise<void>((r) => {
          release = r;
        });
        await page.route(overviewApi(s.done), async (route) => {
          await held;
          await route.continue().catch(() => {});
        });
        await page.goto(url(s.done));
        await expect(page.getByLabel("Checking transactions")).toBeVisible();
        await check(page, at("loading"));
        release();
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // Error: the overview answers a problem.
        await page.route(overviewApi(s.done), (route) =>
          route.fulfill({
            status: 500,
            contentType: "application/problem+json",
            body: JSON.stringify({
              type: "about:blank",
              title: "Internal Server Error",
              status: 500,
              detail: "The pre-flight runs could not be read. Try again.",
              instance: "trace-7c1e0b2a9d4f4e11",
            }),
          }),
        );
        await page.goto(url(s.done));
        await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
        await check(page, at("error"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // The three failed-run reasons.
        for (const [reason, text] of [
          ["preflight.file_unreadable", "This file could not be read"],
          ["preflight.version_not_in_pack", "This pack does not cover this file"],
          ["preflight.worker_crashed", "Pre-flight stopped"],
        ] as const) {
          await editOverview(page, s.done, (b) => {
            const job = b.job as Record<string, unknown>;
            b.job = { ...job, status: "failed", runId: null, failureReason: reason };
          });
          await page.goto(url(s.done));
          await expect(page.getByText(text)).toBeVisible();
          await check(page, at(`failed-${reason.split(".")[1]}`));
          await page.unrouteAll({ behavior: "ignoreErrors" });
        }

        // A signed file, the .12 note and a failed schema check of the corrected file.
        await editOverview(page, s.done, (b) => {
          b.batch = { ...b.batch, signed: true };
        });
        await page.route(`**/api/v1/workspaces/*/preflight-runs/*`, async (route) => {
          const res = await route.fetch();
          const body = (await res.json()) as {
            run: {
              summary: { xsd: Record<string, unknown> };
              results: { xsd: Record<string, unknown> };
            };
          };
          body.run.summary.xsd = { checked: true, valid: false, findings: 2 };
          body.run.results.xsd = {
            checked: true,
            valid: false,
            findings: [
              {
                code: "xsd.invalid",
                severity: "reject",
                detail: "Element 'TwnNm': [facet 'maxLength'] The value has a length of 41.",
                partyId: null,
              },
              {
                code: "xsd.invalid",
                severity: "reject",
                detail: "Element 'Ctry': 'XX' is not a valid value.",
                partyId: null,
              },
            ],
          };
          await route.fulfill({ response: res, json: body });
        });
        await page.goto(url(s.done));
        await expect(page.getByText("This file is signed")).toBeVisible();
        await expect(
          page.getByText(/^Schema check of the corrected file: problems: 2/),
        ).toBeVisible();
        await page.getByText("Show schema messages").click();
        await check(page, at("signed-xsd-failed"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // pain.001.001.12: "after" is computed, no corrected file is built, so no schema check.
        await editOverview(page, s.done, (b) => {
          b.batch = { ...b.batch, messageVersion: "pain.001.001.12" };
        });
        await page.route(`**/api/v1/workspaces/*/preflight-runs/*`, async (route) => {
          const res = await route.fetch();
          const body = (await res.json()) as {
            run: { summary: Record<string, unknown>; results: { xsd: Record<string, unknown> } };
          };
          body.run.summary = {
            ...body.run.summary,
            messageVersion: "pain.001.001.12",
            afterBuilt: false,
            xsd: { checked: false, valid: null, findings: 0 },
          };
          body.run.results.xsd = { checked: false, valid: null, findings: [] };
          await route.fulfill({ response: res, json: body });
        });
        await page.goto(url(s.done));
        await expect(
          page.getByText(/^Schema check not run: no corrected file is built/),
        ).toBeVisible();
        await expect(page.getByText(/^pain\.001\.001\.12: the After column shows/)).toBeVisible();
        await check(page, at("v12"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // No pack covers the version; no transactions with an address.
        await editOverview(page, s.fresh, (b) => {
          b.packs = [];
        });
        await page.goto(url(s.fresh));
        await expect(page.getByText(/^No rule pack covers /).first()).toBeVisible();
        await check(page, at("no-pack"));
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await editOverview(page, s.fresh, (b) => {
          b.batch = { ...b.batch, transactions: 0 };
        });
        await page.goto(url(s.fresh));
        await expect(page.getByText("No addresses in this payment file")).toBeVisible();
        await check(page, at("no-transactions"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // Start fails (the server answers a problem); nothing is started.
        await page.route(`**/api/v1/workspaces/*/batches/${s.fresh.payment}/preflight`, (route) =>
          route.fulfill({
            status: 409,
            contentType: "application/problem+json",
            body: JSON.stringify({
              title: "Conflict",
              status: 409,
              detail: "The payment file is still being read. Try again when it is parsed.",
              instance: "trace-3a9d0c41e2b84f07",
            }),
          }),
        );
        await page.goto(url(s.fresh));
        const select = page.getByRole("combobox", { name: "Rule pack" });
        await select.click();
        await page.getByRole("option").first().click();
        await page.getByRole("button", { name: "Run pre-flight" }).click();
        await expect(page.getByText(/Error 409/).first()).toBeVisible();
        await check(page, at("start-error"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // MT101 and a master list: no run panel, an explanation instead.
        await editOverview(page, s.fresh, (b) => {
          b.batch = { ...b.batch, format: "mt101", messageVersion: null };
        });
        await page.goto(url(s.fresh));
        await expect(
          page.getByText("Pre-flight of MT101 is not offered in this version"),
        ).toBeVisible();
        await check(page, at("mt101"));
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await page.goto(`/w/${s.fresh.ws}/batches/${s.fresh.master}/preflight`);
        await expect(page.getByText("This is a master list, not a payment file")).toBeVisible();
        await check(page, at("master-list"));
      });
    }
  }
});
