import { describe, expect, it } from "vitest";
import type { MessageVersion, RuleAddress } from "../element-map.js";
import { CHECK_IDS, type CheckId, VOCABULARY } from "./index.js";

const addr = (
  fields: RuleAddress["fields"],
  adrLine: string[] = [],
  name?: string,
): RuleAddress => ({ fields, adrLine, ...(name === undefined ? {} : { name }) });

function run(
  id: CheckId,
  address: RuleAddress,
  params: unknown,
  version: MessageVersion = "pain.001.001.09",
) {
  const check = VOCABULARY[id];
  return check.run({ address, version, packCharset: "sepa-latin" }, check.params.parse(params));
}

const berlin = addr({
  StrtNm: "Hauptstrasse",
  BldgNb: "5",
  PstCd: "10115",
  TwnNm: "Berlin",
  Ctry: "DE",
});

/** One passing and one failing case per check (AC 3). */
const CASES: Record<
  CheckId,
  {
    params: unknown;
    pass: RuleAddress;
    fail: RuleAddress;
    version?: MessageVersion;
    expect: object;
  }
> = {
  "required-elements": {
    params: { elements: ["TwnNm", "Ctry"] },
    pass: berlin,
    fail: addr({ TwnNm: "Berlin" }),
    expect: { element: "Ctry", params: { element: "Ctry" } },
  },
  "forbidden-elements": {
    params: { elements: ["AdrLine"] },
    pass: berlin,
    fail: addr({ TwnNm: "Berlin", Ctry: "DE" }, ["Hauptstrasse 5"]),
    expect: { element: "AdrLine" },
  },
  "max-adrline": {
    params: { max: 2 },
    pass: addr({ TwnNm: "Berlin", Ctry: "DE" }, ["a", "b"]),
    fail: addr({ TwnNm: "Berlin", Ctry: "DE" }, ["a", "b", "c"]),
    expect: { params: { count: 3, max: 2 } },
  },
  "min-adrline": {
    params: { min: 1 },
    pass: addr({ TwnNm: "Berlin" }, ["Hauptstrasse 5"]),
    fail: addr({ TwnNm: "Berlin" }, ["   "]),
    expect: { params: { count: 0, min: 1 } },
  },
  "adrline-length": {
    params: { max: 35 },
    pass: addr({}, ["x".repeat(35)]),
    fail: addr({}, ["ok", "é".repeat(36)]),
    expect: { element: "AdrLine", params: { line: 2, length: 36, max: 35 } },
  },
  "no-duplication": {
    params: {},
    pass: addr({ TwnNm: "Berlin", Ctry: "DE" }, ["Hauptstrasse 5"]),
    fail: addr({ TwnNm: "Berlin", Ctry: "DE" }, ["Hauptstrasse 5, 10115 BERLIN"]),
    expect: { element: "AdrLine", params: { line: 1, duplicates: "TwnNm" } },
  },
  "max-length": {
    params: { limits: { StrtNm: 35 } },
    pass: addr({ StrtNm: "s".repeat(35), TwnNm: "t".repeat(35) }),
    fail: addr({ StrtNm: "s".repeat(36) }),
    expect: { element: "StrtNm", params: { element: "StrtNm", length: 36, max: 35 } },
  },
  charset: {
    params: {},
    pass: berlin,
    fail: addr({ StrtNm: "Hauptstraße", TwnNm: "Berlin" }),
    expect: {
      element: "StrtNm",
      params: { element: "StrtNm", charset: "sepa-latin", characters: "ß" },
    },
  },
  "placeholder-value": {
    params: { values: ["N/A", "unknown"] },
    pass: berlin,
    fail: addr({ StrtNm: " Unknown ", TwnNm: "Berlin" }),
    expect: { element: "StrtNm", params: { element: "StrtNm", reason: "listed" } },
  },
  "country-in-town": {
    params: { names: { DE: ["Germany", "Deutschland"] } },
    pass: berlin,
    fail: addr({ TwnNm: "Berlin, Germany", Ctry: "DE" }),
    expect: { element: "TwnNm", params: { country: "DE" } },
  },
  "town-is-postcode": {
    params: {},
    pass: berlin,
    fail: addr({ PstCd: "10115", TwnNm: "10115", Ctry: "DE" }),
    expect: { element: "TwnNm", params: { reason: "no_letter" } },
  },
  "address-in-name": {
    params: {},
    pass: addr({ StrtNm: "Hauptstrasse", TwnNm: "Berlin" }, [], "Muster GmbH"),
    fail: addr({ StrtNm: "Hauptstrasse", TwnNm: "Berlin" }, [], "Muster GmbH Hauptstrasse"),
    expect: { element: "StrtNm", params: { element: "StrtNm" } },
  },
  "country-code-valid": {
    params: {},
    pass: berlin,
    fail: addr({ TwnNm: "London", Ctry: "UK" }),
    expect: { element: "Ctry", params: { value: "UK" } },
  },
  "address-required-when": {
    params: {},
    pass: addr({}, ["Hauptstrasse 5"]),
    fail: addr({ StrtNm: "  " }, [""]),
    expect: { params: {} },
  },
  "building-number-in-street": {
    params: {},
    pass: berlin,
    fail: addr({ StrtNm: "Wacholderweg 52a", PstCd: "80331", TwnNm: "Munich", Ctry: "DE" }),
    expect: { element: "StrtNm", params: { element: "StrtNm" } },
  },
};

