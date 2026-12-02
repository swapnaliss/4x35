import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commitParts, splitDuration } from "../src/features/accuracy/format";
import en from "../src/i18n/en.json";
import type { Accuracy } from "../src/lib/api";
import { accuracyResponse, committedReport } from "./accuracy-fixture";
import { LEGAL, ok, renderAt, stubFetch } from "./public-support";

// M3-07: `/accuracy` (docs/design/screens/accuracy.md). The success tests replay the committed
// report (`evals/reports/accuracy.json`, read from disk), so they follow the real figures.
afterEach(() => vi.unstubAllGlobals());

const A = en.accuracy;
const REF = A.reference.handLabelled;
const section = (id: string) => document.getElementById(id) as HTMLElement;
const never = () => new Promise<Response>(() => {});

async function show(body: Accuracy | (() => Promise<Response>)) {
  stubFetch(ok(LEGAL), typeof body === "function" ? body : ok(body));
  renderAt("/accuracy");
  await screen.findByRole("heading", { level: 1, name: A.page.title });
}

async function showReport(body: Accuracy = accuracyResponse()) {
  await show(body);
  await waitFor(() => expect(section("hand-labelled").getAttribute("aria-busy")).toBeNull());
  await within(section("hand-labelled")).findAllByRole("table");
}

