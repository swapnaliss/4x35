import { describe, expect, it } from "vitest";
import type { RuleAddress } from "./element-map.js";
import {
  checkedAgainst,
  type EvaluablePack,
  evaluate,
  formOf,
  type ResolvedRule,
} from "./evaluate.js";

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

  it("formOf: structured without lines, hybrid with lines and a value, unstructured lines only", () => {
    expect(formOf({ fields: { TwnNm: "Oslo" }, adrLine: [" "] })).toBe("structured");
    expect(formOf({ fields: { Ctry: "NO" }, adrLine: ["Storgata 1"] })).toBe("hybrid");
    expect(formOf({ fields: { TwnNm: "  " }, adrLine: ["Storgata 1", "Oslo"] })).toBe(
      "unstructured",
    );
  });

  it("applies a `when.form` rule to the stated form, else to the derived form (M2-07)", () => {
    const formPack: EvaluablePack = {
      ...pack,
      rules: [
        rule({
          id: "structured-no-lines",
          check: "forbidden-elements",
          params: { elements: ["AdrLine"] },
          when: { form: ["structured"] },
        }),
        rule({
          id: "unstructured-three",
          check: "max-adrline",
          params: { max: 3 },
          when: { form: ["unstructured"] },
        }),
      ],
    };
    const lines: RuleAddress = { fields: {}, adrLine: ["a", "b", "c", "d"] };
    const ids = (ctx: Parameters<typeof evaluate>[4]) =>
      evaluate(formPack, "pain.001.001.09", "debtor", lines, ctx).map((f) => f.ruleId);
    expect(ids({})).toEqual(["unstructured-three"]);
    expect(ids({ form: "structured" })).toEqual(["structured-no-lines"]);
    expect(ids({ form: "hybrid" })).toEqual([]);
  });

  it("applies partyBic, creditorCountry, creditorEea and debtorAgentEea; unknown means no (M2-09)", () => {
    const one = (when: ResolvedRule["when"]): EvaluablePack => ({
      ...pack,
      rules: [
        rule({
          id: "r",
          check: "required-elements",
          params: { elements: ["TwnNm"] },
          parties: ["debtor", "creditor", "debtor_agent"],
          ...(when === undefined ? {} : { when }),
        }),
      ],
    });
    const empty: RuleAddress = { fields: {}, adrLine: [] };
    const fires = (when: ResolvedRule["when"], ctx: Parameters<typeof evaluate>[4]) =>
      evaluate(one(when), "pain.001.001.09", "debtor_agent", empty, ctx).length > 0;

    expect(fires({ partyBic: false }, { partyBic: false })).toBe(true);
    expect(fires({ partyBic: false }, { partyBic: true })).toBe(false);
    expect(fires({ partyBic: false }, {})).toBe(false);

    expect(fires({ creditorCountry: ["CA", "SG"] }, { creditorCountry: "SG" })).toBe(true);
    expect(fires({ creditorCountry: ["CA", "SG"] }, { creditorCountry: "DE" })).toBe(false);
    expect(fires({ creditorCountry: ["CA", "SG"] }, {})).toBe(false);

    expect(fires({ creditorEea: false }, { creditorCountry: "CH" })).toBe(true);
    expect(fires({ creditorEea: false }, { creditorCountry: "NO" })).toBe(false);
    expect(fires({ creditorEea: true }, { creditorCountry: "NO" })).toBe(true);
    for (const unknown of [undefined, "UK", "de", ""]) {
      const ctx = unknown === undefined ? {} : { creditorCountry: unknown };
      expect(fires({ creditorEea: false }, ctx), String(unknown)).toBe(false);
      expect(fires({ creditorEea: true }, ctx), String(unknown)).toBe(false);
    }

    expect(fires({ debtorAgentEea: false }, { debtorAgentCountry: "GB" })).toBe(true);
    expect(fires({ debtorAgentEea: false }, { debtorAgentCountry: "IT" })).toBe(false);
    expect(fires({ debtorAgentEea: false }, {})).toBe(false);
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

describe("evaluate: country and excluded service level conditions (M2-08)", () => {
  const one = (when: ResolvedRule["when"]): EvaluablePack => ({
    ...pack,
    rules: [rule({ id: "r", check: "address-required-when", ...(when ? { when } : {}) })],
  });
  const none: RuleAddress = { fields: {}, adrLine: [] };
  const fires = (p: EvaluablePack, ctx: Parameters<typeof evaluate>[4]) =>
    evaluate(p, "pain.001.001.09", "creditor", none, ctx).length > 0;

  it("debtorCountry: applies only when the debtor country is known and listed", () => {
    const p = one({ debtorCountry: ["SE", "NO"] });
    expect(fires(p, { debtorCountry: "SE" })).toBe(true);
    expect(fires(p, { debtorCountry: "DE" })).toBe(false);
    expect(fires(p, {})).toBe(false);
  });

  it("creditorCountry: applies only when the creditor country is known and listed", () => {
    const p = one({ creditorCountry: ["RS"] });
    expect(fires(p, { creditorCountry: "RS" })).toBe(true);
    expect(fires(p, { creditorCountry: "SE", debtorCountry: "RS" })).toBe(false);
    expect(fires(p, {})).toBe(false);
  });

  it("notServiceLevel: applies unless the service level is listed; unknown applies", () => {
    const p = one({ notServiceLevel: ["SEPA"] });
    expect(fires(p, { serviceLevel: "SEPA" })).toBe(false);
    expect(fires(p, { serviceLevel: "URGP" })).toBe(true);
    expect(fires(p, {})).toBe(true);
  });

  it("combines with the other conditions (all must hold)", () => {
    const p = one({ crossBorder: false, debtorCountry: ["US"] });
    expect(fires(p, { debtorCountry: "US", creditorCountry: "US" })).toBe(true);
    expect(fires(p, { debtorCountry: "US", creditorCountry: "CA" })).toBe(false);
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
