/**
 * deutsche-bank@1.0.0 (M2-09): the shared bank-pack checks (P-PACK-1, P-PACK-2, severities,
 * evidence), the ticket's named examples (AC 4), the inherited rules the page restates, and the
 * planted bugs that P-PACK-1 and P-PACK-2 must catch.
 * **Feature: packs-continental, Property P-PACK-1 and P-PACK-2 for deutsche-bank**
 */
import { evaluate, type RuleAddress } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { loadPack, type ResolvedPack, resolvePack } from "../src/index.js";
import { bankPackSuite, datesOnlyAsStated, labelOf } from "./helpers/bank-pack.js";
import { checkInheritance } from "./helpers/inheritance.js";
import { checkPackFixtures } from "./helpers/pack-fixtures.js";

const REF = "deutsche-bank@1.0.0";
const pack = loadPack(REF);

bankPackSuite(REF, {
  "hybrid-town-country": "reject",
  "hybrid-max-two-lines": "reject",
  "building-number-element": "warn",
  "ultimate-structured-or-hybrid": "warn",
  "agent-town-country-without-bic": "reject",
});

describe(labelOf(pack), () => {
  it("declares pain.001.001.03 and .09 only, the versions the page names", () => {
    expect(Object.keys(pack.messageVersions).sort()).toEqual([
      "pain.001.001.03",
      "pain.001.001.09",
    ]);
  });

  it("overrides the two hybrid rules with Deutsche Bank as source and inherits no-duplication", () => {
    const byId = Object.fromEntries(pack.rules.map((r) => [r.id, r]));
    expect(byId["hybrid-town-country"]?.origin).toBe(REF);
    expect(byId["hybrid-max-two-lines"]?.origin).toBe(REF);
    expect(byId["hybrid-max-two-lines"]?.params).toEqual({ max: 2 });
    expect(byId["no-duplication"]?.origin).toBe("cbpr-plus-generic@1.0.0");
    expect(pack.rules.filter((r) => r.id === "hybrid-max-two-lines")).toHaveLength(1);
  });

  it("states no dates (the page's only dates are past and month-only)", () => {
    datesOnlyAsStated(REF, []);
  });

  describe("AC 4: named examples", () => {
    const ids = (
      party: Parameters<typeof evaluate>[2],
      address: RuleAddress,
      ctx: Parameters<typeof evaluate>[4] = {},
    ) => evaluate(pack, "pain.001.001.09", party, address, ctx).map((f) => f.ruleId);

    it('StrtNm "Wacholderweg 52a" with no BldgNb yields the building-number warn', () => {
      const address = {
        fields: { StrtNm: "Wacholderweg 52a", PstCd: "80331", TwnNm: "Munich", Ctry: "DE" },
        adrLine: [],
      };
      const findings = evaluate(pack, "pain.001.001.09", "creditor", address, {});
      expect(findings.map((f) => [f.ruleId, f.severity, f.element])).toEqual([
        ["building-number-element", "warn", "StrtNm"],
      ]);
      expect(ids("creditor", { ...address, fields: { ...address.fields, BldgNb: "52a" } })).toEqual(
        [],
      );
    });

    it("an agent with a BIC and no town yields no town finding; without a BIC it does", () => {
      const agent = { name: "Musterbank AG", fields: { Ctry: "DE" }, adrLine: [] };
      for (const party of ["debtor_agent", "creditor_agent"] as const) {
        expect(ids(party, agent, { partyBic: true }), party).toEqual([]);
        const without = evaluate(pack, "pain.001.001.09", party, agent, { partyBic: false });
        expect(
          without.map((f) => [f.ruleId, f.element]),
          party,
        ).toEqual([["agent-town-country-without-bic", "TwnNm"]]);
      }
    });
  });

  describe("planted bugs", () => {
    it("P6 (P-PACK-1) catches a dropped building-number rule", () => {
      const dropped: ResolvedPack = {
        ...pack,
        rules: pack.rules.filter((r) => r.id !== "building-number-element"),
      };
      const report = checkPackFixtures(REF, { pack: dropped });
      expect(report.mismatches.map((m) => m.caseId)).toContain(
        "building-number-element.fail.structured.wacholderweg",
      );
    });

    it("P7 (P-PACK-2) catches a resolver that appends an override instead of replacing it", () => {
      const appending: typeof resolvePack = (ref, read) => {
        const real = resolvePack(ref, read);
        const own = real.rules.filter((r) => r.origin === REF && r.id === "hybrid-max-two-lines");
        const parent = loadPack("cbpr-plus-generic@1.0.0").rules.find(
          (r) => r.id === "hybrid-max-two-lines",
        );
        if (parent === undefined) throw new Error("parent rule missing");
        return { ...real, rules: [...real.rules.filter((r) => !own.includes(r)), parent, ...own] };
      };
      expect(() => checkInheritance(REF, { resolve: appending, seed: 2091 })).toThrow(
        /Property failed/,
      );
    });
  });
});
