/**
 * cbpr-plus-generic@1.1.0 (M2-07; 1.1.0 by BL-01 7301083196): P-PACK-1 over its fixtures, the
 * ticket's named examples, the severity table, the placeholder split, the Swift-cutover date guard
 * over every pack, and the charset evidence.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CHARSETS, checkedAgainst, evaluate, MESSAGE_VERSIONS, type RuleAddress } from "@4x35/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { listPacks, loadPack, PACKS_DIR, type ResolvedPack, refString } from "../src/index.js";
import { NUM_RUNS } from "./arbitraries.js";
import {
  caseVersions,
  checkPackFixtures,
  loadFixtures,
  ruleIdsFor,
} from "./helpers/pack-fixtures.js";

const REF = "cbpr-plus-generic@1.1.0";
const REPO = join(PACKS_DIR, "..", "..", "..");
const pack = loadPack(REF);

const label = (() => {
  const { params } = checkedAgainst(pack);
  return `checked against ${params.pack}@${params.version}`;
})();

describe(label, () => {
  it("P6 (P-PACK-1): every fixture yields exactly its expected findings, and every rule is covered", () => {
    const report = checkPackFixtures(REF);
    console.log(
      `${label}: ${report.cases} fixtures, ${report.evaluations} evaluations, ` +
        `${report.mismatches.length} mismatches, ${report.gaps.length} coverage gaps`,
    );
    expect(label).toBe("checked against cbpr-plus-generic@1.1.0");
    expect(report.label).toBe(label);
    expect(report.mismatches).toEqual([]);
    expect(report.gaps).toEqual([]);
  });

  it("P6 (P-PACK-1): expectations do not rest on context values a fixture leaves open", () => {
    const cases = loadFixtures(pack).filter((c) => c.context === undefined);
    const caseArb = fc.constantFrom(...cases);
    const open = fc.record({
      serviceLevel: fc.constantFrom("SEPA", "URGP", "NURG", "SDVA"),
      currency: fc.constantFrom("EUR", "USD", "GBP", "SEK", "HKD"),
      debtorCountry: fc.constantFrom("FI", "NL", "DE", "HK", "US"),
      creditorCountry: fc.constantFrom("FI", "NL", "DE", "HK", "US"),
    });
    fc.assert(
      fc.property(caseArb, open, (c, extra) =>
        caseVersions(pack, c).every(
          (v) => ruleIdsFor(pack, c, v, extra).join() === [...c.expect].sort().join(),
        ),
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it("P6 (P-PACK-1) catches a planted bug: a dropped rule and an altered limit", () => {
    const dropped: ResolvedPack = {
      ...pack,
      rules: pack.rules.filter((r) => r.id !== "country-in-town"),
    };
    const droppedReport = checkPackFixtures(REF, { pack: dropped });
    expect(droppedReport.mismatches.map((m) => m.caseId)).toContain(
      "country-in-town.fail.structured.france",
    );

    const altered: ResolvedPack = {
      ...pack,
      rules: pack.rules.map((r) =>
        r.id === "hybrid-line-length" ? { ...r, params: { max: 69 } } : r,
      ),
    };
    const alteredReport = checkPackFixtures(REF, { pack: altered });
    expect(alteredReport.mismatches.map((m) => m.caseId)).toEqual(
      MESSAGE_VERSIONS.map(() => "hybrid-line-length.pass.exactly-70"),
    );
    expect(alteredReport.gaps).toEqual(
      MESSAGE_VERSIONS.map((version) => ({
        rule: "hybrid-line-length",
        version,
        form: "hybrid",
        missing: "pass",
      })),
    );
  });

  describe("AC 7: named examples", () => {
    const ids = (address: RuleAddress, form?: "hybrid") =>
      evaluate(pack, "pain.001.001.09", "creditor", address, form ? { form } : {}).map(
        (f) => f.ruleId,
      );
    it('TwnNm "FRANCE" yields country-in-town', () => {
      expect(ids({ fields: { TwnNm: "FRANCE", Ctry: "FR" }, adrLine: [] })).toEqual([
        "country-in-town",
      ]);
    });
    it("a hybrid postcode in both PstCd and AdrLine yields no-duplication", () => {
      const address = {
        fields: { PstCd: "1012 AB", TwnNm: "Amsterdam", Ctry: "NL" },
        adrLine: ["Canal Street 5", "1012 AB"],
      };
      expect(ids(address, "hybrid")).toEqual(["no-duplication"]);
    });
    it("a name holding a full address yields address-in-name", () => {
      const out = ids({
        name: "Nordlys Handel AS Storgata 12 0155 Oslo Norway",
        fields: { StrtNm: "Storgata", BldgNb: "12", PstCd: "0155", TwnNm: "Oslo", Ctry: "NO" },
        adrLine: [],
      });
      expect(out).toEqual(["address-in-name", "address-in-name"]);
    });
  });

  it("severity follows the source wording (design.md, Decision 4)", () => {
    const table: Record<string, "reject" | "warn"> = {
      "structured-town-country": "reject",
      "structured-no-adrline": "reject",
      "hybrid-town-country": "reject",
      "hybrid-max-two-lines": "reject",
      "hybrid-line-length": "reject",
      "no-duplication": "reject",
      "unstructured-line-length": "warn",
      "placeholder-value": "warn",
      "placeholder-hk-postcode": "warn",
      "placeholder-heuristic": "warn",
      "country-in-town": "warn",
      "town-is-postcode": "warn",
      "address-in-name": "warn",
      "country-code-valid": "reject",
      charset: "reject",
    };
    expect(Object.fromEntries(pack.rules.map((r) => [r.id, r.severity]))).toEqual(table);
    for (const r of pack.rules) {
      expect(r.note.toLowerCase(), r.id).toContain(r.severity);
    }
  });

  describe("1.1.0 (BL-01 7301083196): every placeholder list cites what states it", () => {
    const byId = Object.fromEntries(pack.rules.map((r) => [r.id, r]));
    const ids = (address: RuleAddress) =>
      evaluate(pack, "pain.001.001.09", "creditor", address, {}).map((f) => f.ruleId);

    it("drops unstructured-max-three-lines: no captured source states a three-line maximum", () => {
      expect(byId["unstructured-max-three-lines"]).toBeUndefined();
      const four = { fields: {}, adrLine: ["Rua Nova 8", "1100 Lisboa", "Portugal", "Accounts"] };
      expect(ids(four)).toEqual([]);
    });

    it("N/A and NOTPROVIDED cite PMPG section 2, 999077 cites GeoNames, the rest is a heuristic", () => {
      expect(byId["placeholder-value"]).toMatchObject({
        params: { values: ["N/A", "NOTPROVIDED"], listedOnly: true },
        sourceRef: "pmpg-hybrid-grace-period-guide#2",
      });
      expect(byId["placeholder-hk-postcode"]).toMatchObject({
        params: { values: ["999077"], listedOnly: true },
        sourceRef: "geonames-postal-codes",
      });
      const heuristic = byId["placeholder-heuristic"];
      expect(heuristic).toMatchObject({
        params: { values: ["NA", "UNKNOWN", "-", "."] },
        sourceRef: "pmpg-hybrid-grace-period-guide#3",
      });
      expect(heuristic?.params).not.toHaveProperty("listedOnly");
      expect(heuristic?.note).toMatch(/^Our own heuristic, not a source list/);
    });

    it("each placeholder value is reported by exactly one rule (no double report)", () => {
      const at = (PstCd: string) =>
        ids({ fields: { PstCd, TwnNm: "Helsinki", Ctry: "FI" }, adrLine: [] });
      expect(at("N/A")).toEqual(["placeholder-value"]);
      expect(at("NOTPROVIDED")).toEqual(["placeholder-value"]);
      expect(at("999077")).toEqual(["placeholder-hk-postcode"]);
      for (const v of ["NA", "unknown", "-", ".", "   ", "--"]) {
        expect(at(v), v).toEqual(["placeholder-heuristic"]);
      }
    });
  });

  it("every rule's sourceRef names a source whose evidence file exists (AC 2)", () => {
    const ids = (
      JSON.parse(readFileSync(join(REPO, "docs/evidence/sources.json"), "utf8")) as Array<{
        id: string;
      }>
    ).map((s) => s.id);
    for (const r of pack.rules) {
      const source = pack.sources.find((s) => s.id === r.sourceRef.split("#")[0]);
      expect(source, r.id).toBeDefined();
      const [path = "", anchor] = (source?.evidence ?? "").split("#");
      expect(existsSync(join(REPO, path)), `${r.id}: ${path}`).toBe(true);
      if (anchor !== undefined) expect(ids, r.id).toContain(anchor);
    }
  });

  it("uses the cbpr-plus set, verified against a captured source", () => {
    const set = CHARSETS[pack.charset];
    expect(pack.charset).toBe("cbpr-plus");
    expect(set.verified).toBe(true);
    const ids = (
      JSON.parse(readFileSync(join(REPO, "docs/evidence/sources.json"), "utf8")) as Array<{
        id: string;
        sha256: string | null;
      }>
    ).filter((s) => s.sha256 !== null);
    expect(ids.map((s) => s.id)).toContain(set.source.evidenceId);
  });

  const capture = join(REPO, "docs/evidence/bofa-camt052-reference-guide.txt");
  it.skipIf(!existsSync(capture))(
    "the cbpr-plus and swift-x lists match the local capture (skipped without docs/evidence/*.txt)",
    () => {
      const text = readFileSync(capture, "utf8");
      const extra = text.match(/!#&%\*=\^_`\{\|\}~";@\[\\\] \$> </)?.[0];
      expect(extra, "extra character list not found in capture").toBeDefined();
      const LATIN = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
      const base = `${LATIN}/-?:().,'+ `;
      const want = new Set([...base, ...(extra ?? "").replace(/ /g, "")]);
      expect(new Set(CHARSETS["cbpr-plus"].characters)).toEqual(want);
      expect(text).toMatch(/\/-\?:\(\)\.,'\+/);
      expect(new Set(CHARSETS["swift-x"].characters)).toEqual(new Set([...base, "\r", "\n"]));
    },
  );
});

describe("AC 4: no pack presents a date as the Swift cutover", () => {
  const DATE =
    /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2} (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{4}\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{4}\b/i;

  it("cbpr-plus-generic has effective_from not_set and no stated dates", () => {
    expect(pack.effective_from).toBe("not_set");
    expect(pack.stated_dates).toEqual([]);
  });

  const real = listPacks().filter((r) => !r.id.startsWith("_"));
  it("there is at least one real pack to scan", () => {
    expect(real.length).toBeGreaterThan(0);
  });

  it.each(real.map(refString))(
    "%s: no date in its title or notes; Swift dates predate the deferral",
    (ref) => {
      const raw = JSON.parse(
        readFileSync(
          join(PACKS_DIR, ...ref.split("@").map((s, i) => (i ? `${s}.json` : s))),
          "utf8",
        ),
      ) as {
        title: string;
        rules: Array<{ id: string; note: string }>;
        stated_dates?: Array<{ scope: string; status: string; sourceRef: string }>;
      };
      expect(raw.title).not.toMatch(DATE);
      for (const r of raw.rules) expect(r.note, r.id).not.toMatch(DATE);
      for (const d of raw.stated_dates ?? []) {
        if (/swift|cbpr/i.test(`${d.scope} ${d.sourceRef}`))
          expect(d.status).toBe("predates_deferral");
      }
    },
  );

  it("the date pattern catches the forms a cutover would be written in", () => {
    for (const s of ["2026-11-14", "14 November 2026", "Nov 2026", "removal on 22 Nov 2025"]) {
      expect(s).toMatch(DATE);
    }
    expect("Hybrid lines hold 70 characters at most.").not.toMatch(DATE);
  });
});
