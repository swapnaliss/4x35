/**
 * Older pack versions stay on disk as historical data (ADR 0009; BL-01 7301083196 bumped the CBPR+
 * family to 1.1.0). Every version that is not the latest of its id still loads and still yields
 * exactly its own fixtures' findings, so a batch checked against it can be explained later.
 */
import { describe, expect, it } from "vitest";
import { latestPacks, listPacks, loadPack, refString } from "../src/index.js";
import { checkPackFixtures } from "./helpers/pack-fixtures.js";

const latest = new Set(latestPacks().map(refString));
const historical = listPacks()
  .filter((r) => !r.id.startsWith("_") && !latest.has(refString(r)))
  .map(refString);

describe("historical pack versions", () => {
  it("there are historical versions (the 1.0.0 CBPR+ family)", () => {
    expect(historical).toContain("cbpr-plus-generic@1.0.0");
    // The nine 1.0.0 packs, plus cbpr-plus-generic@1.1.0 and nordea@1.1.0 (1.2.0 is the latest on disk).
    expect(historical).toHaveLength(11);
  });

  it.each(historical)("%s loads and its own fixtures give 0 mismatches, 0 coverage gaps", (ref) => {
    expect(refString(loadPack(ref))).toBe(ref);
    const report = checkPackFixtures(ref);
    expect(report.cases).toBeGreaterThan(0);
    expect(report.mismatches).toEqual([]);
    expect(report.gaps).toEqual([]);
  });
});
