import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import en from "../src/i18n/en.json";
import { sandboxSentence } from "../src/routes/privacy";
import { LEGAL, ok, renderAt, stubFetch } from "./public-support";

// M3-12: `/privacy`. AC 2 (P-RET-COPY): the retention number and the sandbox exemption come from
// `GET /api/v1/legal` (the purge's constants), never from the page. AC 4: no session, loading and
// error states, i18n keys only. AC 5: no bank-acceptance or Swift-date wording.
afterEach(() => vi.unstubAllGlobals());

const retention = () => document.getElementById("retention") as HTMLElement;

describe("/privacy", () => {
  it("renders without a session: the page never calls /api/v1/me", async () => {
    const fetch = stubFetch(ok(LEGAL));
    renderAt("/privacy");
    expect(await screen.findByRole("heading", { level: 1, name: "Privacy" })).toBeTruthy();
    await screen.findByText(/deleted by a daily clean-up 30 days after upload/);
    expect(fetch.mock.calls.map((c) => String(c[0]))).not.toContain("/api/v1/me");
    expect(screen.getByRole("note").textContent).toContain(en.privacy.synthetic.title);
  });

  it("states the server's retention days and sandbox date, not literals of its own", async () => {
    stubFetch(
      ok({
        ...LEGAL,
        retention: { ...LEGAL.retention, days: 45, sandboxProtectedUntil: "2099-03-02T00:00:00Z" },
      }),
    );
    renderAt("/privacy");
    await screen.findByText(/deleted by a daily clean-up 45 days after upload/);
    const text = retention().textContent ?? "";
    expect(text).not.toMatch(/\b30 days after upload/);
    // Exclusive instant 2 Mar 2099 00:00Z: the last protected day is 1 Mar 2099.
    expect(text).toMatch(/until the end of Mar 1, 2099 \(UTC\)/);
  });

  it("the recorded sandbox instant 2027-01-30T00:00Z reads as the end of 29 Jan 2027", () => {
    const before = sandboxSentence(LEGAL.retention, new Date("2026-12-01T00:00:00Z"));
    expect(before).toEqual({ key: "privacy.retention.sandbox", date: "Jan 29, 2027" });
    const after = sandboxSentence(LEGAL.retention, new Date("2027-01-30T00:00:00Z"));
    expect(after?.key).toBe("privacy.retention.sandboxEnded");
    expect(sandboxSentence({ ...LEGAL.retention, sandboxProtectedUntil: "" }, new Date())).toBe(
      null,
    );
  });

  it("loading: only the retention facts wait, with a caption and aria-busy", async () => {
    stubFetch(() => new Promise<Response>(() => {}));
    renderAt("/privacy");
    await screen.findByText(en.privacy.retention.loading);
    expect(retention().getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText(en.privacy.hosting.body)).toBeTruthy();
    expect(retention().textContent).not.toMatch(/days after upload/);
  });

  it("error: an inline ErrorState, never a fallback number; Try again recovers", async () => {
    let fail = true;
    stubFetch(async () =>
      fail
        ? Response.json({ title: "Service Unavailable", status: 503 }, { status: 503 })
        : Response.json(LEGAL),
    );
    renderAt("/privacy");
    await screen.findByRole("heading", { level: 1 });
    await within(retention()).findByText(en.privacy.retention.errorTitle);
    expect(retention().textContent).not.toMatch(/\d+ days after upload/);
    expect(screen.getByText(en.privacy.retention.locked)).toBeTruthy();
    fail = false;
    fireEvent.click(within(retention()).getByRole("button", { name: /Try again/ }));
    await within(retention()).findByText(/30 days after upload/);
    await waitFor(() => expect(document.activeElement?.id).toBe("retention-h"));
  });

  it("links to both public pages from its footer, marking the current one", async () => {
    stubFetch(ok(LEGAL));
    renderAt("/privacy");
    const nav = await screen.findByRole("navigation", { name: en.publicPage.footer.label });
    expect(within(nav).getByRole("link", { name: "Privacy" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(within(nav).getByRole("link", { name: "Attributions" }).getAttribute("href")).toBe(
      "/attributions",
    );
  });
});

describe("the static retention lines elsewhere (BL-01 7300838810)", () => {
  // The footer and sign-in say the period in fixed copy; the recorded response is tied to the live
  // endpoint (apps/server/test/legal.test.ts), so a change to RETENTION_DAYS fails here.
  it("state the same number of days as the purge's constant", () => {
    const days = `after ${LEGAL.retention.days} days`;
    expect(en.appShell.footer.retention).toContain(days);
    expect(en.signIn.page.retention).toContain(days);
  });
});

describe("copy of the public pages (AC 5)", () => {
  const strings = JSON.stringify([en.privacy, en.attributions, en.publicPage]);
  it("never says a bank will accept or reject anything", () => {
    expect(strings).not.toMatch(/will (accept|reject)/i);
    expect(strings).not.toMatch(/bank (accepts|rejects)/i);
  });
  it("presents no Swift cutover date as set", () => {
    const leaves = (o: object): string[] =>
      Object.values(o).flatMap((v) => (typeof v === "string" ? [v] : leaves(v as object)));
    const swift = leaves([en.privacy, en.attributions]).filter((s) => /swift|cutover/i.test(s));
    expect(swift.length).toBeGreaterThan(0);
    for (const s of swift) expect(s).not.toMatch(/\b(19|20)\d\d\b|\{\{date\}\}/);
    expect(en.attributions.packs.swift).toMatch(/has not set/);
  });
  it("says it is not legal advice and that the hosted demo is synthetic only", () => {
    expect(en.privacy.page.intro).toMatch(/not legal advice/);
    expect(en.privacy.synthetic.body).toMatch(/synthetic data only/);
  });
});
