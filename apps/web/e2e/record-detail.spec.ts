// Record detail end to end on the local stack (M2-19 AC 2–7, 9; docs/design/screens/record-detail.md).
// Each run seeds fresh synthetic batches structured by the real pipeline:
//   - the 500-row demo list `data/demo/contractors.csv` (record 1's name tagged for the run), mapped
//     to cbpr-plus-generic@1.1.0, hybrid: Japanese, Indian and German records, and one with an
//     empty mandatory element (TwnNm), picked from the API by country and content;
//   - the demo payment file `data/demo/payroll.pain.001.001.03.xml` (one name tagged), hybrid.
//   AC 2: provenance label per field, highlighted span text (= the field's source offsets), dataset
//         citation, and the "not guessed" reason of the empty field, all against the API.
//   AC 3: StrtNm of 71 characters: `length.exceeded` shown, saved whole (request and response), shown whole.
//   AC 4: on pain.001.001.03 no Flr input; the note names the absent elements.
//   AC 5: a second writer edits first; Save answers 409; both versions shown; reload works.
//   AC 6: `[` / `]`, `e`, `Esc`, `Ctrl+Enter`, `b` by keyboard alone; focus returns to the grid row.
//   AC 7, 9: view, edit, conflict, error, not found, loading and empty states at 375/768/1440 in
//         light and dark, axe (WCAG 2.2 A/AA) zero violations, no sideways scroll; captures go to
//         .review/M2-19/ for the ui-reviewer.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDb, createPool, systemRepository, withTx } from "@4x35/db";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { e2eWorkspace, signIn } from "./helpers";

test.skip(
  !!process.env.E2E_BASE_URL,
  "the record-detail e2e seeds batches on the local stack only",
);
test.describe.configure({ mode: "serial" });

async function resetLimits(): Promise<void> {
  const offset = Number(process.env.PORT_OFFSET ?? 0);
  const pool = createPool({
    connectionString:
      process.env.E2E_DATABASE_URL ??
      `postgres://postgres:postgres@127.0.0.1:${5432 + offset}/postgres`,
  });
  try {
    await withTx(createDb(pool), (tx) =>
      systemRepository(tx).rateLimits.prune(new Date(Date.now() + 24 * 60 * 60 * 1000)),
    );
  } finally {
    await pool.end();
  }
}
test.beforeEach(resetLimits);

const REPO = join(import.meta.dirname, "..", "..", "..");
const OUT = join(REPO, ".review", "M2-19");
mkdirSync(OUT, { recursive: true });
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const PACK = { id: "cbpr-plus-generic", version: "1.1.0" };
const RUN = Date.now().toString(36);
const OPEN = ["auto_approvable", "needs_review"];

const LABEL: Record<string, string> = {
  span: "From input",
  transform: "Transformed",
  dataset: "Dataset match",
  inferred: "Inferred",
  human: "Entered by a person",
  external: "External",
};
const CITATION: Record<string, { name: string; licence: string }> = {
  "geonames-postal": { name: "GeoNames postal codes", licence: "CC BY 4.0" },
  "chromium-i18n": { name: "chromium-i18n address data", licence: "CC BY 4.0" },
  "japanpost-roman": { name: "Japan Post postcodes, romanised", licence: "Japan Post terms" },
  "japanpost-kana": { name: "Japan Post postcodes", licence: "Japan Post terms" },
};

interface Span {
  start: number;
  end: number;
}
interface Field {
  element: string;
  index: number;
  value: string;
  provenance: {
    kind: string;
    span?: Span;
    source?: Span;
    datasetId?: string;
    recordKey?: string;
    from?: { span?: Span };
  };
}
interface Detail {
  record: {
    id: string;
    status: string;
    version: number;
    originalLines: string[];
    name: string | null;
  };
  proposal: {
    pack: string;
    fields: Field[];
    findings: { ruleId: string; check?: string; params?: Record<string, unknown> }[];
  } | null;
}
interface Item {
  id: string;
  status: string;
  version: number;
  country: string | null;
}
interface Seeded {
  ws: string;
  batch: string;
}