describe("/accuracy success (the committed report)", () => {
  it("shows the report line: date, short SHA linked to GitHub, and the pack it was checked against", async () => {
    const report = committedReport();
    await showReport();
    const line = document.querySelector(`dl[aria-label="${A.meta.label}"]`) as HTMLElement;
    const link = within(line).getByRole("link", {
      name: `Commit ${report.commit.slice(0, 7)} on GitHub`,
    });
    expect(link.getAttribute("href")).toBe(
      `https://github.com/swapnaliss/4x35/commit/${report.commit}`,
    );
    expect(link.textContent).toBe(report.commit.slice(0, 7));
    expect(within(line).getByText(report.checkedAgainst[0] as string).tagName).toBe("CODE");
    expect(line.querySelector("time")?.getAttribute("dateTime")).toBe(report.commitDate);
    expect(document.title).toBe("Accuracy · 4x35");
  });

  it("a -dirty commit is plain text, never a GitHub link", async () => {
    const body = accuracyResponse();
    const report = body.report as ReturnType<typeof committedReport>;
    report.commit = `${report.commit}-dirty`;
    await showReport(body);
    expect(screen.queryByRole("link", { name: /on GitHub/ })).toBeNull();
    expect(screen.getAllByText(`${report.commit.slice(0, 7)}-dirty`).length).toBeGreaterThan(0);
    expect(commitParts("abc-dirty").linkable).toBe(false);
  });

  it("hand-labelled comes before synthetic, then AI-assisted; one h1, h2 per section", async () => {
    await showReport();
    const order = ["hand-labelled", "synthetic", "ai-assisted", "definitions", "report"];
    for (let i = 1; i < order.length; i++) {
      const before = section(order[i - 1] as string);
      const after = section(order[i] as string);
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(within(section("hand-labelled")).getByRole("heading", { level: 2 }).textContent).toBe(
      A.handLabelled.title,
    );
  });

  it("every country table has a caption, th scope=col headers and a th scope=row per country", async () => {
    const report = committedReport();
    await showReport();
    const sets = [
      ["hand-labelled", report.handLabelled],
      ["synthetic", report.synthetic],
    ] as const;
    let tables = 0;
    for (const [id, set] of sets) {
      const found = within(section(id)).getAllByRole("table");
      expect(found).toHaveLength(set.deterministic.forms.length);
      set.deterministic.forms.forEach((form, i) => {
        const table = found[i] as HTMLElement;
        const caption = document.getElementById(
          table.getAttribute("aria-labelledby") as string,
        )?.textContent;
        expect(caption).toContain(id === "synthetic" ? A.synthetic.title : A.handLabelled.title);
        const cols = table.querySelectorAll("thead th");
        expect(cols).toHaveLength(7);
        for (const th of cols) expect(th.getAttribute("scope")).toBe("col");
        const rows = table.querySelectorAll('tbody th[scope="row"]');
        expect(rows).toHaveLength(form.countries.length);
        tables++;
      });
    }
    expect(tables).toBe(3);
  });

  it("the hand-labelled reference label is in every hand-labelled caption and summary label", async () => {
    await showReport();
    const hl = section("hand-labelled");
    for (const table of within(hl).getAllByRole("table")) {
      expect(table.getAttribute("aria-labelledby")).toBeTruthy();
      const caption = document.getElementById(table.getAttribute("aria-labelledby") as string);
      expect(caption?.textContent).toContain(`Reference: ${REF}.`);
    }
    for (const list of within(hl).getAllByRole("list")) {
      const labelledBy = list.getAttribute("aria-labelledby");
      if (labelledBy)
        expect(document.getElementById(labelledBy)?.textContent).toContain(`Reference: ${REF}.`);
    }
    const summaries = hl.querySelectorAll("dl[aria-label]");
    expect(summaries).toHaveLength(2);
    for (const dl of summaries) expect(dl.getAttribute("aria-label")).toContain(REF);
    expect(hl.textContent).toContain(`${A.reference.term} ${REF}`);
    expect(hl.textContent).toContain("Claude Opus 5.5 drafted the 211 reference labels");
    expect(hl.textContent).toContain("reviewed a sample of 20 records");
    // The synthetic set names its own reference, never the hand-labelled one.
    expect(section("synthetic").textContent).not.toContain(REF);
    expect(section("synthetic").textContent).toContain(A.reference.generatorDetail);
  });

  it("the words of the reference label live in exactly one i18n key", () => {
    const leaves: string[] = [];
    const walk = (o: unknown, path: string) => {
      if (typeof o === "string") {
        if (o.includes(REF)) leaves.push(path);
      } else if (o && typeof o === "object")
        for (const [k, v] of Object.entries(o)) walk(v, path ? `${path}.${k}` : k);
    };
    walk(en, "");
    expect(leaves).toEqual(["accuracy.reference.handLabelled"]);
    const src = join(import.meta.dirname, "..", "src");
    const files = (d: string): string[] =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : [],
      );
    for (const f of files(src)) expect(readFileSync(f, "utf8")).not.toContain(REF);
  });

  it("shows the summary with n and counts: percentage then 'count of of'", async () => {
    const report = committedReport();
    const total = report.handLabelled.deterministic.forms[0]?.total;
    await showReport();
    const dl = section("hand-labelled").querySelector("dl[aria-label]") as HTMLElement;
    expect(dl.getAttribute("aria-label")).toBe(
      `Hand-labelled set, Structured form, all countries together. Reference: ${REF}.`,
    );
    const text = dl.textContent ?? "";
    expect(text).toContain(`${A.metric.n}${total?.n}`);
    expect(text).toContain(
      `${total?.fieldExact.pct?.toFixed(1)}%${total?.fieldExact.count} of ${total?.fieldExact.of.toLocaleString("en")} fields`,
    );
    expect(text).toContain(
      `${total?.autoApprovable.pct?.toFixed(1)}%${total?.autoApprovable.count} of ${total?.autoApprovable.of} addresses`,
    );
  });

  it("a rate with no cases says so, with '0 of 0'", async () => {
    const report = committedReport();
    const row = report.handLabelled.deterministic.forms[0]?.countries.find(
      (c) => c.autoApprovablePrecision.of === 0,
    );
    expect(row).toBeDefined();
    await showReport();
    const tr = section("hand-labelled").querySelector(
      `tr[data-country="${row?.country}"]`,
    ) as HTMLElement;
    expect(tr.textContent).toContain(`${A.rate.noCases}0 of 0 addresses`);
  });

  it("GB, NL and CA carry the partial-postcode note; no other country does", async () => {
    const report = committedReport();
    const noted = report.handLabelled.deterministic.forms[0]?.countries
      .filter((c) => c.notes.includes("partial-postcode"))
      .map((c) => c.country)
      .sort();
    expect(noted).toEqual(["CA", "GB", "NL"]);
    await showReport();
    for (const tr of section("hand-labelled").querySelectorAll("tbody tr")) {
      const code = tr.getAttribute("data-country") as string;
      expect(tr.textContent?.includes(A.note.partialPostcode), code).toBe(
        noted?.includes(code) ?? false,
      );
    }
  });

  it("small samples carry the tag with its accessible text; larger samples do not", async () => {
    const report = committedReport();
    const form = report.handLabelled.deterministic.forms[0];
    await showReport();
    const table = within(section("hand-labelled")).getAllByRole("table")[0] as HTMLElement;
    const name = `Small sample: fewer than ${report.smallSampleBelow} addresses`;
    for (const c of form?.countries ?? []) {
      const tr = table.querySelector(`tr[data-country="${c.country}"]`) as HTMLElement;
      expect(tr.textContent?.includes(name), c.country).toBe(c.smallSample);
    }
    expect(form?.countries.some((c) => c.smallSample)).toBe(true);
  });

  it("rows are sorted by localised country name", async () => {
    await showReport();
    const table = within(section("synthetic")).getByRole("table");
    const names = [...table.querySelectorAll('tbody th[scope="row"]')].map(
      (th) => th.querySelector("span span")?.textContent ?? "",
    );
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
    expect(names).toContain("United Kingdom");
  });

  it("hybrid lists the fields it does not score yet", async () => {
    await showReport();
    const hybrid = section("hand-labelled").querySelector('[data-form="hybrid"]') as HTMLElement;
    expect(within(hybrid).getByRole("heading", { level: 3 }).textContent).toBe(A.form.hybrid);
    expect(hybrid.textContent).toContain(
      "Not scored yet: AdrLine. These fields are left out of every figure for this form.",
    );
  });

  it("the AI-assisted block says 'Not measured here' for both sets and shows no figures", async () => {
    await showReport();
    const ai = section("ai-assisted");
    const notes = within(ai).getAllByRole("note");
    expect(notes).toHaveLength(2);
    for (const n of notes) expect(n.textContent).toContain(A.llm.notMeasured);
    expect(
      within(ai).getByRole("heading", { level: 3, name: A.llm.handLabelledTitle }),
    ).toBeTruthy();
    expect(within(ai).getByRole("heading", { level: 3, name: A.llm.syntheticTitle })).toBeTruthy();
    expect(within(ai).queryAllByRole("table")).toHaveLength(0);
    expect(ai.textContent).not.toMatch(/\d%|\d+ of \d+/);
  });

  it("key facts: pipeline off/off, invented 0 and 0, time to clear not yet measured", async () => {
    await showReport();
    const facts = document.querySelector(`dl[aria-label="${A.facts.label}"]`);
    const text = facts?.textContent ?? "";
    expect(text).toContain(A.pipeline.rules);
    expect(text).toContain(A.pipeline.datasetOff);
    expect(text).toContain(A.pipeline.llmOff);
    expect(text).toContain("0 in the hand-labelled set and 0 in the synthetic set.");
    expect(text).toContain(A.facts.timeNotMeasured);
  });

  it("time to clear 500 rows shows a number only when measured", async () => {
    await showReport({ ...accuracyResponse(), timeToClear500Rows: { seconds: 125.9 } });
    const facts = document.querySelector(`dl[aria-label="${A.facts.label}"]`);
    expect(facts?.textContent).toContain("2 min 5 s, measured by the load test in the repository");
    expect(facts?.textContent).not.toContain(A.facts.timeNotMeasured);
    expect(splitDuration(42.7)).toEqual({ minutes: 0, seconds: 42 });
  });

  it("time below a minute is in seconds", async () => {
    await showReport({ ...accuracyResponse(), timeToClear500Rows: { seconds: 42.7 } });
    const facts = document.querySelector(`dl[aria-label="${A.facts.label}"]`);
    expect(facts?.textContent).toContain("42 s, measured by the load test in the repository");
  });

  it("about this report: full SHA, transform table, rule, threshold, format 1", async () => {
    const report = committedReport();
    await showReport();
    const about = section("report");
    expect(about.textContent).toContain(report.commit);
    expect(about.textContent).toContain(report.transformTable);
    expect(about.textContent).toContain(report.autoApprovableRule);
    expect(report.threshold).toBe(0.8);
    expect(about.textContent).toContain("0.8");
    expect(about.textContent).not.toContain(A.report.thresholdNone);
    expect(about.textContent).toContain("Version 1");
  });

  it("about this report: a report with no threshold says so", async () => {
    await showReport({
      ...accuracyResponse(),
      report: { ...committedReport(), threshold: null },
    });
    expect(section("report").textContent).toContain(A.report.thresholdNone);
  });

  it("never claims what a bank will do", async () => {
    await showReport();
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/will (accept|reject)/i);
    expect(text).not.toMatch(/\b(compliant|certified)\b/i);
    expect(text).toContain("core-minimal@0.1.0");
  });

  it("the footer links to Accuracy as the current page", async () => {
    await showReport();
    const nav = screen.getByRole("navigation", { name: en.publicPage.footer.label });
    const link = within(nav).getByRole("link", { name: en.appShell.footer.accuracy });
    expect(link.getAttribute("href")).toBe("/accuracy");
    expect(link.getAttribute("aria-current")).toBe("page");
  });
});

