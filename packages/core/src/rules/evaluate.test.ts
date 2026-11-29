import { describe, expect, it } from "vitest";
import type { RuleAddress } from "./element-map.js";
import { checkedAgainst, type EvaluablePack, evaluate, type ResolvedRule } from "./evaluate.js";

const rule = (r: Partial<ResolvedRule> & Pick<ResolvedRule, "id" | "check">): ResolvedRule => ({
  params: {},
  parties: ["debtor", "creditor"],
  severity: "reject",
  sourceRef: "src",
  note: "unit",
  origin: "_unit@0.0.1",
  ...r,
});

const pack: EvaluablePack = {
  id: "_unit",
  version: "0.0.1",
  charset: "sepa-latin",
  messageVersions: { "pain.001.001.09": { forms: ["hybrid"], adrLineOverflow: false } },
  rules: [
    rule({
      id: "town-country",
      check: "required-elements",
      params: { elements: ["TwnNm", "Ctry"] },
    }),
    rule({
      id: "creditor-only",
      check: "forbidden-elements",
      params: { elements: ["PstBx"] },
      parties: ["creditor"],
      severity: "warn",
    }),
    rule({
      id: "cross-border-address",
      check: "address-required-when",
      when: { crossBorder: true, currency: ["EUR"], serviceLevel: ["URGP"] },
    }),
  ],
};

const empty: RuleAddress = { fields: { PstBx: "12" }, adrLine: [] };

describe("evaluate", () => {
  it("returns findings with rule id, check, severity, message key, params and element", () => {
    expect(evaluate(pack, "pain.001.001.09", "debtor", empty, {})).toEqual([
      {
        ruleId: "town-country",
        check: "required-elements",
        severity: "reject",
        messageKey: "rules.check.required_elements",
        params: { element: "TwnNm" },
        element: "TwnNm",
      },
      {
        ruleId: "town-country",
        check: "required-elements",
        severity: "reject",
        messageKey: "rules.check.required_elements",
        params: { element: "Ctry" },
        element: "Ctry",
      },
    ]);
  });

  it("applies a rule only to its parties", () => {
    const ids = (party: "debtor" | "creditor") =>
      evaluate(pack, "pain.001.001.09", party, empty, {}).map((f) => f.ruleId);
    expect(ids("debtor")).not.toContain("creditor-only");
    expect(ids("creditor")).toContain("creditor-only");
  });

  it("applies a `when` rule only when every condition holds", () => {
    const none: RuleAddress = { fields: {}, adrLine: [] };
    const run = (ctx: Parameters<typeof evaluate>[4]) =>
      evaluate(pack, "pain.001.001.09", "creditor", none, ctx).some(
        (f) => f.ruleId === "cross-border-address",
      );
    const all = {
      debtorCountry: "DE",
      creditorCountry: "US",
      currency: "EUR",
      serviceLevel: "URGP",
    };
    expect(run(all)).toBe(true);
    expect(run({ ...all, creditorCountry: "DE" })).toBe(false); // domestic
    expect(run({ ...all, currency: "USD" })).toBe(false);
    expect(run({ ...all, serviceLevel: "SEPA" })).toBe(false);
    expect(run({ currency: "EUR", serviceLevel: "URGP" })).toBe(false); // countries unknown
  });

  it("throws for a message version the pack does not declare", () => {
    expect(() => evaluate(pack, "pain.001.001.03", "debtor", empty, {})).toThrow(TypeError);
  });

  it("throws when a rule's params fail its check (a pack built around the loader)", () => {
    const bad = {
      ...pack,
      rules: [rule({ id: "x", check: "max-adrline", params: { max: "two" } })],
    };
    expect(() => evaluate(bad, "pain.001.001.09", "debtor", empty, {})).toThrow(/params invalid/);
  });
});

describe("checkedAgainst", () => {
  it("gives the label key and params, never an acceptance claim", () => {
    expect(checkedAgainst(pack)).toEqual({
      key: "rules.checked_against",
      params: { pack: "_unit", version: "0.0.1" },
    });
  });
});
