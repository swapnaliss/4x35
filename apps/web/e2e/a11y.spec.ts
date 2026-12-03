// WCAG 2.2 AA over the whole app at once (M3-10 AC 2 and 4; `.kiro/specs/accessibility-i18n/` R4, R5).
// Every route × state × width (375 / 768 / 1440) × theme (light / dark), local stack only:
//   - populated: real data on the local stack (synthetic lists and a payment file uploaded here);
//   - empty: real where the app has one (a fresh workspace), else the screen's own list read
//     answered with an empty page;
//   - loading: the screen's own API read held open; error: that read answered with a 500 problem.
// One page load per route × state; width and theme change in place. axe (`@axe-core/playwright`)
// with the tags wcag2a, wcag2aa, wcag21aa, wcag22aa must report zero violations of any impact. Each
// combination's screenshot and axe JSON go to .review/M3-10/ (gitignored) for the ui-reviewer.
// AC 4: an Arabic and a Japanese record render each address line with dir="auto" and the reading
// order of their script (rtl / ltr), checked by computed direction and a screenshot assertion.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type Route, test } from "@playwright/test";
import { e2eWorkspace, resetLimits, signIn } from "./helpers";

test.skip(!!process.env.E2E_BASE_URL, "the a11y sweep runs against the local stack only");
test.describe.configure({ mode: "serial" });
test.beforeEach(resetLimits);

const OUT = join(import.meta.dirname, "..", "..", "..", ".review", "M3-10");
mkdirSync(OUT, { recursive: true });
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"];
const PROBLEM = {
  type: "about:blank",
  title: "Internal Server Error",
  status: 500,
  detail: "The server could not answer. Try again.",
  instance: "trace-a11y-m3-10",
};

/** Synthetic records in four scripts; the tag rides in a column no address field reads. */
const AR = ["شارع الملك فهد 12", "حي العليا", "الرياض 12345"];
const JA = ["東京都千代田区丸の内1-1-1", "架空ビル3階", "100-0005"];
function scriptsCsv(tag: string): Buffer {
  return Buffer.from(
    [
      "name,address1,address2,address3,country,reference",
      `مؤسسة المثال للتجارة,${AR.join(",")},SA,${tag}`,
      `架空商事株式会社,${JA.join(",")},JP,${tag}`,
      `Muster Werkzeug GmbH,Beispielweg 12,,80331 München,DE,${tag}`,
      `ООО Пример,ул. Тверская 1,,125009 Москва,RU,${tag}`,
    ].join("\n"),
  );
}

