/**
 * nordea@1.1.0 (M2-08, bumped by BL-01 7301083196): P1 (P-PACK-1), P2 (P-PACK-2), AC 2 and AC 6 via the shared bank-pack checks;
 * AC 5 (a cross-border unstructured ultimate creditor yields `reject`; the same party on a domestic
 * payment does not); pain.001.001.09 only; the pre-deferral date is never `confirmed`.
 */
import { evaluate, type RuleAddress } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { loadPack } from "../src/index.js";
import { describeBankPack, labelOf } from "./helpers/bank-pack.js";

const REF = "nordea@1.1.0";
const pack = loadPack(REF);
const V09 = "pain.001.001.09";
const lines: RuleAddress = { fields: {}, adrLine: ["Harbour Road 12", "411 06 Goteborg"] };
const crossBorder = { serviceLevel: "URGP", debtorCountry: "SE", creditorCountry: "DE" };
const domestic = { debtorCountry: "FI", creditorCountry: "FI" };

describeBankPack(REF);

describe(`${labelOf(REF)}: AC 5`, () => {
  it("declares pain.001.001.09 only", () => {
    expect(Object.keys(pack.messageVersions)).toEqual([V09]);
  });

  it("cross-border: an unstructured ultimate creditor yields reject", () => {
    const out = evaluate(pack, V09, "ultimate_creditor", lines, crossBorder);
    expect(out.map((f) => [f.ruleId, f.severity])).toEqual([
      ["ultimate-unstructured-cross-border", "reject"],
      ["ultimate-unstructured-cross-border", "reject"],
    ]);
  });

  it("domestic: the same ultimate creditor yields no reject", () => {
    const out = evaluate(pack, V09, "ultimate_creditor", lines, domestic);
    expect(out.filter((f) => f.severity === "reject")).toEqual([]);
  });

  it("an unknown pair of countries does not count as cross-border", () => {
    expect(evaluate(pack, V09, "ultimate_creditor", lines, {})).toEqual([]);
  });

  it("creditor town is required cross-border only; country always", () => {
    const noTown: RuleAddress = {
      fields: { StrtNm: "Harbour Road", PstCd: "411 06", Ctry: "SE" },
      adrLine: ["Harbour Road 12"],
    };
    const ids = (ctx: Parameters<typeof evaluate>[4]) =>
      evaluate(pack, V09, "creditor", noTown, ctx).map((f) => f.ruleId);
    expect(ids(crossBorder)).toContain("creditor-town-cross-border");
    expect(ids(domestic)).not.toContain("creditor-town-cross-border");
  });
});

describe(`${labelOf(REF)}: dates`, () => {
  it("records the version description's planned month as predates_deferral, never as effective_from", () => {
    expect(pack.effective_from).toBe("not_set");
    expect(pack.stated_dates.map((d) => [d.date, d.status])).toEqual([
      ["2026-11", "predates_deferral"],
    ]);
  });
});
