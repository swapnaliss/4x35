/**
 * zkb@1.1.0 (M2-09, bumped by BL-01 7301083196): the shared bank-pack checks (P-PACK-1, P-PACK-2, severities, evidence), the
 * fact sheet's date kept as a stated date only (AC 6), hybrid accepted, and a planted bug.
 * **Feature: packs-continental, Property P-PACK-1 and P-PACK-2 for zkb**
 */
import { evaluate, MESSAGE_VERSIONS } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { loadPack, type ResolvedPack } from "../src/index.js";
import {
  datesOnlyAsStated,
  describeBankPack,
  describeBankPackSeverities,
  labelOf,
} from "./helpers/bank-pack.js";
import { checkPackFixtures } from "./helpers/pack-fixtures.js";

const REF = "zkb@1.1.0";
const pack = loadPack(REF);

describeBankPack(REF);
describeBankPackSeverities(REF, { "unstructured-address": "warn" });

describe(labelOf(REF), () => {
  it("AC 6: effective_from not_set; 21 Nov 2026 only as a stated date that predates the deferral", () => {
    datesOnlyAsStated(REF, ["2026-11-21"]);
    expect(pack.stated_dates[0]?.sourceRef).toBe("zkb-structured-addresses-factsheet#1.1");
  });

  it("accepts structured and hybrid on every version (the fact sheet names no pain.001 version)", () => {
    for (const v of MESSAGE_VERSIONS) {
      expect(pack.messageVersions[v]?.forms, v).toEqual(["structured", "hybrid"]);
    }
  });

  it("a hybrid creditor address is clean; the same data in lines only is flagged", () => {
    const hybrid = {
      fields: { PstCd: "8001", TwnNm: "Zuerich", Ctry: "CH" },
      adrLine: ["Limmatquai 112"],
    };
    expect(evaluate(pack, "pain.001.001.09", "creditor", hybrid, {})).toEqual([]);
    const lines = { fields: {}, adrLine: ["Limmatquai 112", "8001 Zuerich"] };
    expect(
      evaluate(pack, "pain.001.001.09", "creditor", lines, {}).map((f) => [f.ruleId, f.severity]),
    ).toEqual([
      ["unstructured-address", "warn"],
      ["unstructured-address", "warn"],
    ]);
  });

  it("P1 (P-PACK-1) catches a planted bug: the rule narrowed to the creditor only", () => {
    const altered: ResolvedPack = {
      ...pack,
      rules: pack.rules.map((r) =>
        r.id === "unstructured-address" ? { ...r, parties: ["creditor"] } : r,
      ),
    };
    const report = checkPackFixtures(REF, { pack: altered });
    expect(report.mismatches.map((m) => m.caseId)).toContain(
      "unstructured-address.fail.unstructured.ultimate-debtor",
    );
  });
});