const IBAN = "DE89370400440532013000";
function masterCsv(tag: string): Buffer {
  return Buffer.from(
    [
      "name,account,address1,address2,country",
      `Kestrel Lantern Works ${tag} GmbH,${IBAN},Laternengasse 12,99999 Beispielstadt,DE`,
      `Heron Fictive ${tag} AB,70012345678,Provgatan 3,111 22 Exempelby,SE`,
    ].join("\n"),
  );
}
function paymentXml(tag: string): Buffer {
  const tx = (n: number, name: string, acct: string) => `      <CdtTrfTxInf>
        <PmtId><EndToEndId>A11Y-${n}</EndToEndId></PmtId>
        <Amt><InstdAmt Ccy="EUR">${n}100.00</InstdAmt></Amt>
        <Cdtr><Nm>${name}</Nm><PstlAdr><AdrLine>Line ${n} Sample Street</AdrLine><AdrLine>Testville</AdrLine></PstlAdr></Cdtr>
        <CdtrAcct><Id>${acct}</Id></CdtrAcct>
      </CdtTrfTxInf>`;
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09">
  <CstmrCdtTrfInitn>
    <GrpHdr><MsgId>A11Y-${tag}</MsgId><CreDtTm>2026-12-03T09:00:00</CreDtTm><NbOfTxs>2</NbOfTxs><InitgPty><Nm>Synthetic Payer ${tag}</Nm></InitgPty></GrpHdr>
    <PmtInf>
      <PmtInfId>A11Y-${tag}</PmtInfId><PmtMtd>TRF</PmtMtd><ReqdExctnDt><Dt>2026-12-15</Dt></ReqdExctnDt>
      <Dbtr><Nm>Synthetic Payer ${tag}</Nm><PstlAdr><TwnNm>Beispielstadt</TwnNm><Ctry>DE</Ctry></PstlAdr></Dbtr>
      <DbtrAcct><Id><IBAN>DE02120300000000202051</IBAN></Id></DbtrAcct>
      <DbtrAgt><FinInstnId><BICFI>SYNTDEF1XXX</BICFI></FinInstnId></DbtrAgt>
${tx(1, `Kestrel Lantern Works ${tag}`, `<IBAN>${IBAN}</IBAN>`)}
${tx(2, `Unlisted Party ${tag} Oy`, "<Othr><Id>99900011122</Id></Othr>")}
    </PmtInf>
  </CstmrCdtTrfInitn>
</Document>
`);
}

async function csrf(page: Page): Promise<string> {
  return ((await (await page.request.get("/api/v1/me")).json()) as { csrfToken: string }).csrfToken;
}
async function status(page: Page, ws: string, id: string): Promise<string> {
  const r = await page.request.get(`/api/v1/workspaces/${ws}/batches/${id}/status`);
  return ((await r.json()) as { batch: { status: string } }).batch.status;
}
async function upload(
  page: Page,
  ws: string,
  name: string,
  mimeType: string,
  buffer: Buffer,
  extra: Record<string, string> = {},
): Promise<string> {
  const res = await page.request.post(`/api/v1/workspaces/${ws}/batches`, {
    multipart: { file: { name, mimeType, buffer }, form: "hybrid", ...extra },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 201]).toContain(res.status());
  return ((await res.json()) as { batch: { id: string } }).batch.id;
}
async function settled(page: Page, ws: string, id: string, to: RegExp): Promise<void> {
  await expect.poll(() => status(page, ws, id), { timeout: 90_000 }).toMatch(to);
}

interface Fixture {
  ws: string;
  emptyWs: string;
  scripts: string;
  arRecord: string;
  jaRecord: string;
  mapping: string;
  master: string;
  payment: string;
  linked: string;
}
let fx: Fixture | undefined;

async function fixture(page: Page): Promise<Fixture> {
  await signIn(page);
  if (fx) return fx;
  const ws = await e2eWorkspace(page);
  const tag = randomBytes(3).toString("hex");
  const made = await page.request.post("/api/v1/workspaces", {
    data: { name: `a11y-empty-${tag}` },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect(made.status()).toBe(201);
  const emptyWs = ((await made.json()) as { id: string }).id;
  // The tokens screen's populated state: one read-only token in the e2e workspace (synthetic, never
  // used; the token value is not read).
  const token = await page.request.post(`/api/v1/workspaces/${ws}/tokens`, {
    data: { scopes: ["batches:read_summary"], expiresInDays: 30 },
    headers: { "x-csrf-token": await csrf(page), "idempotency-key": `a11y-${tag}` },
  });
  expect(token.status()).toBe(201);

  const scripts = await upload(page, ws, `a11y-scripts-${tag}.csv`, "text/csv", scriptsCsv(tag));
  const mapping = await upload(
    page,
    ws,
    `a11y-mapping-${tag}.csv`,
    "application/octet-stream",
    scriptsCsv(`${tag}m`),
    { mapping: "review" },
  );
  const master = await upload(page, ws, `a11y-master-${tag}.csv`, "text/csv", masterCsv(tag));
  const payment = await upload(page, ws, `a11y-pay-${tag}.xml`, "application/xml", paymentXml(tag));
  const linked = await upload(
    page,
    ws,
    `a11y-pay2-${tag}.xml`,
    "application/xml",
    paymentXml(`${tag}l`),
  );
  await settled(page, ws, scripts, /ready_for_review|reviewed/);
  await settled(page, ws, master, /ready_for_review|reviewed/);
  await settled(page, ws, payment, /parsed|ready_for_review|reviewed|structuring/);
  await settled(page, ws, linked, /parsed|ready_for_review|reviewed|structuring/);
  const start = await page.request.post(`/api/v1/workspaces/${ws}/batches/${linked}/links`, {
    data: { masterBatchId: master },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 202]).toContain(start.status());
  await expect
    .poll(
      async () =>
        (
          (await (
            await page.request.get(`/api/v1/workspaces/${ws}/batches/${linked}/links`)
          ).json()) as { run: { status: string } | null }
        ).run?.status,
      { timeout: 60_000 },
    )
    .toBe("done");

  const page1 = (await (
    await page.request.get(`/api/v1/workspaces/${ws}/batches/${scripts}/records?limit=50`)
  ).json()) as { items: { id: string; country: string | null }[] };
  const idOf = (c: string) => page1.items.find((i) => i.country === c)?.id ?? "";
  fx = {
    ws,
    emptyWs,
    scripts,
    arRecord: idOf("SA"),
    jaRecord: idOf("JP"),
    mapping,
    master,
    payment,
    linked,
  };
  expect(fx.arRecord, "the Arabic record").not.toBe("");
  expect(fx.jaRecord, "the Japanese record").not.toBe("");
  return fx;
}

type State = "populated" | "empty" | "loading" | "error";
interface Case {
  route: string;
  state: State;
  /** Signed in (the shell's screens) or anonymous (public pages). */
  auth: boolean;
  url: (f: Fixture) => string;
  /** The screen's own API read (a glob) that the empty / loading / error states answer. */
  read?: (f: Fixture) => string;
  /** The body an `empty` state answers that read with (absent: the url itself is empty). */
  emptyBody?: unknown;
}

const B = (f: Fixture, b: string, tail = "") => `/w/${f.ws}/batches/${b}${tail}`;
const API = (f: Fixture, tail: string) => `**/api/v1/workspaces/${f.ws}${tail}`;

/** The routes of `src/router.tsx` and the states each screen defines. */
const SCREENS: Omit<Case, "state">[] = [
  { route: "sign-in", auth: false, url: () => "/sign-in" },
  { route: "invite", auth: false, url: () => "/invite#token=synthetic-a11y-token" },
  { route: "privacy", auth: false, url: () => "/privacy" },
  { route: "attributions", auth: false, url: () => "/attributions" },
  { route: "accuracy", auth: false, url: () => "/accuracy", read: () => "**/api/v1/accuracy" },
  { route: "not-found", auth: true, url: () => "/no-such-page" },
  { route: "workspace-new", auth: true, url: () => "/workspaces/new" },
  {
    route: "workspace",
    auth: true,
    url: (f) => `/w/${f.ws}`,
    read: (f) => API(f, "/batches"),
  },
  {
    route: "batch-status",
    auth: true,
    url: (f) => B(f, f.scripts),
    read: (f) => API(f, `/batches/${f.scripts}/status`),
  },
  {
    route: "mapping",
    auth: true,
    url: (f) => B(f, f.mapping, "/mapping"),
    read: (f) => API(f, `/batches/${f.mapping}/mapping`),
  },
  {
    route: "health",
    auth: true,
    url: (f) => B(f, f.scripts, "/health"),
    read: (f) => API(f, `/batches/${f.scripts}/health`),
  },
  {
    route: "review",
    auth: true,
    url: (f) => B(f, f.scripts, "/review"),
    read: (f) => API(f, `/batches/${f.scripts}/records?*`),
    emptyBody: { items: [], nextCursor: null },
  },
  {
    route: "record-ar",
    auth: true,
    url: (f) => B(f, f.scripts, `/records/${f.arRecord}`),
    read: (f) => API(f, `/records/${f.arRecord}`),
  },
  {
    route: "record-ja",
    auth: true,
    url: (f) => B(f, f.scripts, `/records/${f.jaRecord}`),
  },
  {
    route: "links",
    auth: true,
    url: (f) => B(f, f.linked, "/links"),
    read: (f) => API(f, `/batches/${f.linked}/links`),
  },
  { route: "links-idle", auth: true, url: (f) => B(f, f.payment, "/links") },
  {
    route: "preflight",
    auth: true,
    url: (f) => B(f, f.linked, "/preflight"),
    read: (f) => API(f, `/batches/${f.linked}/preflight-runs`),
  },
  {
    route: "export",
    auth: true,
    url: (f) => B(f, f.scripts, "/export"),
    read: (f) => API(f, `/batches/${f.scripts}/exports`),
  },
  {
    route: "tokens",
    auth: true,
    url: (f) => `/w/${f.ws}/settings/tokens`,
    read: (f) => API(f, "/tokens"),
  },
];

/** Empty states with real data: a fresh workspace has no batches and no tokens. */
const REAL_EMPTY: Record<string, (f: Fixture) => string> = {
  workspace: (f) => `/w/${f.emptyWs}`,
  tokens: (f) => `/w/${f.emptyWs}/settings/tokens`,
};

const CASES: Case[] = SCREENS.flatMap((s) => {
  const out: Case[] = [{ ...s, state: "populated" }];
  if (s.read) out.push({ ...s, state: "loading" }, { ...s, state: "error" });
  const realEmpty = REAL_EMPTY[s.route];
  if (realEmpty) {
    const { read: _read, ...real } = s;
    out.push({ ...real, state: "empty", url: realEmpty });
  } else if (s.emptyBody !== undefined) out.push({ ...s, state: "empty" });
  return out;
});

/** Answers the screen's own read per state; returns how often it was hit. */
async function answer(page: Page, c: Case, f: Fixture): Promise<() => number> {
  let hits = 0;
  if (c.state === "populated" || !c.read) return () => 1;
  await page.route(c.read(f), async (route: Route) => {
    if (route.request().method() !== "GET") return route.fallback();
    hits++;
    if (c.state === "loading") return; // held open: the screen stays in its loading state
    if (c.state === "error")
      return route.fulfill({
        status: 500,
        contentType: "application/problem+json",
        body: JSON.stringify(PROBLEM),
      });
    return route.fulfill({ status: 200, json: c.emptyBody });
  });
  return () => hits;
}

for (const c of CASES) {
  test(`${c.route} · ${c.state}: zero axe violations at 375/768/1440 in light and dark`, async ({
    page,
    browser,
  }) => {
    const f = await fixture(page);
    let target = page;
    if (!c.auth) {
      const anon = await browser.newContext({ reducedMotion: "reduce" });
      target = await anon.newPage();
    }
    const hits = await answer(target, c, f);
    await target.goto(c.url(f));
    // A loading state may have no heading yet (record detail shows a status line only): wait for
    // the main landmark, then for the intercepted read below.
    await expect(target.locator("main").first()).toBeVisible({ timeout: 30_000 });
    if (c.state === "populated" || c.state === "empty") {
      await expect(target.locator("h1").first()).toBeVisible({ timeout: 30_000 });
      await target.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    }
    await expect
      .poll(hits, { message: `${c.route} ${c.state}: the read was intercepted` })
      .toBeGreaterThan(0);

    const failures: string[] = [];
    for (const width of WIDTHS) {
      for (const theme of THEMES) {
        await target.setViewportSize({ width, height: 900 });
        await target.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        const name = `${c.route}-${c.state}-${width}-${theme}`;
        await target.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
        const results = await new AxeBuilder({ page: target }).withTags(AXE_TAGS).analyze();
        writeFileSync(join(OUT, `${name}.axe.json`), JSON.stringify(results, null, 2));
        for (const v of results.violations)
          failures.push(
            `${name}: ${v.id} (${v.impact}) ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
          );
      }
    }
    if (!c.auth) await target.context().close();
    expect(failures, failures.join("\n")).toEqual([]);
  });
}