describe("/accuracy states", () => {
  it("loading: a visible caption and aria-busy on the sections and key facts", async () => {
    await show(never);
    expect(within(section("hand-labelled")).getByText(A.loading)).toBeTruthy();
    for (const id of ["hand-labelled", "synthetic", "ai-assisted"])
      expect(section(id).getAttribute("aria-busy")).toBe("true");
    expect(document.querySelectorAll('[aria-busy="true"]').length).toBe(4);
    expect(screen.queryAllByRole("table")).toHaveLength(0);
    expect(within(section("definitions")).getByText(A.definitions.fieldExact)).toBeTruthy();
  });

  it("empty: no report yet, no figures, definitions still there", async () => {
    await show({ report: null, timeToClear500Rows: null });
    await screen.findByRole("heading", { name: A.empty.title });
    expect(screen.getByText(A.empty.body)).toBeTruthy();
    expect(screen.queryAllByRole("table")).toHaveLength(0);
    expect(section("hand-labelled")).toBeNull();
    expect(section("definitions")).not.toBeNull();
    expect(document.querySelector(`dl[aria-label="${A.facts.label}"]`)).toBeNull();
    const toc = screen.getAllByRole("navigation", { name: en.publicPage.onThisPage })[0];
    expect(
      within(toc as HTMLElement)
        .getAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual([A.definitions.title]);
  });

  it("empty with a measured time still shows the time", async () => {
    await show({ report: null, timeToClear500Rows: { seconds: 30 } });
    await screen.findByRole("heading", { name: A.empty.title });
    const facts = document.querySelector(`dl[aria-label="${A.facts.label}"]`);
    expect(facts?.textContent).toContain("30 s, measured by the load test in the repository");
  });

  it("error (5xx problem+json): title, lead, status, trace id and Try again; definitions stay", async () => {
    await show(async () =>
      Response.json(
        { title: "Bad Gateway", status: 502, instance: "trace-123" },
        { status: 502, headers: { "content-type": "application/problem+json" } },
      ),
    );
    await screen.findByRole("heading", { name: A.error.title });
    expect(screen.getByText(A.error.body)).toBeTruthy();
    expect(screen.getByText("Error 502")).toBeTruthy();
    expect(screen.getByText("trace-123")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Try again/ })).toBeTruthy();
    expect(section("hand-labelled")).toBeNull();
    expect(section("definitions")).not.toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("error (network): the error state, and after a successful retry focus moves to section 1", async () => {
    let fail = true;
    await show(async () => {
      if (fail) throw new TypeError("Failed to fetch");
      return Response.json(accuracyResponse());
    });
    await screen.findByRole("heading", { name: A.error.title });
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    await within(section("hand-labelled") ?? document.body).findAllByRole("table");
    await waitFor(() => expect(document.activeElement?.id).toBe("hand-labelled-h"));
  });

  it("unsupported format: says so, shows no figures and no retry", async () => {
    await show({ report: { schemaVersion: 2 }, timeToClear500Rows: null });
    await screen.findByRole("heading", { name: A.error.unsupportedTitle });
    expect(
      screen.getByText(
        "This page cannot read report format 2. Reload the page to get the latest version of 4x35.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Try again/ })).toBeNull();
    expect(screen.queryAllByRole("table")).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/\d%/);
  });

  it("unknown ids show raw, and the rest of the block renders", async () => {
    const body = accuracyResponse();
    const report = body.report as ReturnType<typeof committedReport>;
    const form = report.handLabelled.deterministic.forms[0];
    if (form?.countries[0]) form.countries[0].notes = ["odd-note"];
    report.synthetic.reference.kind = "owner-labelled";
    report.pipeline.dataset = "partial";
    await showReport(body);
    expect(section("hand-labelled").textContent).toContain("Note: odd-note");
    expect(section("synthetic").textContent).toContain("Reference: owner-labelled");
    expect(within(section("synthetic")).getByRole("table")).toBeTruthy();
    const facts = document.querySelector(`dl[aria-label="${A.facts.label}"]`);
    expect(within(facts as HTMLElement).getByText("partial").tagName).toBe("CODE");
  });
});
