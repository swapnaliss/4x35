// Column mapping end to end on the local stack (M2-05 AC 5, 6, 7; docs/design/screens/
// upload-and-mapping.md "Column mapping"):
//   - keyboard only: upload a CSV, accept the suggested inputs, pick a pack and a target form,
//     confirm, and reach batch status
//   - the screen's states (ready, low-confidence guesses, XLSX sheet picker, loading, empty, error,
//     a confirm error) at 375 / 768 / 1440 in light and dark, each with an axe scan (no WCAG 2.2 A/AA
//     violation) and no sideways scroll. Screenshots and axe JSON go to .review/M2-05/ (gitignored).
// Every file is synthetic (fixtures/ingest/mapping/, fixtures/ingest/xlsx/).
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { e2eWorkspace, resetLimits, signIn } from "./helpers";

test.skip(!!process.env.E2E_BASE_URL, "the mapping states run against the local stack only");
test.beforeEach(resetLimits);
// One worker for the whole file: the per-user upload (10/min) and sign-in limits must not decide it.
test.describe.configure({ mode: "serial" });

const REPO = join(import.meta.dirname, "..", "..", "..");
const OUT = join(REPO, ".review", "M2-05");
mkdirSync(OUT, { recursive: true });
const FIXTURES = join(REPO, "fixtures", "ingest");
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** A synthetic supplier list, unique per call so it never dedups against another run's upload. */
function syntheticList(): Buffer {
  const tag = randomBytes(4).toString("hex");
  return Buffer.from(
    [
      "Supplier,Street address,Address 2,Postcode,City,Country",
      `Example Supplier ${tag} Ltd,1 Sample Road,Unit 4,TE1 1AA,Testville,GB`,
      `Muster Werkzeug ${tag} GmbH,Beispielweg 12,,80331,München,DE`,
      `Exemple Outils ${tag} SARL,12 rue de l'Exemple,Bâtiment B,75004,Paris,FR`,
    ].join("\n"),
  );
}

async function csrf(page: Page): Promise<string> {
  return ((await (await page.request.get("/api/v1/me")).json()) as { csrfToken: string }).csrfToken;
}

/** Uploads a file for review through the API (the screen's own path is the keyboard test). */
async function uploadForReview(
  page: Page,
  ws: string,
  name: string,
  buffer: Buffer,
  form = "hybrid",
): Promise<string> {
  const res = await page.request.post(`/api/v1/workspaces/${ws}/batches`, {
    multipart: {
      file: { name, mimeType: "application/octet-stream", buffer },
      form,
      mapping: "review",
    },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 201]).toContain(res.status());
  return ((await res.json()) as { batch: { id: string } }).batch.id;
}

async function check(page: Page, name: string, fullPage = true): Promise<void> {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage });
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

/** Presses Tab until `target` (or an element inside it) has focus. */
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

