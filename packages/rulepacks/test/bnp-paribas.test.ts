/**
 * bnp-paribas@1.1.0 (M2-09, bumped by BL-01 7301083196): the shared bank-pack checks (P-PACK-1, P-PACK-2, severities,
 * evidence), the July 2026 date kept as a stated date only (AC 6), the beneficiary-address country
 * list, and a planted bug.
 * **Feature: packs-continental, Property P-PACK-1 and P-PACK-2 for bnp-paribas**
 */
import { EEA_COUNTRIES, evaluate, ISO_3166_ALPHA2 } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { loadPack, type ResolvedPack } from "../src/index.js";
import {
  datesOnlyAsStated,
  describeBankPack,
  describeBankPackSeverities,
  labelOf,
} from "./helpers/bank-pack.js";
import { checkPackFixtures } from "./helpers/pack-fixtures.js";

const REF = "bnp-paribas@1.1.0";
const pack = loadPack(REF);

describeBankPack(REF);
describeBankPackSeverities(REF, {
  "unstructured-town-country": "reject",
  "debtor-address-non-eea-creditor": "warn",
  "sdd-debtor-address-non-eea-bank": "reject",
  "beneficiary-address-country": "reject",
});

describe(labelOf(REF), () => {
  it("AC 6: effective_from not_set; 15 Nov 2026 only as a stated date that predates the deferral", () => {
    datesOnlyAsStated(REF, ["2026-11-15"]);
    expect(pack.stated_dates[0]?.sourceRef).toBe("bnp-paribas-structured-address#3");
  });

  it("declares pain.001.001.03 and .09 (its summary names ISO XML v3 and v9)", () => {
    expect(Object.keys(pack.messageVersions).sort()).toEqual([
      "pain.001.001.03",
      "pain.001.001.09",
    ]);
  });

  describe("beneficiary-address country list (February 2026, 74 rows)", () => {
    const list = pack.rules.find((r) => r.id === "beneficiary-address-country")?.when
      ?.creditorCountry;

    it("holds 74 distinct ISO 3166-1 codes, none in the EEA, Angola as AO", () => {
      expect(list).toHaveLength(74);
      expect(new Set(list).size).toBe(74);
      for (const c of list ?? []) {
        expect(ISO_3166_ALPHA2.has(c), c).toBe(true);
        expect(EEA_COUNTRIES.has(c), c).toBe(false);
      }
      expect(list).toContain("AO");
      expect(list).not.toContain("AN");
    });

    it("an empty creditor address to a listed country yields the finding; unlisted does not", () => {
      const empty = { fields: {}, adrLine: [] };
      const ids = (creditorCountry: string) =>
        evaluate(pack, "pain.001.001.09", "creditor", empty, { creditorCountry }).map(
          (f) => f.ruleId,
        );
      for (const c of ["CA", "SG", "SA", "CH", "AO"])
        expect(ids(c), c).toContain("beneficiary-address-country");
      for (const c of ["US", "GB", "DE", "AN"])
        expect(ids(c), c).not.toContain("beneficiary-address-country");
    });
  });

  it("debtor address rules apply only when the country is known (unknown means no finding)", () => {
    const empty = { fields: {}, adrLine: [] };
    const own = (ctx: Parameters<typeof evaluate>[4]) =>
      evaluate(pack, "pain.001.001.09", "debtor", empty, ctx)
        .map((f) => f.ruleId)
        .filter((id) => id.startsWith("debtor-") || id.startsWith("sdd-"));
    expect(own({})).toEqual([]);
    expect(own({ creditorCountry: "US", debtorAgentCountry: "GB" })).toEqual([
      "debtor-address-non-eea-creditor",
      "sdd-debtor-address-non-eea-bank",
    ]);
    expect(own({ creditorCountry: "FR", debtorAgentCountry: "IT" })).toEqual([]);
  });

  it("P1 (P-PACK-1) catches a planted bug: a country dropped from the list", () => {
    const altered: ResolvedPack = {
      ...pack,
      rules: pack.rules.map((r) =>
        r.id === "beneficiary-address-country"
          ? {
              ...r,
              when: { creditorCountry: (r.when?.creditorCountry ?? []).filter((c) => c !== "SG") },
            }
          : r,
      ),
    };
    const report = checkPackFixtures(REF, { pack: altered });
    expect(report.mismatches.map((m) => m.caseId)).toContain(
      "beneficiary-address-country.fail.hybrid.singapore",
    );
  });
});
