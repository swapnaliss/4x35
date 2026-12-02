/**
 * ing@1.1.0 (M2-09, bumped by BL-01 7301083196): the shared bank-pack checks (P-PACK-1, P-PACK-2, severities, evidence), the
 * ticket's named example (AC 5) and a planted bug.
 * **Feature: packs-continental, Property P-PACK-1 and P-PACK-2 for ing**
 */
import { evaluate } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { loadPack, type ResolvedPack } from "../src/index.js";
import {
  datesOnlyAsStated,
  describeBankPack,
  describeBankPackSeverities,
  labelOf,
} from "./helpers/bank-pack.js";
import { checkPackFixtures } from "./helpers/pack-fixtures.js";

const REF = "ing@1.1.0";
const pack = loadPack(REF);

describeBankPack(REF);
describeBankPackSeverities(REF, { "max-adrline": "reject" });

describe(labelOf(REF), () => {
  it("declares pain.001.001.09 only, the version of the usage guideline", () => {
    expect(Object.keys(pack.messageVersions)).toEqual(["pain.001.001.09"]);
  });

  it("records the guideline's month-only date as a stated date that predates the deferral", () => {
    datesOnlyAsStated(REF, ["2026-11"]);
  });

  it("AC 5: three AdrLine on a named party yield max-adrline; an unnamed party does not", () => {
    const address = {
      name: "Tulpenveld Handel BV",
      fields: {},
      adrLine: ["Damrak 1", "Tweede verdieping", "Achterhuis"],
    };
    const ids = (party: Parameters<typeof evaluate>[2]) =>
      evaluate(pack, "pain.001.001.09", party, address, {}).map((f) => f.ruleId);
    for (const party of ["debtor", "creditor", "creditor_agent"] as const) {
      expect(ids(party), party).toEqual(["max-adrline"]);
    }
    for (const party of ["ultimate_debtor", "ultimate_creditor", "debtor_agent"] as const) {
      expect(ids(party), party).toEqual([]);
    }
    expect(ids("creditor")).toEqual(["max-adrline"]);
    expect(
      evaluate(
        pack,
        "pain.001.001.09",
        "creditor",
        { ...address, adrLine: ["Damrak 1", "Achterhuis"] },
        {},
      ),
    ).toEqual([]);
  });

  it("P1 (P-PACK-1) catches a planted bug: the limit raised to 3", () => {
    const altered: ResolvedPack = {
      ...pack,
      rules: pack.rules.map((r) => (r.id === "max-adrline" ? { ...r, params: { max: 3 } } : r)),
    };
    const report = checkPackFixtures(REF, { pack: altered });
    expect(report.mismatches.map((m) => m.caseId)).toContain(
      "max-adrline.fail.hybrid.creditor-three-lines",
    );
  });
});