test("AC 5 keyboard: upload a CSV, accept the suggestions, pick a pack and a form, confirm, reach batch status", async ({
  page,
}) => {
  await signIn(page);
  const ws = await e2eWorkspace(page);
  await page.goto(`/w/${ws}`);
  await expect(page.getByRole("heading", { level: 1, name: "Batches" })).toBeFocused();

  // Upload panel: Tab to "Choose a file", Space opens the system chooser.
  const choose = page.getByRole("button", { name: "Choose a file" });
  await tabTo(page, choose);
  const chooser = page.waitForEvent("filechooser", { timeout: 10_000 });
  await page.keyboard.press("Space");
  await (await chooser).setFiles({
    name: "suppliers.csv",
    mimeType: "text/csv",
    buffer: syntheticList(),
  });
  await tabTo(page, page.getByRole("button", { name: "Upload and check" }));
  await page.keyboard.press("Enter");

  // The mapping screen: focus on its h1; the suggestions are accepted as they are.
  await expect(page).toHaveURL(/\/batches\/[0-9a-f-]{36}\/mapping$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Map columns" })).toBeFocused();
  await expect(page.getByTestId("mapping-role-0")).toContainText("Name");
  await expect(page.getByTestId("mapping-role-1")).toContainText("Address line 1");
  await expect(page.getByTestId("mapping-role-3")).toContainText("Postcode");
  await expect(page.getByTestId("mapping-role-4")).toContainText("Town");
  await expect(page.getByTestId("mapping-role-5")).toContainText("Country");

  // Pack: Tab to the Select, open it with Space, move to the rule pack, Enter.
  const pack = page.getByTestId("mapping-pack").getByRole("combobox");
  await tabTo(page, pack);
  await page.keyboard.press("Space");
  await expect(page.getByRole("option", { name: /cbpr-plus-generic@1\.1\.0/ })).toBeVisible();
  // Radix focuses the chosen option once the list is open; then Arrow Down moves to the rule pack.
  await expect(page.getByRole("option", { name: /core-minimal@0\.1\.0/ })).toBeFocused();
  // Packs are listed by reference, so bank packs (M2-08, M2-09) can sit before the generic one.
  const generic = page.getByRole("option", { name: /cbpr-plus-generic@1\.1\.0/ });
  const published = await page.getByRole("option").count();
  for (let i = 1; i < published; i++) {
    await page.keyboard.press("ArrowDown");
    if (await generic.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(generic).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(pack).toContainText("cbpr-plus-generic@1.1.0");

  // Target form: Tab into the radio group (Hybrid is checked), Arrow Up selects Structured.
  await tabTo(page, page.getByTestId("mapping-form"));
  await expect(page.getByRole("radio", { name: /Hybrid/ })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("radio", { name: /Structured/ })).toBeChecked();

  // Confirm with the primary button (Ctrl+Enter is tested in the states run).
  const confirm = page.getByTestId("mapping-confirm");
  await expect(confirm).toHaveText("Check 3 records against cbpr-plus-generic@1.1.0");
  await tabTo(page, confirm);
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(/\/batches\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Batch status" })).toBeFocused();
  const batchId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const status = (await (
    await page.request.get(`/api/v1/workspaces/${ws}/batches/${batchId}/status`)
  ).json()) as { batch: { mapping: string; pack: { id: string }; form: string } };
  expect(status.batch).toMatchObject({
    mapping: "confirmed",
    pack: { id: "cbpr-plus-generic" },
    form: "structured",
  });
  console.log(`AC 5: keyboard only → batch ${batchId.slice(0, 8)} confirmed, status page reached`);
});

interface States {
  ws: string;
  german: string;
  unnamed: string;
  xlsx: string;
  /** A list whose map was confirmed (read-only screen). */
  confirmed: string;
  /** A pain.001 payment file (mapping fixed by the format). */
  payment: string;
}
let states: States | undefined;

async function setup(page: Page): Promise<States> {
  await signIn(page);
  if (states) return states;
  const ws = await e2eWorkspace(page);
  const read = (rel: string) => readFileSync(join(FIXTURES, rel));
  // Structured form: the keyboard test and other runs upload for Hybrid.
  states = {
    ws,
    german: await uploadForReview(
      page,
      ws,
      "german-headers.csv",
      read("mapping/german-headers.csv"),
      "structured",
    ),
    unnamed: await uploadForReview(
      page,
      ws,
      "unnamed-address.csv",
      read("mapping/unnamed-address.csv"),
      "structured",
    ),
    xlsx: await uploadForReview(
      page,
      ws,
      "two-sheet.xlsx",
      read("xlsx/two-sheet.xlsx"),
      "structured",
    ),
    confirmed: await uploadForReview(
      page,
      ws,
      "unnamed-address.csv",
      read("mapping/unnamed-address.csv"),
      "hybrid",
    ),
    payment: await uploadPayment(page, ws, read("pain001/pain.001.001.09-default-lf-spaces.xml")),
  };
  // Confirm the read-only one (a rerun finds it confirmed already: 409, fine).
  const put = await page.request.put(
    `/api/v1/workspaces/${ws}/batches/${states.confirmed}/mapping`,
    {
      data: {
        columns: [
          { column: 0, role: "name" },
          { column: 1, role: "addressLine1" },
          { column: 2, role: "addressLine2" },
          { column: 3, role: "addressLine3" },
          { column: 4, role: "addressLine4" },
          { column: 5, role: "country" },
        ],
        pack: { id: "core-minimal", version: "0.1.0" },
        form: "hybrid",
      },
      headers: { "x-csrf-token": await csrf(page) },
    },
  );
  expect([200, 409]).toContain(put.status());
  return states;
}

async function uploadPayment(page: Page, ws: string, buffer: Buffer): Promise<string> {
  const res = await page.request.post(`/api/v1/workspaces/${ws}/batches`, {
    multipart: { file: { name: "payments.xml", mimeType: "application/xml", buffer } },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 201]).toContain(res.status());
  return ((await res.json()) as { batch: { id: string } }).batch.id;
}

/** Answers the next mapping PUT of `batch` with `status` and `body` (the screen's error paths). */
async function answerPut(page: Page, batch: string, status: number, body: object): Promise<void> {
  await page.route(`**/api/v1/workspaces/*/batches/${batch}/mapping`, (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({
          status,
          contentType: "application/problem+json",
          body: JSON.stringify(body),
        })
      : route.continue(),
  );
}

// One worker, in order: the per-user upload (10/min) and sign-in limits must not decide the run.
test.describe("mapping states", () => {
  test.describe.configure({ mode: "serial" });
  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      test(`AC 6, 7 mapping states @ ${width} ${theme}: screenshots, axe, reflow`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        const s = await setup(page);
        const at = (state: string) => `mapping-${state}-${width}-${theme}`;
        const url = (id: string) => `/w/${s.ws}/batches/${id}/mapping`;

        // Ready: German headers, every column matched by name.
        await page.goto(url(s.german));
        await expect(page.getByTestId("mapping-confirm")).toBeVisible();
        await expect(page.getByTestId("mapping-role-1")).toContainText("Street");
        await check(page, at("ready"));

        // Low-confidence guesses: four unnamed columns placed by position.
        await page.goto(url(s.unnamed));
        await expect(page.getByText("Column 2 (no name)").first()).toBeVisible();
        await expect(page.getByText("Check this mapping").first()).toBeVisible();
        await check(page, at("low-confidence"));

        // XLSX: the sheet picker.
        await page.goto(url(s.xlsx));
        await expect(page.getByRole("combobox", { name: "Sheet" })).toContainText("Suppliers");
        await check(page, at("xlsx-sheet"));

        // Confirm error: address line 1 set to "Not read" from the keyboard (lines 2 to 4 are left
        // with a gap), then Ctrl+Enter.
        await page.goto(url(s.unnamed));
        await expect(page.getByTestId("mapping-confirm")).toBeVisible();
        const line1 = page.getByTestId("mapping-role-1").getByRole("combobox");
        await line1.focus();
        await page.keyboard.press("Enter");
        await expect(page.getByRole("option", { name: "Not read" })).toBeVisible();
        await expect(page.getByRole("option", { name: "Address line 1" })).toBeFocused();
        await page.keyboard.press("End");
        await expect(page.getByRole("option", { name: "Not read" })).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(line1).toContainText("Not read");
        await page.keyboard.press("Control+Enter");
        await expect(page.getByRole("alert")).toContainText(
          "Number the address lines from 1 without a gap.",
        );
        await check(page, at("confirm-error"));

        // Loading: the mapping request held.
        let release: () => void = () => {};
        const held = new Promise<void>((r) => {
          release = r;
        });
        await page.route(`**/api/v1/workspaces/*/batches/${s.german}/mapping`, async (route) => {
          await held;
          await route.continue().catch(() => undefined);
        });
        await page.goto(url(s.german));
        await expect(page.getByText("Matching columns")).toBeVisible();
        await check(page, at("loading"));
        release();
        await expect(page.getByTestId("mapping-confirm")).toBeVisible();
        await page.unroute(`**/api/v1/workspaces/*/batches/${s.german}/mapping`);

        // Empty: a file with no columns (the answer rewritten).
        await page.route(`**/api/v1/workspaces/*/batches/${s.german}/mapping`, async (route) => {
          const res = await route.fetch();
          const body = (await res.json()) as Record<string, unknown>;
          await route.fulfill({
            response: res,
            json: { ...body, columns: [], sampleRows: [], suggestions: [] },
          });
        });
        await page.goto(url(s.german));
        await expect(page.getByRole("heading", { name: "No columns found" })).toBeVisible();
        await check(page, at("empty"));
        await page.unroute(`**/api/v1/workspaces/*/batches/${s.german}/mapping`);

        // Error: the API fails.
        await page.route(`**/api/v1/workspaces/*/batches/${s.german}/mapping`, (route) =>
          route.fulfill({
            status: 500,
            contentType: "application/problem+json",
            body: JSON.stringify({
              type: "about:blank",
              title: "Internal Server Error",
              status: 500,
              instance: "req-synthetic-0001",
            }),
          }),
        );
        await page.goto(url(s.german));
        await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
        await check(page, at("error"));
        await page.unroute(`**/api/v1/workspaces/*/batches/${s.german}/mapping`);
      });
    }
  }
});

// The spec's other states (read-only, payment file, confirm 409/422, GET 422, a form the pack does
// not allow, the pack list open), same widths and themes, same checks.
test.describe("mapping more states", () => {
  test.describe.configure({ mode: "serial" });
  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      test(`AC 6, 7 mapping more states @ ${width} ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        const s = await setup(page);
        const at = (state: string) => `mapping-${state}-${width}-${theme}`;
        const url = (id: string) => `/w/${s.ws}/batches/${id}/mapping`;
        const api = (id: string) => `**/api/v1/workspaces/*/batches/${id}/mapping`;

        // Read-only: a confirmed list, then a payment file.
        await page.goto(url(s.confirmed));
        await expect(page.getByText("These columns were confirmed.")).toBeVisible();
        await check(page, at("read-only"));
        await page.goto(url(s.payment));
        await expect(
          page.getByRole("heading", { level: 1, name: "How this file is read" }),
        ).toBeVisible();
        await expect(page.getByText(/Nothing to confirm here/)).toBeVisible();
        await check(page, at("payment-file"));

        // The pack list open.
        await page.goto(url(s.german));
        const packTrigger = page.getByTestId("mapping-pack").getByRole("combobox");
        await expect(packTrigger).toBeVisible();
        await packTrigger.focus();
        await page.keyboard.press("Space");
        await expect(page.getByRole("listbox")).toBeVisible();
        await expect(
          page.getByRole("option", { name: /Effective from: not set/ }).first(),
        ).toBeVisible();
        // Viewport only: a full-page capture resizes the window, and Radix closes the list on resize.
        // With the list open, Radix hides the rest of the page (`aria-hidden`) and keeps focus in the
        // list; axe cannot see the focus trap and reports the hidden links as `aria-hidden-focus`.
        // That one rule is excluded for this state only, and the trap is proved from the keyboard
        // below: Tab and Shift+Tab never put focus on a hidden element, and Esc returns it to the
        // trigger. Every other WCAG 2.2 A/AA rule is asserted.
        await page.screenshot({ path: join(OUT, `${at("pack-open")}.png`) });
        const open = await new AxeBuilder({ page })
          .withTags(WCAG_TAGS)
          .disableRules(["aria-hidden-focus"])
          .analyze();
        writeFileSync(join(OUT, `${at("pack-open")}.axe.json`), JSON.stringify(open, null, 2));
        expect(open.violations.map((v) => v.id)).toEqual([]);
        for (const key of ["Tab", "Shift+Tab"]) {
          await page.keyboard.press(key);
          const onHidden = await page.evaluate(
            () => document.activeElement?.closest('[aria-hidden="true"]') !== null,
          );
          expect(onHidden, `${key} with the list open reached a hidden element`).toBe(false);
          if (!(await page.getByRole("listbox").isVisible())) break;
        }
        if (await page.getByRole("listbox").isVisible()) await page.keyboard.press("Escape");
        await expect(page.getByRole("listbox")).toBeHidden();
        await packTrigger.focus();
        await page.keyboard.press("Space");
        await expect(page.getByRole("listbox")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(packTrigger).toBeFocused();

        // Confirm answers: duplicate 409, not awaiting 409, form 422.
        const cases: [string, number, object, string | RegExp][] = [
          [
            "confirm-duplicate",
            409,
            { type: "about:blank", title: "Conflict", status: 409, detail: "x", batchId: s.german },
            "already checked against the same pack",
          ],
          [
            "confirm-not-awaiting",
            409,
            { type: "about:blank", title: "Conflict", status: 409, detail: "x" },
            "no longer waiting for its columns",
          ],
          [
            "confirm-form",
            422,
            {
              type: "about:blank",
              title: "Unprocessable Content",
              status: 422,
              detail: "x",
              reason: "mapping.form_not_allowed",
            },
            "does not allow the chosen target form",
          ],
        ];
        for (const [name, status, body, text] of cases) {
          await answerPut(page, s.german, status, body);
          await page.goto(url(s.german));
          await page.getByTestId("mapping-confirm").click();
          await expect(page.getByRole("alert")).toContainText(text);
          await expect(page.getByRole("alert").locator("..")).toBeFocused();
          await check(page, at(name));
          await page.unroute(api(s.german));
        }

        // GET 422: a sheet without a header row; the Sheet Select stays usable.
        await page.goto(url(s.xlsx));
        await page.getByRole("combobox", { name: "Sheet" }).click();
        await page.getByRole("option", { name: "Summary" }).click();
        await expect(page.getByRole("alert")).toContainText("This sheet has no header row");
        await expect(page.getByRole("combobox", { name: "Sheet" })).toBeVisible();
        await check(page, at("sheet-unreadable"));

        // A form the pack does not allow (a synthetic structured-only pack in the answer).
        await page.route(api(s.german), async (route) => {
          if (route.request().method() !== "GET") return route.continue();
          const res = await route.fetch();
          const body = (await res.json()) as { batch: Record<string, unknown>; packs: unknown[] };
          const only = {
            id: "structured-only",
            version: "0.0.1",
            ref: "structured-only@0.0.1",
            title: "Synthetic test pack: structured addresses only",
            effectiveFrom: "2027-02-01",
            sources: [],
            messageVersions: [{ version: "pain.001.001.09", forms: ["structured"] }],
            forms: ["structured"],
          };
          await route.fulfill({
            response: res,
            json: {
              ...body,
              batch: {
                ...body.batch,
                pack: { id: only.id, version: only.version },
                form: "structured",
              },
              packs: [only, ...body.packs],
            },
          });
        });
        await page.goto(url(s.german));
        await expect(page.getByText("Not allowed by this pack")).toBeVisible();
        await expect(page.getByRole("radio", { name: /Hybrid/ })).toBeDisabled();
        await check(page, at("form-not-allowed"));
        await page.unroute(api(s.german));
      });
    }
  }
});
