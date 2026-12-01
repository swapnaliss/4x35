/**
 * seb@1.0.0 (M2-08): P1 (P-PACK-1), P2 (P-PACK-2), AC 2 and AC 6 via the shared bank-pack checks;
 * structured town and country for every party address that is given; the unstructured form is still
 * allowed (`warn`) until a revised market date.
 */
import { evaluate, PARTY_ROLES, type RuleAddress } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { loadPack } from "../src/index.js";
import { describeBankPack, labelOf } from "./helpers/bank-pack.js";

const REF = "seb@1.0.0";
const pack = loadPack(REF);
const unstructured: RuleAddress = { fields: {}, adrLine: ["Harbour Road 12", "411 06 Goteborg"] };

describeBankPack(REF);

describe(`${labelOf(REF)}: town and country for every party`, () => {
  it("declares pain.001.001.03 and .09, with no stated date and effective_from not_set", () => {
    expect(Object.keys(pack.messageVersions)).toEqual(["pain.001.001.03", "pain.001.001.09"]);
    expect(pack.stated_dates).toEqual([]);
    expect(pack.effective_from).toBe("not_set");
  });

  const parties = PARTY_ROLES.filter((p) => !p.endsWith("_agent"));
  it.each(parties)("%s: an unstructured address yields warn findings only", (party) => {
    const out = evaluate(pack, "pain.001.001.09", party, unstructured, {});
    expect(out.map((f) => [f.ruleId, f.severity, f.element])).toEqual([
      ["unstructured-town-country", "warn", "TwnNm"],
      ["unstructured-town-country", "warn", "Ctry"],
    ]);
  });

  it.each(parties)("%s: a structured address without a country yields reject", (party) => {
    const out = evaluate(
      pack,
      "pain.001.001.03",
      party,
      { fields: { StrtNm: "Harbour Road", TwnNm: "Goteborg" }, adrLine: [] },
      {},
    );
    expect(out.map((f) => [f.ruleId, f.severity])).toEqual([["structured-town-country", "reject"]]);
  });

  it("five unstructured lines are within SEB's limit of seven", () => {
    const five = {
      fields: {},
      adrLine: ["Harbour Road 12", "Building C", "Floor 3", "Room 301", "Goteborg"],
    };
    const ids = evaluate(pack, "pain.001.001.09", "creditor", five, {}).map((f) => f.ruleId);
    expect(ids).not.toContain("unstructured-max-three-lines");
  });
});
