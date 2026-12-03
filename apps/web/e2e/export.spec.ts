// Export end to end on the local stack (M2-22 AC 7, 8; docs/design/screens/export.md):
//   - keyboard only: reach "Create export" with Tab, create it with Enter, download the corrected
//     list with 2 and the audit report with 3 (each download's SHA-256 equals the listed one), open
//     the shortcuts with ?, go back with b
//   - the screen's states (master list before and after an export, nothing decided, the payment
//     file with its pre-flight, the signature warning, the .12 read-only note, building in the
//     background, loading, error, purged) at 375 / 768 / 1440 in light and dark, each with an axe
//     scan (no WCAG 2.2 A/AA violation) and no sideways scroll. Screenshots and axe JSON go to
//     .review/M2-22/ (gitignored).
// Every party, account and address is synthetic and generated per run (a fresh tag).
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, type Route, test } from "@playwright/test";
import { e2eWorkspace, resetLimits, signIn } from "./helpers";

test.skip(!!process.env.E2E_BASE_URL, "the export states run against the local stack only");
test.beforeEach(resetLimits);
test.describe.configure({ mode: "serial" });

const REPO = join(import.meta.dirname, "..", "..", "..");
const OUT = join(REPO, ".review", "M2-22");
mkdirSync(OUT, { recursive: true });
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const PROMISE = /will (accept|reject)/i;

const IBAN_A = "DE89370400440532013000";
const ACCT_B = "70012345678";

function masterCsv(tag: string): Buffer {
  return Buffer.from(
    [
      "name,account,address1,address2,country",
      `Kestrel Lantern Works ${tag} GmbH,${IBAN_A},Laternengasse 12,99999 Beispielstadt,DE`,
      `Orchard Fictive ${tag} Ltd,${ACCT_B},1 Sample Road,Testville TE1 1AA,GB`,
      `=Heron Formula ${tag} AB,${ACCT_B}9,Provgatan 3,111 22 Provstad,SE`,
    ].join("\r\n"),
  );
}

function paymentXml(tag: string): Buffer {
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>EX-${tag}</MsgId>
      <CreDtTm>2026-12-02T09:00:00</CreDtTm>
      <NbOfTxs>1</NbOfTxs>
      <InitgPty><Nm>Synthetic Payer ${tag}</Nm></InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>EX-${tag}</PmtInfId>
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
      <CdtTrfTxInf>
        <PmtId><EndToEndId>EX-1</EndToEndId></PmtId>
        <Amt><InstdAmt Ccy="EUR">1250.50</InstdAmt></Amt>
        <Cdtr>
          <Nm>Kestrel Lantern Works ${tag}</Nm>
          <PstlAdr>
            <AdrLine>Line 1 Sample Street</AdrLine>
            <AdrLine>Testville</AdrLine>
          </PstlAdr>
        </Cdtr>
        <CdtrAcct><Id><IBAN>${IBAN_A}</IBAN></Id></CdtrAcct>
      </CdtTrfTxInf>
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
    .toMatch(/ready_for_review|reviewed|parsed/);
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
  const master = await upload(page, ws, `ex-master-${tag}.csv`, "text/csv", masterCsv(tag));
  const payment = await upload(page, ws, `ex-pay-${tag}.xml`, "application/xml", paymentXml(tag));
  return { ws, master, payment };
}