async function csrf(page: Page): Promise<string> {
  return ((await (await page.request.get("/api/v1/me")).json()) as { csrfToken: string }).csrfToken;
}

async function waitComplete(page: Page, s: Seeded): Promise<void> {
  await expect
    .poll(
      async () => {
        const res = await page.request.get(`/api/v1/workspaces/${s.ws}/batches/${s.batch}/health`);
        return res.status() === 200 && ((await res.json()) as { complete: boolean }).complete;
      },
      { timeout: 240_000, intervals: [1000] },
    )
    .toBe(true);
}

async function seedCsv(page: Page): Promise<Seeded> {
  await signIn(page);
  const ws = await e2eWorkspace(page);
  const lines = readFileSync(join(REPO, "data", "demo", "contractors.csv"), "utf8").split("\n");
  const cells = (lines[1] ?? "").split(";");
  cells[1] = `${cells[1]} rd-${RUN}`;
  lines[1] = cells.join(";");
  // Synthetic rows whose postcodes are in the dataset fixture extracts (`make seed-datasets
  // SEED_ARGS=--from-fixtures`), written in a folded spelling, so the dataset stage cites a value.
  while (lines.at(-1) === "") lines.pop();
  lines.push(
    `x0001;Synthetic Kakuu KK ${RUN};3388001;〒112-0012 東京都文京区大塚3-5-1;JAPAN;;\r`,
    `x0004;Synthetic Kakuu Shoji ${RUN};3388004;〒112-0013 東京都文京区音羽1-2-3;JAPAN;;\r`,
    `x0002;Synthetic Grunewald GmbH ${RUN};3388002;DORFSTRASSE 3;01945 GRUNEWALD;GERMANY;\r`,
    `x0003;Synthetic Wacholder AG ${RUN};3388003;WACHOLDERWEG 52A;80331 MUNCHEN;GERMANY;\r`,
    "",
  );
  const up = await page.request.post(`/api/v1/workspaces/${ws}/batches`, {
    multipart: {
      file: {
        name: "contractors.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(lines.join("\n")),
      },
      form: "hybrid",
      mapping: "review",
    },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 201], await up.text()).toContain(up.status());
  const batch = ((await up.json()) as { batch: { id: string } }).batch.id;
  const put = await page.request.put(`/api/v1/workspaces/${ws}/batches/${batch}/mapping`, {
    data: {
      columns: [
        "name",
        "account",
        "addressLine1",
        "addressLine2",
        "addressLine3",
        "addressLine4",
      ].map((role, i) => ({ column: i + 1, role })),
      pack: PACK,
      form: "hybrid",
    },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect(put.status()).toBe(200);
  const s = { ws, batch };
  await waitComplete(page, s);
  return s;
}

async function seedXml03(page: Page): Promise<Seeded> {
  await signIn(page);
  const ws = await e2eWorkspace(page);
  const xml = readFileSync(
    join(REPO, "data", "demo", "payroll.pain.001.001.03.xml"),
    "utf8",
  ).replace("<Nm>Nils Harrowind</Nm>", `<Nm>Nils Harrowind rd-${RUN}</Nm>`);
  const up = await page.request.post(`/api/v1/workspaces/${ws}/batches`, {
    multipart: {
      file: {
        name: "payroll.pain.001.001.03.xml",
        mimeType: "application/xml",
        buffer: Buffer.from(xml),
      },
      form: "hybrid",
    },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 201], await up.text()).toContain(up.status());
  const s = { ws, batch: ((await up.json()) as { batch: { id: string } }).batch.id };
  await waitComplete(page, s);
  return s;
}

async function items(page: Page, s: Seeded, q = ""): Promise<Item[]> {
  const out: Item[] = [];
  let cursor = "";
  for (;;) {
    const res = await page.request.get(
      `/api/v1/workspaces/${s.ws}/batches/${s.batch}/records?limit=200${q}${cursor ? `&cursor=${cursor}` : ""}`,
    );
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { items: Item[]; nextCursor: string | null };
    out.push(...body.items);
    if (!body.nextCursor) return out;
    cursor = body.nextCursor;
  }
}

async function detail(page: Page, s: Seeded, id: string): Promise<Detail> {
  const res = await page.request.get(`/api/v1/workspaces/${s.ws}/records/${id}`);
  expect(res.status()).toBe(200);
  return (await res.json()) as Detail;
}

const spanOf = (f: Field): Span | undefined =>
  f.provenance.span ?? f.provenance.source ?? f.provenance.from?.span;
/** What core verified for the span (`nfc(lines.join("\n")).slice`), minus the line breaks. */
const spanText = (lines: string[], s: Span) =>
  lines
    .map((l) => l.normalize("NFC"))
    .join("\n")
    .slice(s.start, s.end)
    .replaceAll("\n", "");

const recordUrl = (s: Seeded, id: string, q = "") =>
  `/w/${s.ws}/batches/${s.batch}/records/${id}${q}`;

async function openRecord(page: Page, s: Seeded, id: string, q = ""): Promise<void> {
  await page.goto(recordUrl(s, id, q));
  await expect(page.getByTestId("record-detail")).toBeVisible({ timeout: 30_000 });
}

async function check(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  writeFileSync(join(OUT, `${name}.axe.json`), JSON.stringify(results, null, 2));
  const violations = results.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
  expect.soft(violations, `${name}: ${violations.join("\n")}`).toEqual([]);
  const { overflow, wide } = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    wide: [...document.querySelectorAll("body *")]
      .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1)
      .slice(0, 5)
      .map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 60)}`),
  }));
  expect.soft(overflow, `${name} scrolls sideways: ${wide.join(" | ")}`).toBeLessThanOrEqual(0);
}

let csv: Seeded;
let xml: Seeded;
/** The records AC 2 picks (seeded record keys for the handoff). */
const picked: Record<string, string> = {};

// Seeded once per worker before the first test, so every test (also one picked alone by line
// number) runs on its own batches, never on state another test left.
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await resetLimits();
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL ?? "" });
  const page = await ctx.newPage();
  try {
    await seed(page);
  } finally {
    await ctx.close();
  }
});

async function seed(page: Page): Promise<void> {
  csv = await seedCsv(page);
  xml = await seedXml03(page);
  const all = await items(page, csv);
  const details = new Map<string, Detail>();
  const byCountry = async (c: string, want: (d: Detail) => boolean) => {
    for (const it of all.filter((x) => x.country === c && OPEN.includes(x.status))) {
      const d = details.get(it.id) ?? (await detail(page, csv, it.id));
      details.set(it.id, d);
      if (want(d)) return it.id;
    }
    return undefined;
  };
  const hasKind = (k: string) => (d: Detail) =>
    (d.proposal?.fields ?? []).some((f) => f.provenance.kind === k);
  picked.JP =
    (await byCountry("JP", hasKind("dataset"))) ?? (await byCountry("JP", () => true)) ?? "";
  picked.IN = (await byCountry("IN", () => true)) ?? "";
  picked.DE =
    (await byCountry("DE", (d) => hasKind("dataset")(d) && hasKind("span")(d))) ??
    (await byCountry("DE", hasKind("span"))) ??
    "";
  for (const c of ["DE", "IN", "GB", "FR", "JP", "US"]) {
    const id = await byCountry(
      c,
      (d) =>
        !!d.proposal &&
        d.proposal.fields.length > 0 &&
        !d.proposal.fields.some((f) => f.element === "TwnNm") &&
        !Object.values(picked).includes(d.record.id),
    );
    if (id) {
      picked.empty = id;
      break;
    }
  }
  console.log(`M2-19 seeded: csv=${csv.batch} xml=${xml.batch} picked=${JSON.stringify(picked)}`);
}

test("seed: the demo list (cbpr-plus-generic, hybrid) and a pain.001.001.03 payment file", () => {
  for (const k of ["JP", "IN", "DE", "empty"]) expect(picked[k], `a ${k} record`).toBeTruthy();
});

test("AC 2: provenance label, highlighted span text, dataset citation and the not-guessed reason", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await signIn(page);
  let datasets = 0;
  for (const key of ["JP", "IN", "DE", "empty"]) {
    const id = picked[key] ?? "";
    const d = await detail(page, csv, id);
    await openRecord(page, csv, id);
    for (const f of d.proposal?.fields ?? []) {
      const row = page.getByTestId(`field-row-${f.element}-${f.index}`);
      await expect(row).toHaveAttribute("data-provenance", f.provenance.kind);
      await expect(row.locator(`[data-provenance="${f.provenance.kind}"]`)).toContainText(
        LABEL[f.provenance.kind] ?? "",
      );
      await expect(row.getByTestId("field-value")).toHaveText(f.value);
      const span = spanOf(f);
      await row.hover();
      if (span) {
        await expect
          .poll(async () => (await page.getByTestId("ruler-highlight").allInnerTexts()).join(""))
          .toBe(spanText(d.record.originalLines, span));
      } else {
        await expect(page.getByTestId("ruler-highlight")).toHaveCount(0);
      }
      if (f.provenance.kind === "dataset") {
        datasets++;
        const c = CITATION[(f.provenance.datasetId ?? "").split("@")[0] ?? ""];
        expect(c, `known dataset ${f.provenance.datasetId}`).toBeDefined();
        const reason = row.getByTestId("field-reason");
        await expect(reason).toContainText(c?.name ?? "");
        await expect(reason).toContainText(c?.licence ?? "");
        await expect(reason).toContainText(f.provenance.recordKey ?? "");
      }
    }
    // Captures per provenance mix (JP: dataset, IN: span/transform, DE: dataset + span, empty),
    // with the first sourced field hovered so the ruler highlight shows.
    const sourced = (d.proposal?.fields ?? []).find((f) => spanOf(f) !== undefined);
    for (const [w, th] of [
      [1440, "light"],
      [1440, "dark"],
      [375, "light"],
    ] as const) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.emulateMedia({ colorScheme: th, reducedMotion: "reduce" });
      if (sourced) await page.getByTestId(`field-row-${sourced.element}-${sourced.index}`).hover();
      await check(page, `provenance-${key}-${w}-${th}`);
    }
    // Keyboard focus ring on a ruler span button (reached by Tab, so :focus-visible applies).
    if (sourced) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      // A key press first, so the browser treats the focus as keyboard focus (:focus-visible).
      await page.getByTestId("record-back").focus();
      await page.keyboard.press("Shift");
      // A focused span turns into the highlight (`ruler-highlight`), so select either.
      const span = page
        .locator('[data-testid="ruler-span"], [data-testid="ruler-highlight"]')
        .first();
      await span.focus();
      await expect(span).toBeFocused();
      await expect(page.getByTestId("ruler-highlight").first()).toBeVisible();
      await check(page, `focus-ruler-${key}-1440-light`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    if (key === "empty") {
      const row = page.getByTestId("field-row-TwnNm-0");
      await expect(row).toHaveAttribute("data-provenance", "empty");
      await expect(row.getByTestId("field-empty")).toHaveText("Left empty");
      await expect(row.getByTestId("field-reason")).toContainText(
        "Not found in the input; not guessed.",
      );
    }
  }
  console.log(`AC 2: ${datasets} dataset field(s) cited across JP/IN/DE/empty`);
  expect(datasets, "at least one dataset value is cited").toBeGreaterThan(0);
});

test("AC 3: a 71-character StrtNm shows length.exceeded, saves whole and is never shortened", async ({
  page,
}) => {
  await signIn(page);
  const id = picked.DE ?? "";
  await openRecord(page, csv, id);
  await page.getByTestId("record-edit").click();
  const street = `${"Synthetic Long Street Name ".repeat(3)}Ends Here`.slice(0, 71);
  expect([...street].length).toBe(71);
  const input = page.getByTestId("field-input-StrtNm-0");
  await input.fill(street);
  await expect(input).toHaveValue(street);
  await expect(page.getByTestId("finding-length-exceeded")).toContainText(
    "71 characters; StrtNm allows 70. Nothing was cut.",
  );
  await expect(page.getByTestId("field-row-StrtNm-0").getByTestId("field-length")).toContainText(
    "71 / 70",
  );
  const [req] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().endsWith(`/records/${id}/decisions`) && r.request().method() === "POST",
    ),
    input.press("Control+Enter"),
  ]);
  const sent = req.request().postDataJSON() as {
    action: string;
    fields: { element: string; value: string }[];
  };
  expect(sent.action).toBe("edit");
  expect(sent.fields.find((f) => f.element === "StrtNm")?.value).toBe(street);
  expect(req.status()).toBe(200);
  const body = (await req.json()) as {
    record: { status: string };
    proposal: {
      fields: Field[];
      findings: { ruleId: string; target: { element: string } | null }[];
    };
  };
  const saved = body.proposal.fields.find((f) => f.element === "StrtNm");
  expect(saved?.value).toBe(street);
  expect(saved?.provenance.kind).toBe("human");
  expect(
    body.proposal.findings.some(
      (f) => f.ruleId === "length.exceeded" && f.target?.element === "StrtNm",
    ),
  ).toBe(true);
  console.log(
    `AC 3: StrtNm saved with ${[...(saved?.value ?? "")].length} characters; record now ${body.record.status}`,
  );
  const row = page.getByTestId("field-row-StrtNm-0");
  await expect(row.getByTestId("field-value")).toHaveText(street);
  await expect(row).toHaveAttribute("data-provenance", "human");
  await page.reload();
  await expect(page.getByTestId("field-row-StrtNm-0").getByTestId("field-value")).toHaveText(
    street,
  );
});

test("AC 4: on a pain.001.001.03 batch the Flr input is absent and the note names it", async ({
  page,
}) => {
  await signIn(page);
  const open = (await items(page, xml)).filter((i) => OPEN.includes(i.status));
  const id = open[0]?.id ?? "";
  expect(id).not.toBe("");
  await openRecord(page, xml, id);
  await page.keyboard.press("e");
  await expect(page.getByTestId("record-edit-strip")).toBeVisible();
  await expect(page.getByTestId("field-input-StrtNm-0")).toBeVisible();
  await expect(page.locator('[data-testid="field-input-Flr-0"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="field-row-Flr-0"]')).toHaveCount(0);
  await expect(page.getByTestId("record-absent-elements")).toContainText("pain.001.001.03 has no");
  await expect(page.getByTestId("record-absent-elements")).toContainText("Flr");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("record-edit-strip")).toHaveCount(0);
});

test("AC 5: a 409 on save shows both versions and Load the latest version reloads", async ({
  page,
}) => {
  await signIn(page);
  const all = await items(page, csv, "&country=DE");
  const target = all.find(
    (i) => OPEN.includes(i.status) && i.id !== picked.DE && i.id !== picked.empty,
  );
  expect(target).toBeDefined();
  const id = target?.id ?? "";
  await openRecord(page, csv, id);
  await page.getByTestId("record-edit").click();
  await page.getByTestId("field-input-TwnNm-0").fill(`Mine ${RUN}`);
  // A second writer saves first, at the version this page loaded.
  const d = await detail(page, csv, id);
  const theirs = `Theirs ${RUN}`;
  const fields = (d.proposal?.fields ?? [])
    .filter((f) => f.element !== "TwnNm")
    .map((f) => ({ element: f.element, index: f.index, value: f.value }));
  const other = await page.request.post(`/api/v1/workspaces/${csv.ws}/records/${id}/decisions`, {
    data: {
      action: "edit",
      proposalVersion: d.record.version,
      fields: [...fields, { element: "TwnNm", index: 0, value: theirs }],
    },
    headers: { "x-csrf-token": await csrf(page), "idempotency-key": crypto.randomUUID() },
  });
  expect(other.status()).toBe(200);
  const [res] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().endsWith(`/records/${id}/decisions`) && r.request().method() === "POST",
    ),
    page.getByTestId("field-input-TwnNm-0").press("Control+Enter"),
  ]);
  expect(res.status()).toBe(409);
  const panel = page.getByTestId("record-conflict");
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId("conflict-row-TwnNm#0").getByTestId("conflict-mine")).toHaveText(
    `Mine ${RUN}`,
  );
  await expect(panel.getByTestId("conflict-row-TwnNm#0").getByTestId("conflict-latest")).toHaveText(
    theirs,
  );
  await expect(page.locator("#rd-conflict-title")).toBeFocused();
  for (const w of WIDTHS) {
    for (const th of THEMES) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.emulateMedia({ colorScheme: th, reducedMotion: "reduce" });
      await check(page, `conflict-${w}-${th}`);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId("conflict-load-latest").click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId("record-edit-strip")).toHaveCount(0);
  await expect(page.getByTestId("field-row-TwnNm-0").getByTestId("field-value")).toHaveText(theirs);
});

test("AC 6: [ ] e Esc Ctrl+Enter b by keyboard alone; focus returns to the grid row", async ({
  page,
}) => {
  await signIn(page);
  await page.goto(`/w/${csv.ws}/batches/${csv.batch}/review?country=IN`);
  const grid = page.getByTestId("review-grid");
  await expect(grid).toBeVisible({ timeout: 30_000 });
  const firstRow = page.locator('[data-testid^="review-row-"][data-row-index="0"]');
  await expect(firstRow).toBeVisible();
  await firstRow.focus();
  await page.keyboard.press("j");
  const rowId = async () =>
    page.evaluate(() =>
      (
        document.activeElement
          ?.closest('[data-testid^="review-row-"]')
          ?.getAttribute("data-testid") ?? ""
      ).replace("review-row-", ""),
    );
  const start = await rowId();
  expect(start).not.toBe("");
  await page.keyboard.press("e");
  await expect(page).toHaveURL(new RegExp(`/records/${start}\\?country=IN`));
  await expect(page.getByTestId("record-detail")).toBeVisible();
  await page.keyboard.press("]");
  await expect(page).not.toHaveURL(new RegExp(`/records/${start}`));
  const next = page.url().match(/records\/([0-9a-f-]{36})/)?.[1] ?? "";
  await expect(page.getByTestId("record-detail")).toBeVisible();
  await page.keyboard.press("[");
  await expect(page).toHaveURL(new RegExp(`/records/${start}\\?country=IN`));
  await expect(page.getByTestId("record-detail")).toBeVisible();
  await page.keyboard.press("]");
  await expect(page).toHaveURL(new RegExp(`/records/${next}`));
  await expect(page.getByTestId("record-detail")).toBeVisible();
  // e opens edit mode, Esc cancels it.
  await page.keyboard.press("e");
  await expect(page.getByTestId("record-edit-strip")).toBeVisible();
  await expect(page.locator('[data-testid^="field-input-"]').first()).toBeFocused();
  await check(page, "focus-edit-input");
  await page.keyboard.type("x");
  await page.keyboard.press("Enter"); // never saves
  await expect(page.getByTestId("record-edit-strip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("record-edit-strip")).toHaveCount(0);
  await expect(page.getByTestId("record-edit")).toBeFocused();
  await check(page, "focus-edit-button-after-esc");
  // e, change TwnNm by keyboard, Ctrl+Enter saves.
  await page.keyboard.press("e");
  const twn = page.getByTestId("field-input-TwnNm-0");
  await twn.focus();
  await page.keyboard.press("End");
  await page.keyboard.type(" K");
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`/records/${next}/decisions`)),
    page.keyboard.press("Control+Enter"),
  ]);
  expect(res.status()).toBe(200);
  await expect(page.getByTestId("record-edit-strip")).toHaveCount(0);
  // b goes back; focus lands on this record's row in the grid.
  await page.getByTestId("record-edit").focus();
  await page.keyboard.press("b");
  await expect(page).toHaveURL(/\/review\?country=IN/);
  await expect.poll(rowId, { timeout: 15_000 }).toBe(next);
});

test("AC 7, 9: view, edit, empty, loading, error and not-found states at 375/768/1440, light and dark, with axe", async ({
  page,
}) => {
  test.setTimeout(600_000);
  await signIn(page);
  const view = picked.JP ?? "";
  const states: { name: string; go: () => Promise<void> }[] = [
    {
      name: "view",
      go: async () => {
        await openRecord(page, csv, view);
        await page.locator('[data-testid^="field-row-"]').first().focus();
      },
    },
    {
      name: "view-empty-field",
      go: async () => {
        await openRecord(page, csv, picked.empty ?? "");
        await page.getByTestId("field-row-TwnNm-0").focus();
      },
    },
    {
      name: "edit",
      go: async () => {
        await openRecord(page, csv, picked.IN ?? "");
        await page.keyboard.press("e");
        await page
          .getByTestId("field-input-StrtNm-0")
          .fill(`${"Synthetic Long Street Name ".repeat(3)}Ends Here`.slice(0, 71));
      },
    },
    {
      name: "decided",
      go: async () => {
        const id = picked.DE ?? "";
        const d = await detail(page, csv, id);
        if (OPEN.includes(d.record.status)) {
          const ok = await page.request.post(
            `/api/v1/workspaces/${csv.ws}/records/${id}/decisions`,
            {
              data: { action: "approve", proposalVersion: d.record.version },
              headers: { "x-csrf-token": await csrf(page), "idempotency-key": crypto.randomUUID() },
            },
          );
          expect(ok.status()).toBe(200);
        }
        await openRecord(page, csv, id);
      },
    },
    {
      name: "not-found",
      go: async () => {
        await page.goto(recordUrl(csv, "00000000-0000-4000-8000-000000000000"));
        await expect(page.getByTestId("record-state-not-found")).toBeVisible();
      },
    },
    {
      name: "error",
      go: async () => {
        await page.route(`**/api/v1/workspaces/*/records/${view}`, (r) =>
          r.fulfill({
            status: 500,
            contentType: "application/problem+json",
            body: JSON.stringify({
              type: "about:blank",
              title: "Internal Server Error",
              status: 500,
              traceId: "0123456789abcdef",
            }),
          }),
        );
        await page.goto(recordUrl(csv, view));
        await expect(page.getByTestId("record-state-error")).toBeVisible();
        await page.unroute(`**/api/v1/workspaces/*/records/${view}`);
      },
    },
    {
      name: "loading",
      go: async () => {
        await page.route(`**/api/v1/workspaces/*/records/${view}`, () => {
          /* never answers */
        });
        await page.goto(recordUrl(csv, view));
        await expect(page.getByTestId("record-state-loading")).toBeVisible();
      },
    },
    {
      name: "empty-proposal",
      go: async () => {
        await page.route(`**/api/v1/workspaces/*/records/${view}`, async (r) => {
          const real = await r.fetch();
          const body = (await real.json()) as {
            proposal: { fields: unknown[]; findings: unknown[] } | null;
          };
          if (body.proposal) {
            body.proposal.fields = [];
            body.proposal.findings = [];
          }
          await r.fulfill({ response: real, json: body });
        });
        await page.goto(recordUrl(csv, view));
        await expect(page.getByTestId("record-detail")).toBeVisible();
      },
    },
  ];
  for (const s of states) {
    for (const w of WIDTHS) {
      for (const th of THEMES) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.emulateMedia({ colorScheme: th, reducedMotion: "reduce" });
        await s.go();
        await check(page, `${s.name}-${w}-${th}`);
        await page.unrouteAll({ behavior: "ignoreErrors" });
      }
    }
  }
});
