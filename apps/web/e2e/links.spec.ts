// Link review end to end on the local stack (M2-20 AC 6; docs/design/screens/link-review.md):
//   - keyboard only: pick the master list, start the link run, then resolve every open party with
//     j / k, 1–9 and n, and reach "No parties need a decision"
//   - the screen's states (no run yet, run queued, results with an ambiguous party selected, the
//     no-match party, everything decided, loading, error, not a payment file, and the 375 pane view)
//     at 375 / 768 / 1440 in light and dark, each with an axe scan (no WCAG 2.2 A/AA violation) and
//     no sideways scroll. Screenshots and axe JSON go to .review/M2-20/ (gitignored).
// Every party, account and address is synthetic and generated per run (a fresh tag), so a run never
// dedups against another one.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { e2eWorkspace, resetLimits, signIn } from "./helpers";

test.skip(!!process.env.E2E_BASE_URL, "the link states run against the local stack only");
test.describe.configure({ mode: "serial" });

// The helper's reset before each test, and again before each pair: the shared setup makes eight
// uploads (four pairs) in one test, so each pair's two count against the upload limit on their own.
test.beforeEach(resetLimits);

const REPO = join(import.meta.dirname, "..", "..", "..");
const OUT = join(REPO, ".review", "M2-20");
mkdirSync(OUT, { recursive: true });
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** Synthetic accounts: a valid German IBAN, two domestic numbers, one in no list row. */
const IBAN_A = "DE89370400440532013000";
const ACCT_B = "70012345678";
const ACCT_E = "40055501234";
const ACCT_D = "99900011122";

/** Eleven list rows with one account and the same normalised name: more than 9 candidates. */
const ACCT_W = "50077788899";
function manyRows(tag: string): string[] {
  return Array.from({ length: 11 }, (_, i) => {
    const name = i % 2 === 0 ? `Wren Repeat ${tag} Oy` : `WREN  repeat ${tag} oy`;
    return `${name},${ACCT_W},${i + 1} Toistokatu,00100 Helsinki,FI`;
  });
}

function masterCsv(tag: string, many = false): Buffer {
  return Buffer.from(
    [
      "name,account,address1,address2,country",
      ...(many ? manyRows(tag) : []),
      `Kestrel Lantern Works ${tag} GmbH,${IBAN_A},Laternengasse 12,99999 Beispielstadt,DE`,
      `Orchard Fictive ${tag} Ltd,${ACCT_B},1 Sample Road,Testville TE1 1AA,GB`,
      `ORCHARD  fictive ${tag} ltd,${ACCT_B},Unit 4 Sample Park,Testville TE1 2BB,GB`,
      `Bracken Example ${tag} SARL,${ACCT_E},12 rue de l'Exemple,75004 Paris,FR`,
      `bracken example ${tag} sarl,${ACCT_E},Bâtiment B 12 rue de l'Exemple,75004 Paris,FR`,
    ].join("\n"),
  );
}

