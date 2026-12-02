/**
 * seb@1.1.0 (M2-08, bumped by BL-01 7301083196): P1 (P-PACK-1), P2 (P-PACK-2), AC 2 and AC 6 via the shared bank-pack checks;
 * structured town and country for every party address that is given; the unstructured form is still
 * allowed (`warn`) until a revised market date. In 1.1.0 SEB's seven-line limit is its own rule
 * (`seb-unstructured-max-seven-lines`): the generic three-line rule it overrode is gone.
 */
import { evaluate, PARTY_ROLES, type RuleAddress } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { loadPack } from "../src/index.js";
import { describeBankPack, labelOf } from "./helpers/bank-pack.js";
import { ownRules } from "./helpers/inheritance.js";

const REF = "seb@1.1.0";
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
    expect(ids).not.toContain("seb-unstructured-max-seven-lines");
  });

  it("1.1.0: the seven-line limit is a SEB rule citing SEB, and no override names a missing rule", () => {
    expect(pack.rules.find((r) => r.id === "seb-unstructured-max-seven-lines")).toMatchObject({
      check: "max-adrline",
      params: { max: 7 },
      severity: "warn",
      sourceRef: "seb-discontinuation-unstructured#pain001-address-lines",
      origin: REF,
    });
    expect(pack.rules.map((r) => r.id)).not.toContain("unstructured-max-three-lines");
    const parentIds = new Set(loadPack(pack.extends ?? "").rules.map((r) => r.id));
    const overrides = ownRules(REF)
      .map((r) => r.id)
      .filter((id) => parentIds.has(id));
    expect(overrides).toEqual(["structured-town-country"]);
  });
});