/** Links the payment file, approves the matched record, runs a pre-flight (Nordea). */
async function linkApproveRun(page: Page, p: Pair): Promise<void> {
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
  const recordId = (await links()).items.find((i) => i.status === "matched")?.candidates[0]
    ?.recordId;
  expect(recordId, "a matched party").toBeDefined();
  const r = (await (await page.request.get(`${base}/records/${recordId}`)).json()) as {
    record: { version: number; status: string };
  };
  if (r.record.status !== "approved" && r.record.status !== "edited") {
    const res = await page.request.post(`${base}/records/${recordId}/decisions`, {
      data: { action: "approve", proposalVersion: r.record.version },
      headers: { "x-csrf-token": await csrf(page) },
    });
    expect(res.status()).toBe(200);
  }
  type O = { packs: { id: string; version: string }[]; runs: { id: string }[] };
  const ov = async () =>
    (await (await page.request.get(`${base}/batches/${p.payment}/preflight-runs`)).json()) as O;
  const pack = (await ov()).packs.find((x) => x.id === "nordea");
  expect(pack).toBeDefined();
  const res = await page.request.post(`${base}/batches/${p.payment}/preflight`, {
    data: { packId: pack?.id, packVersion: pack?.version },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 202]).toContain(res.status());
  await expect.poll(async () => (await ov()).runs.length, { timeout: 60_000 }).toBe(1);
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

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** Answers the export overview with the real body, changed by `edit`. */
async function editOverview(
  page: Page,
  batchId: string,
  edit: (body: Record<string, unknown> & { batch: Record<string, unknown> }) => void,
) {
  await page.route(`**/api/v1/workspaces/*/batches/${batchId}/exports`, async (route: Route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown> & { batch: Record<string, unknown> };
    edit(body);
    await route.fulfill({ response: res, json: body });
  });
}

let shared: { done: Pair; fresh: Pair } | undefined;
async function setup(page: Page) {
  await signIn(page);
  if (shared) return shared;
  const done = await pair(page);
  await linkApproveRun(page, done);
  const fresh = await pair(page);
  shared = { done, fresh };
  return shared;
}

test("AC 7 keyboard: create the export, download with 2 and 3, hashes match, ? and b", async ({
  page,
}) => {
  const s = await setup(page);
  await page.goto(`/w/${s.done.ws}/batches/${s.done.master}/export`);
  const create = page.getByRole("button", { name: /^Create (a new )?export$/ });
  await expect(create).toBeVisible();
  await tabTo(page, create);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("artefact-corrected-list")).toBeVisible();
  // The latest-export heading takes focus after creation.
  await expect(page.getByRole("heading", { name: "Latest export" })).toBeFocused();

  const [list] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("2")]);
  expect(list.suggestedFilename()).toMatch(/\.corrected\.csv$/);
  const listBytes = readFileSync((await list.path()) as string);
  const [audit] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("3")]);
  expect(audit.suggestedFilename()).toMatch(/\.audit\.csv$/);
  const auditText = readFileSync((await audit.path()) as string, "utf8");
  // The audit report lists the corrected list's hash; the downloaded bytes hash to it.
  expect(auditText).toContain(sha(listBytes));
  // The original row starting with "=" comes back unescaped; the new status column is appended.
  const text = listBytes.toString("utf8");
  expect(text).toMatch(/\r\n=Heron Formula/);
  expect(text.split("\r\n")[0]).toMatch(/4x35 status$/);

  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("b");
  await expect(page).toHaveURL(/\/review/);
});

