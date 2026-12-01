/**
 * danske@1.0.0 (M2-08): P1 (P-PACK-1), P2 (P-PACK-2), AC 2 and AC 6 via the shared bank-pack checks;
 * AC 4 (a SEPA non-compliant creditor address is a `strip`, never a `reject`; a hybrid address with
 * no `AdrLine` yields `min-adrline`); and planted bugs for the new `when` conditions.
 */
import { evaluate, type RuleAddress } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { loadPack, type ResolvedPack } from "../src/index.js";
import { describeBankPack, labelOf } from "./helpers/bank-pack.js";
import { checkInheritance } from "./helpers/inheritance.js";
import { checkPackFixtures } from "./helpers/pack-fixtures.js";

const REF = "danske@1.0.0";
const pack = loadPack(REF);
const V03 = "pain.001.001.03";
const SEPA = { serviceLevel: "SEPA", debtorCountry: "DK", creditorCountry: "DE", currency: "EUR" };

describeBankPack(REF);

describe(`${labelOf(REF)}: AC 4`, () => {
  const run = (address: RuleAddress, ctx: Parameters<typeof evaluate>[4]) =>
    evaluate(pack, V03, "creditor", address, ctx);

  it("declares pain.001.001.03 only (the page names pain.001 versions 2 and 3)", () => {
    expect(Object.keys(pack.messageVersions)).toEqual([V03]);
  });

  it("SEPA: an address-lines-only creditor address yields strip findings and no reject", () => {
    const out = run({ fields: {}, adrLine: ["Harbour Road 12", "411 06 Goteborg"] }, SEPA);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((f) => f.severity === "strip")).toBe(true);
    expect(out.map((f) => f.ruleId)).toEqual(["sepa-unstructured", "sepa-unstructured"]);
  });

  it("SEPA: a structured creditor address without a town yields strip, not reject", () => {
    const out = run(
      { fields: { StrtNm: "Harbour Road", PstCd: "411 06", Ctry: "SE" }, adrLine: [] },
      SEPA,
    );
    expect(out.map((f) => [f.ruleId, f.severity])).toEqual([
      ["sepa-structured-town-country", "strip"],
    ]);
  });

  it("the same structured address outside SEPA yields reject", () => {
    const out = run(
      { fields: { StrtNm: "Harbour Road", PstCd: "411 06", Ctry: "SE" }, adrLine: [] },
      { ...SEPA, serviceLevel: "URGP" },
    );
    expect(out.map((f) => [f.ruleId, f.severity])).toEqual([["structured-town-country", "reject"]]);
  });

  it("a hybrid address with no AdrLine yields min-adrline", () => {
    const out = run(
      { fields: { PstCd: "411 06", TwnNm: "Goteborg", Ctry: "SE" }, adrLine: [] },
      { form: "hybrid", serviceLevel: "URGP", debtorCountry: "DK", creditorCountry: "DE" },
    );
    expect(out.map((f) => [f.ruleId, f.check, f.severity])).toEqual([
      ["hybrid-min-adrline", "min-adrline", "reject"],
    ]);
  });

  it("a beneficiary in a listed country needs an address; elsewhere an absent one passes", () => {
    const none: RuleAddress = { fields: {}, adrLine: [] };
    const toRs = { serviceLevel: "URGP", debtorCountry: "DK", creditorCountry: "RS" };
    expect(run(none, toRs).map((f) => f.ruleId)).toEqual(["beneficiary-address-required"]);
    expect(run(none, { ...toRs, creditorCountry: "DE" })).toEqual([]);
  });
});

describe(`${labelOf(REF)}: stated market dates`, () => {
  it("records the four market dates the page confirms, a month only where it gives no day", () => {
    expect(pack.stated_dates.map((d) => [d.date, d.status])).toEqual([
      ["2026-10-05", "confirmed"],
      ["2026-11-14", "confirmed"],
      ["2026-11-14", "confirmed"],
      ["2027-02", "confirmed"],
    ]);
  });
});

describe(`${labelOf(REF)}: planted bugs`, () => {
  /** A copy of the pack with one condition key removed from every rule. */
  const dropping = (key: "notServiceLevel" | "creditorCountry"): ResolvedPack => ({
    ...pack,
    rules: pack.rules.map((r) => {
      if (r.when === undefined || r.when[key] === undefined) return r;
      const { [key]: _gone, ...rest } = r.when;
      return { ...r, when: rest };
    }),
  });

  it("P1 catches an evaluator that ignores notServiceLevel (SEPA fixtures also reject)", () => {
    const report = checkPackFixtures(REF, { pack: dropping("notServiceLevel") });
    const ids = report.mismatches.map((m) => m.caseId);
    console.log(`danske planted notServiceLevel bug: ${ids.length} mismatches, e.g. ${ids[0]}`);
    expect(ids).toContain("sepa-structured-town-country.fail.no-town");
    expect(ids).toContain("sepa-hybrid-max-two-lines.fail");
  });

  it("P1 catches an evaluator that ignores creditorCountry (every absent beneficiary address fails)", () => {
    const report = checkPackFixtures(REF, { pack: dropping("creditorCountry") });
    expect(report.mismatches.map((m) => m.caseId)).toContain(
      "beneficiary-address-required.pass.not-listed",
    );
  });

  it("P2 catches a resolver that appends overrides instead of replacing them", () => {
    let message = "";
    try {
      checkInheritance(REF, {
        seed: 808,
        resolve: (ref, _read) => {
          const real = loadPack(ref);
          const parent = loadPack(real.extends ?? "");
          const own = real.rules.filter((r) => r.origin === REF);
          return { ...real, rules: [...parent.rules, ...own] };
        },
      });
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    console.log(`danske P-PACK-2 planted bug, seed 808: ${message.split("\n")[0]}`);
    expect(message).toMatch(/Property failed/);
  });
});
