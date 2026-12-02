/**
 * handelsbanken@1.1.0 (M2-08, bumped by BL-01 7301083196): P1 (P-PACK-1), P2 (P-PACK-2), AC 2 and AC 6 via the shared bank-pack
 * checks; the address is mandatory or optional per payment type (`address-required-when`); if given,
 * town and country; unstructured end dates "to be decided", so no stated date.
 */
import { evaluate, type RuleAddress } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { loadPack } from "../src/index.js";
import { describeBankPack, labelOf } from "./helpers/bank-pack.js";

const REF = "handelsbanken@1.1.0";
const pack = loadPack(REF);
const none: RuleAddress = { fields: {}, adrLine: [] };

describeBankPack(REF);

describe(`${labelOf(REF)}: address per payment type`, () => {
  const ids = (ctx: Parameters<typeof evaluate>[4]) =>
    evaluate(pack, "pain.001.001.09", "creditor", none, ctx).map((f) => f.ruleId);

  it("declares pain.001.001.03 and .09, with no stated date and effective_from not_set", () => {
    expect(Object.keys(pack.messageVersions)).toEqual(["pain.001.001.03", "pain.001.001.09"]);
    expect(pack.stated_dates).toEqual([]);
    expect(pack.effective_from).toBe("not_set");
  });

  it.each([
    [
      "cross-border (not SEPA)",
      { serviceLevel: "URGP", debtorCountry: "SE", creditorCountry: "US" },
      ["address-required-cross-border"],
    ],
    [
      "SEPA credit transfer from SE",
      { serviceLevel: "SEPA", debtorCountry: "SE", creditorCountry: "DE" },
      ["address-required-sepa-se-no-gb"],
    ],
    [
      "SEPA credit transfer from GB",
      { serviceLevel: "SEPA", debtorCountry: "GB", creditorCountry: "FR" },
      ["address-required-sepa-se-no-gb"],
    ],
    [
      "US domestic (ACH or Fedwire)",
      { debtorCountry: "US", creditorCountry: "US" },
      ["address-required-us-domestic"],
    ],
  ])("mandatory: %s with no address", (_name, ctx, expected) => {
    expect(ids(ctx)).toEqual(expected);
  });

  it.each([
    ["SEPA from LU", { serviceLevel: "SEPA", debtorCountry: "LU", creditorCountry: "DE" }],
    ["SEPA from NL", { serviceLevel: "SEPA", debtorCountry: "NL", creditorCountry: "NL" }],
    ["local SE", { debtorCountry: "SE", creditorCountry: "SE" }],
    ["local NO", { debtorCountry: "NO", creditorCountry: "NO" }],
    ["BACS or CHAPS in GB", { debtorCountry: "GB", creditorCountry: "GB" }],
  ])("optional: %s with no address yields nothing", (_name, ctx) => {
    expect(ids(ctx)).toEqual([]);
  });

  it("a given structured address still needs town and country", () => {
    const out = evaluate(
      pack,
      "pain.001.001.03",
      "creditor",
      { fields: { StrtNm: "Harbour Road", Ctry: "SE" }, adrLine: [] },
      { debtorCountry: "SE", creditorCountry: "SE" },
    );
    expect(out.map((f) => [f.ruleId, f.element])).toEqual([["structured-town-country", "TwnNm"]]);
  });

  it("an address-lines-only address is a warning, not a reject", () => {
    const out = evaluate(
      pack,
      "pain.001.001.09",
      "creditor",
      { fields: {}, adrLine: ["Harbour Road 12", "411 06 Goteborg"] },
      { debtorCountry: "SE", creditorCountry: "SE" },
    );
    expect(out.map((f) => f.severity)).toEqual(["warn", "warn"]);
  });
});