test("AC 4: Arabic and Japanese address lines render with dir=auto in their reading order", async ({
  page,
}) => {
  const f = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  for (const [id, lines, direction, lang] of [
    [f.arRecord, AR, "rtl", "ar"],
    [f.jaRecord, JA, "ltr", "ja"],
  ] as const) {
    await page.goto(B(f, f.scripts, `/records/${id}`));
    const ruler = page.getByRole("list", { name: "Original lines" });
    await expect(ruler).toBeVisible();
    for (const line of lines) {
      const el = ruler.locator("[dir=auto]", { hasText: line });
      await expect(el).toHaveCount(1);
      await expect(el).toHaveAttribute("lang", lang);
      await expect(el).toHaveCSS("direction", direction);
      // Never cut: the rendered text is the source line.
      expect((await el.textContent())?.trim()).toBe(line);
      await expect(el).not.toHaveCSS("text-overflow", "ellipsis");
    }
    await expect(ruler).toHaveScreenshot(`record-${lang}-original-lines.png`);
  }
  // The review grid shows the same lines with dir=auto.
  await page.goto(B(f, f.scripts, "/review"));
  for (const line of [...AR, ...JA]) {
    const el = page.getByRole("grid").locator("[dir=auto]", { hasText: line }).first();
    await expect(el).toBeVisible();
    expect((await el.textContent())?.trim()).toBe(line);
    await expect(el).not.toHaveCSS("text-overflow", "ellipsis");
  }
});