for (const width of WIDTHS) {
  for (const theme of THEMES) {
    test(`AC 7, 8 export states @ ${width} ${theme}: screenshots, axe, reflow`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      const s = await setup(page);
      const at = (state: string) => `export-${state}-${width}-${theme}`;
      const url = (batch: string, p: Pair) => `/w/${p.ws}/batches/${batch}/export`;

      // Master list with an export (the keyboard test created one): artefacts and history.
      await page.goto(url(s.done.master, s.done));
      await expect(page.getByTestId("artefact-corrected-list")).toBeVisible();
      await expect(page.getByTestId("export-undecided")).toBeVisible();
      await check(page, at("list-ready"));

      // Nothing decided and no export yet: the empty state.
      await page.goto(url(s.fresh.master, s.fresh));
      await expect(page.getByText("Nothing to export yet")).toBeVisible();
      await check(page, at("empty"));

      // Payment file: before the first export, then after it (created through the screen).
      await page.goto(url(s.done.payment, s.done));
      await expect(page.getByText("Before you download")).toBeVisible();
      if ((await page.getByTestId("artefact-payment-file").count()) === 0) {
        await check(page, at("payment-before"));
        await page.getByTestId("export-create").click();
      }
      await expect(page.getByTestId("artefact-payment-file")).toBeVisible();
      await check(page, at("payment-ready"));

      // No pre-flight yet: the payment file cannot be exported.
      await page.goto(url(s.fresh.payment, s.fresh));
      await expect(page.getByTestId("export-no-preflight")).toBeVisible();
      await check(page, at("no-preflight"));

      // A signed file: the warning and its confirmation (the real overview, marked signed).
      await editOverview(page, s.done.payment, (b) => {
        b.batch.signed = true;
        b.sets = [];
      });
      await page.goto(url(s.done.payment, s.done));
      await expect(page.getByTestId("export-signature")).toBeVisible();
      await expect(page.getByTestId("export-create")).toBeDisabled();
      await check(page, at("signature"));
      await page.getByLabel("I understand that the signature will no longer be valid").check();
      await expect(page.getByTestId("export-create")).toBeEnabled();
      await page.unrouteAll({ behavior: "ignoreErrors" });

      // pain.001.001.12: read-only, no corrected file offered.
      await editOverview(page, s.done.payment, (b) => {
        b.batch.messageVersion = "pain.001.001.12";
        b.paymentFile = { offered: false, reason: "version_read_only" };
        b.sets = [];
      });
      await page.goto(url(s.done.payment, s.done));
      await expect(page.getByTestId("export-read-only")).toBeVisible();
      await check(page, at("read-only-12"));
      await page.unrouteAll({ behavior: "ignoreErrors" });

      // Ready with notes: pre-flight still fails some transactions and some records kept as the original.
      type Art = { kind: string; meta: Record<string, unknown> };
      await editOverview(page, s.done.payment, (b) => {
        const pf = b.preflight as { remaining: number } | null;
        if (pf) pf.remaining = 3;
        (b.counts as { pending: number }).pending = 2;
      });
      await page.goto(url(s.done.payment, s.done));
      await expect(page.getByTestId("artefact-kept-original")).toBeVisible();
      await expect(page.getByTestId("artefact-preflight-link")).toBeVisible();
      await check(page, at("payment-notes"));
      await page.unrouteAll({ behavior: "ignoreErrors" });

      // The corrected file failed the schema check: not offered, with the reason and Try again.
      await editOverview(page, s.done.payment, (b) => {
        const set = (b.sets as { artefacts: Art[] }[])[0];
        if (!set) return;
        set.artefacts = set.artefacts.filter((a) => a.kind !== "payment-file");
        for (const a of set.artefacts)
          if (a.kind === "audit-csv")
            a.meta.withheld = { reason: "schema", detail: "Element 'TwnNm': [facet 'maxLength']" };
      });
      await page.goto(url(s.done.payment, s.done));
      await expect(page.getByTestId("artefact-payment-error")).toBeVisible();
      await expect(page.getByTestId("artefact-retry")).toBeVisible();
      await check(page, at("schema-failed"));
      await page.unrouteAll({ behavior: "ignoreErrors" });

      // Building in the background (more than 500 records): the POST answers 202.
      await page.route(`**/api/v1/workspaces/*/batches/${s.done.master}/exports`, (route) =>
        route.request().method() === "POST"
          ? route.fulfill({
              status: 202,
              contentType: "application/json",
              body: JSON.stringify({
                setId: "00000000-0000-4000-8000-000000000000",
                status: "queued",
              }),
            })
          : route.fallback(),
      );
      await page.goto(url(s.done.master, s.done));
      await page.getByTestId("export-create").click();
      await expect(page.getByTestId("export-queued")).toBeVisible();
      await check(page, at("queued"));
      await page.unrouteAll({ behavior: "ignoreErrors" });

      // Loading: the overview is held until the screenshot is taken.
      let release: () => void = () => {};
      const held = new Promise<void>((r) => {
        release = r;
      });
      await page.route(`**/api/v1/workspaces/*/batches/${s.done.master}/exports`, async (route) => {
        await held;
        await route.continue().catch(() => {});
      });
      await page.goto(url(s.done.master, s.done));
      await expect(page.getByTestId("export-state-loading")).toBeVisible();
      await check(page, at("loading"));
      release();
      await page.unrouteAll({ behavior: "ignoreErrors" });

      // Error: the overview answers a problem.
      await page.route(`**/api/v1/workspaces/*/batches/${s.done.master}/exports`, (route) =>
        route.fulfill({
          status: 500,
          contentType: "application/problem+json",
          body: JSON.stringify({
            type: "about:blank",
            title: "Internal Server Error",
            status: 500,
            detail: "The exports could not be read. Try again.",
            instance: "trace-5e2d0c1b8a7f4e22",
          }),
        }),
      );
      await page.goto(url(s.done.master, s.done));
      await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
      await check(page, at("error"));
      await page.unrouteAll({ behavior: "ignoreErrors" });

      // Purged: 410.
      await page.route(`**/api/v1/workspaces/*/batches/${s.done.master}/exports`, (route) =>
        route.fulfill({
          status: 410,
          contentType: "application/problem+json",
          body: JSON.stringify({ type: "about:blank", title: "Gone", status: 410 }),
        }),
      );
      await page.goto(url(s.done.master, s.done));
      await expect(page.getByTestId("export-state-gone")).toBeVisible();
      await check(page, at("gone"));
      await page.unrouteAll({ behavior: "ignoreErrors" });

      // The shortcuts dialog.
      await page.goto(url(s.done.master, s.done));
      await expect(page.getByTestId("artefact-corrected-list")).toBeVisible();
      await page.keyboard.press("?");
      await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
      await check(page, at("shortcuts"));
    });
  }
}