describe("rule vocabulary", () => {
  it("has exactly one case table entry per check", () => {
    expect(Object.keys(CASES).sort()).toEqual([...CHECK_IDS].sort());
  });

  for (const id of CHECK_IDS) {
    describe(id, () => {
      const c = CASES[id];
      it("passes a compliant address", () => {
        expect(run(id, c.pass, c.params, c.version)).toEqual([]);
      });
      it("reports a non-compliant one", () => {
        const out = run(id, c.fail, c.params, c.version);
        expect(out.length).toBeGreaterThan(0);
        expect(out[0]).toMatchObject(c.expect);
      });
      it("has a message key and a check id that match", () => {
        expect(VOCABULARY[id].id).toBe(id);
        expect(VOCABULARY[id].messageKey).toBe(`rules.check.${id.replaceAll("-", "_")}`);
      });
    });
  }
});

describe("vocabulary edge cases", () => {
  it("no-duplication does not treat 'de' in a street as the country code DE", () => {
    expect(
      run("no-duplication", addr({ Ctry: "DE", TwnNm: "Paris" }, ["Rue de la Paix 1"]), {}),
    ).toEqual([]);
  });
  it("max-length uses the version's own maximum (.12 StrtNm is 140)", () => {
    const a = addr({ StrtNm: "s".repeat(100) });
    expect(run("max-length", a, {}, "pain.001.001.09")).toHaveLength(1);
    expect(run("max-length", a, {}, "pain.001.001.12")).toEqual([]);
  });
  it("max-length counts code points, not UTF-16 units", () => {
    expect(run("max-length", addr({ TwnNm: "𠀋".repeat(35) }), {})).toEqual([]);
  });
  it("charset can override the pack's set per rule", () => {
    const a = addr({ StrtNm: "Main St @ 5" });
    expect(run("charset", a, {})).toHaveLength(1);
    expect(run("charset", a, { charset: "cbpr-plus" })).toEqual([]);
  });
  it("placeholder-value flags a blank or punctuation-only value", () => {
    const out = run("placeholder-value", addr({ StrtNm: "   ", PstCd: "--" }), { values: ["N/A"] });
    expect(out.map((v) => v.params.reason)).toEqual(["blank", "no_letter_or_digit"]);
  });
  it("town-is-postcode flags a town equal to the postcode", () => {
    const out = run("town-is-postcode", addr({ PstCd: "SW1A 1AA", TwnNm: "sw1a1aa" }), {});
    expect(out[0]?.params.reason).toBe("equals_postcode");
  });
  it("placeholder-value skips excluded elements (BL-01 7270979391: Ctry NA is Namibia)", () => {
    const a = addr({ TwnNm: "Windhoek", Ctry: "NA" });
    expect(run("placeholder-value", a, { values: ["NA"] })).toHaveLength(1);
    expect(run("placeholder-value", a, { values: ["NA"], exclude: ["Ctry"] })).toEqual([]);
    const lines = { fields: {}, adrLine: ["N/A"] };
    expect(run("placeholder-value", lines, { values: ["N/A"], exclude: ["AdrLine"] })).toEqual([]);
  });
  it("placeholder-value with listedOnly flags listed values only (BL-01 7301083196)", () => {
    const a = addr({ StrtNm: "   ", PstCd: "--", TwnNm: "n/a" });
    const params = { values: ["N/A"], listedOnly: true };
    expect(run("placeholder-value", a, params).map((v) => [v.element, v.params.reason])).toEqual([
      ["TwnNm", "listed"],
    ]);
    expect(run("placeholder-value", { fields: {}, adrLine: ["-", "."] }, params)).toEqual([]);
    expect(run("placeholder-value", a, { values: ["N/A"], listedOnly: false })).toHaveLength(3);
  });
  it("town-is-postcode compares with the street only when asked (M2-07)", () => {
    const a = addr({ StrtNm: "Harbour Road", TwnNm: "harbour  road" });
    expect(run("town-is-postcode", a, {})).toEqual([]);
    const out = run("town-is-postcode", a, { compareWith: ["PstCd", "StrtNm"] });
    expect(out).toEqual([{ element: "TwnNm", params: { reason: "equals_street" } }]);
    const town = addr({ StrtNm: "Harbour Road", TwnNm: "Harbourtown" });
    expect(run("town-is-postcode", town, { compareWith: ["StrtNm"] })).toEqual([]);
  });
  it("required-elements with ifAddressPresent skips an address with no value (M2-08)", () => {
    const params = { elements: ["TwnNm", "Ctry"], ifAddressPresent: true };
    expect(run("required-elements", addr({}), params)).toEqual([]);
    expect(run("required-elements", addr({ TwnNm: "  " }, ["   "]), params)).toEqual([]);
    expect(run("required-elements", addr({}, ["Harbour Road 12"]), params)).toHaveLength(2);
    expect(run("required-elements", addr({ TwnNm: "Oslo" }), params)).toEqual([
      { element: "Ctry", params: { element: "Ctry" } },
    ]);
    expect(run("required-elements", addr({}), { elements: ["TwnNm"] })).toHaveLength(1);
  });
  it("country-code-valid accepts a pack's extra code", () => {
    expect(run("country-code-valid", addr({ Ctry: "XK" }), { extra: ["XK"] })).toEqual([]);
  });
  it("building-number-in-street: number shapes, postcode tokens, lines and an empty BldgNb only (M2-09)", () => {
    const ids = (a: RuleAddress, params: unknown = {}) =>
      run("building-number-in-street", a, params).map((v) => `${v.element}:${v.params.line ?? ""}`);
    for (const street of ["Wacholderweg 52a", "Lindenallee 12-14", "Am Hang 7/2", "5 Rue Neuve"]) {
      expect(ids(addr({ StrtNm: street })), street).toEqual(["StrtNm:"]);
    }
    for (const street of ["Hauptstrasse", "Strasse des 17. Juni", "Route 66666", "B12 Ring"]) {
      expect(ids(addr({ StrtNm: street })), street).toEqual([]);
    }
    expect(ids(addr({ StrtNm: "Wacholderweg 52a", BldgNb: "52a" }))).toEqual([]);
    expect(ids(addr({ StrtNm: "Wacholderweg 52a", BldgNb: "  " }))).toEqual(["StrtNm:"]);
    // A postcode token is not a building number, in StrtNm or in a line.
    expect(ids(addr({ PstCd: "1012 AB", TwnNm: "Amsterdam" }, ["Damrak 1012"]))).toEqual([]);
    expect(ids(addr({ TwnNm: "Berlin" }, ["Hauptstrasse 5", "Hinterhaus", "Etage 3"]))).toEqual([
      "AdrLine:1",
      "AdrLine:3",
    ]);
    expect(ids(addr({ StrtNm: "Weg 1" }, ["Weg 1"]), { elements: ["AdrLine"] })).toEqual([
      "AdrLine:1",
    ]);
  });

  it("rejects params a check does not define", () => {
    expect(VOCABULARY["max-adrline"].params.safeParse({ max: 2, extra: 1 }).success).toBe(false);
    expect(VOCABULARY["required-elements"].params.safeParse({ elements: ["Nope"] }).success).toBe(
      false,
    );
  });
});