/**
 * The manual checks the axe scan cannot make (AC 5; recorded in docs/evidence/accessibility.md), on a
 * keyboard-only walk: no pointer event is sent (no click, hover or mouse API). At every Tab stop of
 * every screen, at 1440 and 375: the focused element shows a focus indicator (2.4.7) and is not
 * hidden under a sticky header, banner or toast (2.4.11: the element at its centre is it or inside
 * it). Sign-in takes a pasted password and carries the autocomplete tokens password managers use
 * (3.3.8). The walk's stops go to .review/M3-10/keyboard-walk.json.
 */
interface FocusStop {
  screen: string;
  width: number;
  stop: number;
  what: string;
  indicator: boolean;
  obscured: boolean;
}

async function sweepFocus(
  page: Page,
  screen: string,
  width: number,
  max = 120,
): Promise<FocusStop[]> {
  await page.setViewportSize({ width, height: 900 });
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  const stops: FocusStop[] = [];
  let first = "";
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const s = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const label = el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 40) ?? "";
      const id = `${el.tagName}|${el.getAttribute("data-testid") ?? ""}|${label}`;
      const style = getComputedStyle(el);
      const ring =
        (style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0) ||
        style.boxShadow !== "none";
      const r = el.getBoundingClientRect();
      const x = Math.min(Math.max(r.left + r.width / 2, 0), window.innerWidth - 1);
      const y = Math.min(Math.max(r.top + r.height / 2, 0), window.innerHeight - 1);
      const hit = document.elementFromPoint(x, y);
      const visible = r.bottom > 0 && r.top < window.innerHeight && r.width > 0 && r.height > 0;
      const obscured = !visible || !hit || !(hit === el || el.contains(hit) || hit.contains(el));
      return { id, ring, obscured };
    });
    if (!s) continue;
    if (s.id === first) break;
    if (!first) first = s.id;
    stops.push({ screen, width, stop: i, what: s.id, indicator: s.ring, obscured: s.obscured });
  }
  return stops;
}

