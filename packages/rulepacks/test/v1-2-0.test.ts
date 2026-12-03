/**
 * The 1.2.0 versions (BL-01 7312310331, 7312311468): nordea@1.2.0 uses the `nordea-latin` charset
 * from Nordea's MIG section 5; cbpr-plus-generic@1.2.0 no longer treats a missing address as a
 * reject. Both are published but not offered: the pickers keep 1.1.0 (`OFFERED_VERSIONS`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHARSETS, charactersOutside, evaluate, type RuleAddress } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { listPacks, loadPack, OFFERED_VERSIONS, offeredOf } from "../src/index.js";
import { describeBankPack, labelOf, REPO } from "./helpers/bank-pack.js";
import { checkPackFixtures } from "./helpers/pack-fixtures.js";

const V09 = "pain.001.001.09";
const goteborg: RuleAddress = {
  fields: { StrtNm: "Hamngatan", BldgNb: "12", PstCd: "411 06", TwnNm: "Göteborg", Ctry: "SE" },
  adrLine: [],
};
const domestic = { debtorCountry: "SE", creditorCountry: "SE" };

describeBankPack("nordea@1.2.0");

describe(`${labelOf("nordea@1.2.0")}: nordea-latin`, () => {
  const pack = loadPack("nordea@1.2.0");

  it("uses nordea-latin, verified against the captured MIG", () => {
    expect(pack.charset).toBe("nordea-latin");
    const set = CHARSETS["nordea-latin"];
    expect(set.verified).toBe(true);
    expect(set.source.evidenceId).toBe("nordea-mig-pain001-09");
    const hashed = (
      JSON.parse(readFileSync(join(REPO, "docs/evidence/sources.json"), "utf8")) as Array<{
        id: string;
        sha256: string | null;
      }>
    ).filter((s) => s.sha256 !== null);
    expect(hashed.map((s) => s.id)).toContain("nordea-mig-pain001-09");
  });

  it("the set is exactly the MIG section 5 list", () => {
    const LATIN = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    expect(new Set(CHARSETS["nordea-latin"].characters)).toEqual(
      new Set(`${LATIN}åäöæøÅÄÖÆØ/-?:().,'+@ `),
    );
  });

  it("Göteborg passes the charset check on nordea@1.2.0 and still fails under cbpr-plus", () => {
    const charsetIds = (ref: string) =>
      evaluate(loadPack(ref), V09, "creditor", goteborg, domestic)
        .filter((f) => f.ruleId === "charset")
        .map((f) => f.params.characters);
    expect(charsetIds("nordea@1.2.0")).toEqual([]);
    expect(charsetIds("nordea@1.1.0")).toEqual(["ö"]);
    expect(charsetIds("cbpr-plus-generic@1.1.0")).toEqual(["ö"]);
    expect(charactersOutside("Göteborg", "cbpr-plus")).toEqual(["ö"]);
  });

  it("the charset rule cites the MIG, not the CBPR+ guideline", () => {
    const rule = pack.rules.find((r) => r.id === "charset");
    expect(rule?.sourceRef).toBe("nordea-mig-pain001-09#5");
    expect(rule?.origin).toBe("nordea@1.2.0");
  });
});

describe(`${labelOf("cbpr-plus-generic@1.2.0")}: absent address`, () => {
  const none: RuleAddress = { fields: {}, adrLine: [] };

  it("P-PACK-1: every fixture yields exactly its expected findings, and every rule is covered", () => {
    const report = checkPackFixtures("cbpr-plus-generic@1.2.0");
    expect(report.mismatches).toEqual([]);
    expect(report.gaps).toEqual([]);
  });

  it("a party with no address gets no structured-town-country reject; 1.1.0 is unchanged", () => {
    const ids = (ref: string) =>
      evaluate(loadPack(ref), V09, "ultimate_creditor", none, {})
        .filter((f) => f.ruleId === "structured-town-country")
        .map((f) => f.severity);
    expect(ids("cbpr-plus-generic@1.2.0")).toEqual([]);
    expect(ids("cbpr-plus-generic@1.1.0")).toEqual(["reject", "reject"]);
  });

  it("a structured address without town and country still yields two rejects", () => {
    const bare: RuleAddress = { fields: { StrtNm: "Harbour Road" }, adrLine: [] };
    const out = evaluate(loadPack("cbpr-plus-generic@1.2.0"), V09, "creditor", bare, {});
    expect(out.filter((f) => f.ruleId === "structured-town-country")).toHaveLength(2);
  });
});

describe("offered versions", () => {
  it("pins cbpr-plus-generic and nordea to 1.1.0 although 1.2.0 is on disk", () => {
    const offered = offeredOf(listPacks()).filter((r) => r.id in OFFERED_VERSIONS);
    expect(offered).toEqual([
      { id: "cbpr-plus-generic", version: "1.1.0" },
      { id: "nordea", version: "1.1.0" },
    ]);
  });

  it("falls back to the latest when the pin is not on disk, and leaves other ids alone", () => {
    const refs = [
      { id: "a", version: "1.0.0" },
      { id: "a", version: "2.0.0" },
      { id: "b", version: "1.0.0" },
      { id: "b", version: "1.1.0" },
    ];
    expect(offeredOf(refs, { a: "9.9.9", b: "1.0.0" })).toEqual([
      { id: "a", version: "2.0.0" },
      { id: "b", version: "1.0.0" },
    ]);
  });
});
