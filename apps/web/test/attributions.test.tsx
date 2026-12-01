import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import licences from "../src/generated/licences.json";
import en from "../src/i18n/en.json";
import { licenceSummary, PACKAGES } from "../src/routes/attributions";
import { LEGAL, ok, renderAt, stubFetch } from "./public-support";

// M3-12: `/attributions`. AC 1 (P-ATTR-1, page leg): every source the registry endpoint returns is
// rendered. AC 3: every production dependency of the generated list is shown. AC 4: no session,
// loading and error states for the fetched sources.
afterEach(() => vi.unstubAllGlobals());

const sources = () => document.getElementById("sources") as HTMLElement;

describe("/attributions", () => {
  it("renders every registry source with its licence, distribution and uses", async () => {
    stubFetch(ok(LEGAL));
    renderAt("/attributions");
    expect(await screen.findByRole("heading", { level: 1, name: "Attributions" })).toBeTruthy();
    for (const s of LEGAL.sources) {
      const card = await within(sources()).findByRole("heading", { level: 3, name: s.name });
      expect(card.closest("li")?.getAttribute("data-source-id")).toBe(s.id);
    }
    const geo = document.querySelector('[data-source-id="geonames-postal"]') as HTMLElement;
    expect(geo.textContent).toContain(en.attributions.licence.ccBy4);
    expect(geo.textContent).toContain(en.attributions.distribution.fetchedAtSeed);
    expect(
      within(geo)
        .getByRole("link", {
          name: "Read the licence on its site, for GeoNames postal codes (allCountries.zip)",
        })
        .getAttribute("href"),
    ).toBe("https://download.geonames.org/export/zip/readme.txt");
    const iso = document.querySelector('[data-source-id="iso20022-xsd"]') as HTMLElement;
    expect(iso.textContent).toContain(en.attributions.licence.iso20022Unstated);
    expect(within(iso).queryByRole("link", { name: /Read the licence/ })).toBeNull();
  });

  it("shows the raw id for a licence, distribution or use this build does not know", async () => {
    const [first] = LEGAL.sources;
    stubFetch(
      ok({
        ...LEGAL,
        sources: [
          { ...first, licence: "ODbL-1.0", distribution: "mirrored", usedBy: ["geocoding"] },
        ],
      }),
    );
    renderAt("/attributions");
    await screen.findByRole("heading", { level: 1 });
    const card = await within(sources()).findByRole("heading", { level: 3 });
    const text = card.closest("li")?.textContent ?? "";
    expect(text).toContain("ODbL-1.0 (see the licence link)");
    expect(text).toContain("Not described here (mirrored)");
    expect(text).toContain("Other (geocoding)");
  });

  it("loading and error states cover the sources only; the rest renders", async () => {
    stubFetch(async () => Response.json({ title: "Bad Gateway", status: 502 }, { status: 502 }));
    renderAt("/attributions");
    await screen.findByRole("heading", { level: 1 });
    await within(sources()).findByText(en.attributions.sources.errorTitle);
    expect(screen.getByText(en.attributions.packs.encoded)).toBeTruthy();
    expect(within(sources()).getByRole("button", { name: /Try again/ })).toBeTruthy();
  });

  it("loading: a caption and aria-busy on the list", async () => {
    stubFetch(() => new Promise<Response>(() => {}));
    renderAt("/attributions");
    await screen.findByRole("heading", { level: 1 });
    await within(sources()).findByText(en.attributions.sources.loading);
    expect(sources().querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("an empty registry is said plainly", async () => {
    stubFetch(ok({ ...LEGAL, sources: [] }));
    renderAt("/attributions");
    await screen.findByRole("heading", { level: 1 });
    await within(sources()).findByText(en.attributions.sources.empty);
  });

  it("lists every production dependency from the generated licences.json", async () => {
    stubFetch(ok(LEGAL));
    renderAt("/attributions");
    const summary = await screen.findByText(`Show all ${licences.packages.length} packages`);
    fireEvent.click(summary);
    const table = screen.getByRole("table", { name: en.attributions.software.tableCaption });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(licences.packages.length);
    expect(PACKAGES.map((p) => p.name)).toContain("react");
    const counts = licenceSummary(PACKAGES);
    expect(counts.reduce((n, [, c]) => n + c, 0)).toBe(PACKAGES.length);
    expect(counts[0]?.[0]).toBe("MIT");
  });
});