function creditor(n: number, name: string, account: string, iban: boolean): string {
  const acct = iban ? `<IBAN>${account}</IBAN>` : `<Othr><Id>${account}</Id></Othr>`;
  return `      <CdtTrfTxInf>
        <PmtId><EndToEndId>E2E-${n}</EndToEndId></PmtId>
        <Amt><InstdAmt Ccy="EUR">100.00</InstdAmt></Amt>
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

function paymentXml(tag: string, many = false): Buffer {
  const txs = [
    ...(many ? [creditor(9, `Wren Repeat ${tag}`, ACCT_W, false)] : []),
    creditor(1, `Orchard Fictive ${tag}`, ACCT_B, false),
    creditor(2, `Kestrel Lantern Works ${tag}`, IBAN_A, true),
    creditor(3, `Bracken Example ${tag}`, ACCT_E, false),
    creditor(4, `Heron Unknown ${tag} AB`, ACCT_D, false),
  ];
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>LINKS-${tag}</MsgId>
      <CreDtTm>2026-12-02T09:00:00</CreDtTm>
      <NbOfTxs>${txs.length}</NbOfTxs>
      <InitgPty><Nm>Synthetic Payer ${tag}</Nm></InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>LINKS-${tag}</PmtInfId>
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

async function upload(page: Page, ws: string, name: string, mimeType: string, buffer: Buffer) {
  const res = await page.request.post(`/api/v1/workspaces/${ws}/batches`, {
    multipart: { file: { name, mimeType, buffer }, form: "hybrid" },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 201]).toContain(res.status());
  const id = ((await res.json()) as { batch: { id: string } }).batch.id;
  // Wait until it is parsed (structuring may still run; linking only needs the records).
  await expect
    .poll(
      async () =>
        (
          (await (
            await page.request.get(`/api/v1/workspaces/${ws}/batches/${id}/status`)
          ).json()) as {
            batch: { status: string };
          }
        ).batch.status,
      { timeout: 60_000 },
    )
    .toMatch(/structuring|ready_for_review|reviewed|parsed/);
  return id;
}

interface Pair {
  readonly ws: string;
  readonly tag: string;
  readonly master: string;
  readonly payment: string;
  readonly masterName: string;
}

async function pair(page: Page, many = false): Promise<Pair> {
  const ws = await e2eWorkspace(page);
  const tag = randomBytes(3).toString("hex");
  const masterName = `links-master-${tag}.csv`;
  await resetLimits();
  const master = await upload(page, ws, masterName, "text/csv", masterCsv(tag, many));
  const payment = await upload(
    page,
    ws,
    `links-pay-${tag}.xml`,
    "application/xml",
    paymentXml(tag, many),
  );
  return { ws, tag, master, payment, masterName };
}

async function startViaApi(page: Page, p: Pair): Promise<void> {
  const res = await page.request.post(`/api/v1/workspaces/${p.ws}/batches/${p.payment}/links`, {
    data: { masterBatchId: p.master },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 202]).toContain(res.status());
  await expect
    .poll(
      async () =>
        (
          (await (
            await page.request.get(`/api/v1/workspaces/${p.ws}/batches/${p.payment}/links`)
          ).json()) as { run: { status: string } | null }
        ).run?.status,
      { timeout: 60_000 },
    )
    .toBe("done");
}

/** Approves the matched record, edits one Orchard candidate and marks one Bracken candidate unknown. */
async function decideMasters(page: Page, p: Pair): Promise<void> {
  const base = `/api/v1/workspaces/${p.ws}`;
  await expect
    .poll(
      async () =>
        (
          (await (await page.request.get(`${base}/batches/${p.master}/status`)).json()) as {
            batch: { status: string };
          }
        ).batch.status,
      { timeout: 60_000 },
    )
    .toBe("ready_for_review");
  const l = (await (await page.request.get(`${base}/batches/${p.payment}/links`)).json()) as {
    items: { status: string; partyName: string; candidates: { recordId: string }[] }[];
  };
  const decide = async (recordId: string, action: "approve" | "edit" | "unknown") => {
    const r = (await (await page.request.get(`${base}/records/${recordId}`)).json()) as {
      record: { version: number; status: string };
      proposal: { fields: { element: string; index: number; value: string }[] } | null;
    };
    if (["approved", "edited", "unknown"].includes(r.record.status)) return;
    const fields = (r.proposal?.fields ?? []).map((f) => ({
      element: f.element,
      index: f.index,
      value: f.value,
    }));
    const res = await page.request.post(`${base}/records/${recordId}/decisions`, {
      data: {
        action,
        proposalVersion: r.record.version,
        ...(action === "edit" ? { fields } : {}),
      },
      headers: { "x-csrf-token": await csrf(page) },
    });
    expect(res.status(), `${action} ${recordId}`).toBe(200);
  };
  const matched = l.items.find((i) => i.status === "matched");
  const orchard = l.items.find((i) => i.partyName.startsWith("Orchard"));
  const bracken = l.items.find((i) => i.partyName.startsWith("Bracken"));
  if (matched?.candidates[0]) await decide(matched.candidates[0].recordId, "approve");
  if (orchard?.candidates[0]) await decide(orchard.candidates[0].recordId, "edit");
  if (bracken?.candidates[1]) await decide(bracken.candidates[1].recordId, "unknown");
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

const waiting = (page: Page) => page.getByText(/^Waiting for a decision: /);

test("AC 6 keyboard: pick the list, link, resolve every open party with 1–9 and n", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const p = await pair(page);
  await page.goto(`/w/${p.ws}/batches/${p.payment}/links`);
  await expect(page.getByRole("heading", { level: 1, name: "Link to master list" })).toBeFocused();
  await expect(page.getByText("No link run yet")).toBeVisible();

  // Choose this run's list by keyboard (type-ahead on the file name), then start.
  const select = page.getByRole("combobox", { name: "Master list" });
  await tabTo(page, select);
  await page.keyboard.press("Enter");
  await page.keyboard.type(p.masterName, { delay: 10 });
  await page.keyboard.press("Enter");
  await expect(select).toContainText(p.masterName);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Link parties" })).toBeFocused();
  await page.keyboard.press("Enter");

  // The run finishes (the worker links 5 parties): two several-match parties and two with no match
  // (the debtor and one creditor) wait for a decision.
  await expect(waiting(page)).toHaveText("Waiting for a decision: 4", { timeout: 60_000 });
  await expect(page.getByRole("button", { name: /^Matched: 1/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Several matches: 2/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^No match: 2/ })).toBeVisible();

  const grid = page.getByRole("grid");
  await tabTo(page, grid);
  // Row 1 is a several-match party: j moves down, k back up.
  const focusedRow = page.locator("[role='gridcell']:focus");
  await expect(focusedRow).toHaveAccessibleName(/^Row 1 of 5\..*Several matches \(2\)/);
  await page.keyboard.press("j");
  await expect(focusedRow).toHaveAccessibleName(/^Row 2 of 5\./);
  await page.keyboard.press("k");
  await expect(focusedRow).toHaveAccessibleName(/^Row 1 of 5\./);

  // 2 picks the second candidate; the live region confirms and focus moves to the next open party.
  await page.keyboard.press("2");
  await expect(
    page.getByRole("status").filter({ hasText: /^Linked .* Left to decide: 3\.$/ }),
  ).toBeAttached();
  await expect(waiting(page)).toHaveText("Waiting for a decision: 3");
  // The next several-match party: 1 picks its first candidate.
  await expect(focusedRow).toHaveAccessibleName(/Several matches \(2\)/);
  // M2-GATE (#49): when the count changes, keyboard focus is already on the next open party, so a
  // key pressed right then acts on the row it reads (it used to land a tick later, and a number
  // pressed for the decided several-match row reached the no-match row and was refused).
  await waiting(page).evaluate((el) => {
    const w = window as unknown as { focusAtCount?: string };
    const mo = new MutationObserver(() => {
      if (w.focusAtCount !== undefined) return;
      const f = document.activeElement;
      w.focusAtCount = f?.getAttribute("aria-label") ?? f?.textContent ?? "";
      mo.disconnect();
    });
    mo.observe(el, { subtree: true, childList: true, characterData: true });
  });
  await page.keyboard.press("1");
  await expect(waiting(page)).toHaveText("Waiting for a decision: 2");
  expect(
    await page.evaluate(() => (window as unknown as { focusAtCount?: string }).focusAtCount),
  ).toMatch(/No match/);
  // A no-match party: a number only hints; n keeps the original address.
  await expect(focusedRow).toHaveAccessibleName(/No match/);
  await page.keyboard.press("1");
  await expect(
    page.getByText("No record matches. Press n to keep the original address."),
  ).toBeVisible();
  await expect(waiting(page)).toHaveText("Waiting for a decision: 2");
  await page.keyboard.press("n");
  await expect(waiting(page)).toHaveText("Waiting for a decision: 1");
  await page.keyboard.press("n");
  await expect(page.getByRole("heading", { name: "No parties need a decision" })).toBeFocused();
  await expect(
    page.getByRole("status").filter({ hasText: "Every party has a decision." }),
  ).toBeAttached();

  // The API agrees: every ambiguous and none link is resolved, by this session.
  const links = (await (
    await page.request.get(`/api/v1/workspaces/${p.ws}/batches/${p.payment}/links`)
  ).json()) as { counts: { open: number }; items: { status: string; resolution: unknown }[] };
  expect(links.counts.open).toBe(0);
  expect(links.items.filter((i) => i.status !== "matched" && i.resolution === null)).toEqual([]);
  // No full account number anywhere in the page.
  const html = await page.content();
  for (const acct of [IBAN_A, ACCT_B, ACCT_E, ACCT_D]) expect(html.includes(acct)).toBe(false);
});

test.describe("link states", () => {
  test.describe.configure({ mode: "serial" });
  let shared: { open: Pair; fresh: Pair; done: Pair; many: Pair } | undefined;

  async function setup(page: Page) {
    await signIn(page);
    if (shared) return shared;
    const open = await pair(page);
    await startViaApi(page, open);
    const fresh = await pair(page);
    const done = await pair(page);
    await startViaApi(page, done);
    // Resolve every open party of `done` (keep the original addresses).
    const l = (await (
      await page.request.get(`/api/v1/workspaces/${done.ws}/batches/${done.payment}/links`)
    ).json()) as {
      items: {
        id: string;
        status: string;
        resolution: unknown;
        candidates: { recordId: string }[];
      }[];
    };
    for (const [n, item] of l.items
      .filter((i) => i.status !== "matched" && i.resolution === null)
      .entries()) {
      const res = await page.request.post(
        `/api/v1/workspaces/${done.ws}/links/${item.id}/resolve`,
        {
          // The first several-match party is linked to a record; the others keep their address.
          data: {
            masterRecordId:
              n === 0 && item.status === "ambiguous"
                ? (item.candidates[0]?.recordId ?? null)
                : null,
          },
          headers: { "x-csrf-token": await csrf(page) },
        },
      );
      expect(res.status()).toBe(200);
    }
    // Decisions on `open`'s master list (M2-17 API), so the review set shows an approved match
    // ("Ready to apply at pre-flight"), an edited and an unknown candidate.
    await decideMasters(page, open);
    const many = await pair(page, true);
    await startViaApi(page, many);
    shared = { open, fresh, done, many };
    return shared;
  }

  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      test(`AC 6, 7 link states @ ${width} ${theme}: screenshots, axe, reflow`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        const s = await setup(page);
        const at = (state: string) => `links-${state}-${width}-${theme}`;
        const url = (p: Pair) => `/w/${p.ws}/batches/${p.payment}/links`;
        const linksApi = (p: Pair) => `**/api/v1/workspaces/*/batches/${p.payment}/links`;

        // No run yet: the empty state and the start panel.
        await page.goto(url(s.fresh));
        await expect(page.getByRole("button", { name: "Link parties" })).toBeVisible();
        await check(page, at("no-run"));

        // Run queued: the real answer with the run shown as still queued (the worker is faster
        // than a screenshot).
        await page.route(linksApi(s.open), async (route) => {
          const res = await route.fetch();
          const body = (await res.json()) as { run: Record<string, unknown> };
          body.run = { ...body.run, status: "queued", chunksDone: 0, finishedAt: null };
          await route.fulfill({ response: res, json: body });
        });
        await page.goto(url(s.open));
        await expect(page.getByText(/^Linking parties to /).first()).toBeVisible();
        await check(page, at("queued"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // Results: the first several-match party is selected with its candidates.
        await page.goto(url(s.open));
        await expect(waiting(page)).toBeVisible();
        if (width === 375) {
          await check(page, at("results-list"));
          // The pane view: Enter on the first card opens it; Back returns.
          await page.locator("[role='gridcell']").first().click();
          await expect(page.getByRole("button", { name: "Back to parties" })).toBeVisible();
          await expect(page.getByRole("listbox")).toBeVisible();
          await check(page, at("pane-view"));
          await page.getByRole("button", { name: "Back to parties" }).click();
        } else {
          await expect(page.getByRole("listbox")).toBeVisible();
          await check(page, at("results-ambiguous"));
          // The no-match filter: the only option is to keep the original address.
          await page.getByRole("tab", { name: /^No match/ }).click();
          await expect(
            page.getByRole("option", { name: /^Key n Keep the original address/ }),
          ).toBeVisible();
          await check(page, at("results-none"));
          // The matched filter: exact match, not applied until the list record is approved.
          await page.getByRole("tab", { name: /^Matched/ }).click();
          await expect(page.getByText(/Ready to apply at pre-flight/).first()).toBeVisible();
          await check(page, at("results-matched"));
        }

        // Everything decided.
        await page.goto(url(s.done));
        await expect(
          page.getByRole("heading", { name: "No parties need a decision" }),
        ).toBeVisible();
        await check(page, at("all-decided"));

        // Loading: the links answer is held until the screenshot is taken.
        let release: () => void = () => {};
        const held = new Promise<void>((r) => {
          release = r;
        });
        await page.route(linksApi(s.open), async (route) => {
          await held;
          await route.continue().catch(() => {});
        });
        await page.goto(url(s.open));
        await expect(page.getByText("Loading parties").first()).toBeVisible();
        await check(page, at("loading"));
        release();
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // Error: the server answers a problem.
        await page.route(linksApi(s.open), (route) =>
          route.fulfill({
            status: 500,
            contentType: "application/problem+json",
            body: JSON.stringify({
              type: "about:blank",
              title: "Internal Server Error",
              status: 500,
              detail: "The links could not be read. Try again.",
              instance: "trace-0f4c2a9e7b1d4c3a",
            }),
          }),
        );
        await page.goto(url(s.open));
        await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
        await check(page, at("error"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // More than 9 candidates: the first 9 and the hidden count.
        await page.goto(url(s.many));
        await expect(waiting(page)).toBeVisible();
        if (width === 375) await page.locator("[role='gridcell']").first().click();
        await expect(page.getByText(/^More matching records not shown: 2\./)).toBeVisible();
        await check(page, at("many-candidates"));

        // Keyboard focus: a party row, then a filter tab; the shortcuts dialog.
        await page.goto(url(s.open));
        await expect(waiting(page)).toBeVisible();
        await tabTo(page, page.getByRole("grid"));
        await check(page, at("focus-row"));
        await page.keyboard.press("?");
        await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
        await check(page, at("shortcuts"));
        await page.keyboard.press("Escape");
        await tabTo(page, page.getByRole("tab", { selected: true }));
        await check(page, at("focus-tab"));

        // A pick in flight ("Saving"), then a failed save (error toast), then a conflict (409).
        // The server never receives these picks: nothing is saved.
        const resolveApi = "**/api/v1/workspaces/*/links/*/resolve";
        let answer: (r: { status: number; body: object }) => void = () => {};
        await page.route(resolveApi, async (route) => {
          const a = await new Promise<{ status: number; body: object }>((r) => {
            answer = r;
          });
          await route
            .fulfill({
              status: a.status,
              contentType: "application/problem+json",
              body: JSON.stringify(a.body),
            })
            .catch(() => {});
        });
        await tabTo(page, page.getByRole("grid"));
        await page.keyboard.press("1");
        await expect(page.getByText("Saving").first()).toBeVisible();
        await check(page, at("saving"));
        answer({
          status: 500,
          body: {
            title: "Internal Server Error",
            status: 500,
            detail: "The choice was not saved.",
          },
        });
        await expect(page.getByText(/^Could not save your choice for /).first()).toBeVisible();
        await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
        await check(page, at("resolve-error"));
        // The failed save has settled: focus back on the party row, then pick again.
        await expect(page.getByText("Saving")).toHaveCount(0);
        await page.locator("[role='gridcell'][tabindex='0']").focus();
        await page.keyboard.press("1");
        await expect(page.getByText("Saving").first()).toBeVisible();
        answer({ status: 409, body: { title: "Conflict", status: 409, detail: "Resolved." } });
        await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
        await check(page, at("conflict"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // A refresh that fails while results are on screen: the stale line.
        await page.goto(url(s.open));
        await expect(waiting(page)).toBeVisible();
        await page.route(linksApi(s.open), (route) =>
          route.fulfill({
            status: 503,
            contentType: "application/problem+json",
            body: JSON.stringify({ title: "Service Unavailable", status: 503 }),
          }),
        );
        await expect(page.getByText(/^Could not refresh\. Showing results from /)).toBeVisible({
          timeout: 15_000,
        });
        await check(page, at("stale"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // No parties to link, and a filter that matches nothing (the real answer, trimmed).
        await page.route(linksApi(s.open), async (route) => {
          const res = await route.fetch();
          const body = (await res.json()) as {
            counts: Record<string, number>;
            items: unknown[];
          };
          body.items = [];
          body.counts = { matched: 0, ambiguous: 0, none: 0, notApplied: 0, open: 0 };
          await route.fulfill({ response: res, json: body });
        });
        await page.goto(url(s.open));
        await expect(page.getByText("No parties to link")).toBeVisible();
        await check(page, at("no-parties"));
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await page.route(linksApi(s.open), async (route) => {
          const res = await route.fetch();
          const body = (await res.json()) as {
            counts: Record<string, number>;
            items: { status: string }[];
          };
          body.items = body.items.filter((i) => i.status !== "matched");
          body.counts = { ...body.counts, matched: 0, notApplied: 0 };
          await route.fulfill({ response: res, json: body });
        });
        await page.goto(`${url(s.open)}?status=matched`);
        await expect(page.getByText("No parties in this view")).toBeVisible();
        await check(page, at("filter-empty"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // No master list in the workspace (the batches list answered without one).
        await page.route(`**/api/v1/workspaces/${s.fresh.ws}/batches`, (route) =>
          route.request().method() === "GET"
            ? route.fulfill({ status: 200, json: { batches: [] } })
            : route.continue(),
        );
        await page.goto(url(s.fresh));
        await expect(
          page.getByText("No supplier or employee list in this workspace"),
        ).toBeVisible();
        await check(page, at("no-master"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // Start fails: the list is gone (404), or the role may not (403).
        for (const [status, name] of [
          [404, "start-gone"],
          [403, "start-forbidden"],
        ] as const) {
          await page.route(linksApi(s.fresh), (route) =>
            route.request().method() === "POST"
              ? route.fulfill({
                  status,
                  contentType: "application/problem+json",
                  body: JSON.stringify({
                    title: status === 404 ? "Not Found" : "Forbidden",
                    status,
                  }),
                })
              : route.continue(),
          );
          await page.goto(url(s.fresh));
          await page.getByRole("button", { name: "Link parties" }).click();
          await expect(
            status === 404
              ? page.getByText("That list is no longer available in this workspace. Pick another.")
              : page.getByText(/Error 403/).first(),
          ).toBeVisible();
          await check(page, at(name));
          await page.unrouteAll({ behavior: "ignoreErrors" });
        }

        // The batch is gone (404 on its status).
        await page.route(`**/api/v1/workspaces/*/batches/${s.open.payment}/status`, (route) =>
          route.fulfill({
            status: 404,
            contentType: "application/problem+json",
            body: JSON.stringify({ title: "Not Found", status: 404 }),
          }),
        );
        await page.goto(url(s.open));
        await expect(page.getByText(/^This batch is no longer available\./)).toBeVisible();
        await check(page, at("gone"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // Not a payment file: the master list's own links URL.
        await page.goto(`/w/${s.open.ws}/batches/${s.open.master}/links`);
        await expect(page.getByText("Linking is for payment files")).toBeVisible();
        await check(page, at("not-payment"));
      });
    }
  }
});