test("keyboard-only walk: focus visible and not obscured at every stop; sign-in takes a paste", async ({
  page,
  browser,
}) => {
  const f = await fixture(page);
  const all: FocusStop[] = [];

  // 3.3.8: a pasted password and the password-manager autocomplete tokens.
  const anonCtx = await browser.newContext({ reducedMotion: "reduce" });
  await anonCtx.grantPermissions(["clipboard-read", "clipboard-write"]);
  const anon = await anonCtx.newPage();
  await anon.goto("/sign-in");
  await expect(anon.getByLabel("Email")).toHaveAttribute("autocomplete", "username");
  const pw = anon.getByLabel("Password", { exact: true });
  await expect(pw).toHaveAttribute("autocomplete", "current-password");
  await anon.evaluate(() => navigator.clipboard.writeText("synthetic pasted passphrase"));
  for (let i = 0; i < 20 && !(await pw.evaluate((el) => el === document.activeElement)); i++)
    await anon.keyboard.press("Tab");
  await anon.keyboard.press("ControlOrMeta+V");
  await expect(pw).toHaveValue("synthetic pasted passphrase");
  for (const w of [1440, 375]) all.push(...(await sweepFocus(anon, "sign-in", w)));
  await anonCtx.close();

  const screens: [string, string][] = [
    ["workspace", `/w/${f.ws}`],
    ["batch-status", B(f, f.scripts)],
    ["mapping", B(f, f.mapping, "/mapping")],
    ["health", B(f, f.scripts, "/health")],
    ["review", B(f, f.scripts, "/review")],
    ["record-detail", B(f, f.scripts, `/records/${f.jaRecord}`)],
    ["links", B(f, f.linked, "/links")],
    ["preflight", B(f, f.linked, "/preflight")],
    ["export", B(f, f.scripts, "/export")],
    ["tokens", `/w/${f.ws}/settings/tokens`],
  ];
  for (const [screen, url] of screens) {
    await page.goto(url);
    await expect(page.locator("h1").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    for (const w of [1440, 375]) all.push(...(await sweepFocus(page, screen, w)));
  }
  writeFileSync(join(OUT, "keyboard-walk.json"), JSON.stringify(all, null, 2));
  const bad = all.filter((s) => !s.indicator || s.obscured);
  console.log(
    `keyboard walk: ${all.length} focus stops on ${screens.length + 1} screens at 1440 and 375; ${bad.length} without a visible, unobscured focus`,
  );
  expect(bad, JSON.stringify(bad, null, 2)).toEqual([]);
});
