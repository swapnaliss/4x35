/**
 * P-RULE-1..5 (.kiro/specs/rule-packs/design.md) over generated addresses, contexts and the test
 * packs. Each property is a function of the implementation, so it is also shown failing on one
 * planted bug (seed and counterexample printed) before the real code is checked.
 */
import {
  CHECK_IDS,
  containsValue,
  evaluate,
  type MapElement,
  type MessageVersion,
  maxLengthIn,
  type Placement,
  type PlacementPack,
  place,
  type RuleAddress,
  type RuleFinding,
  STRUCTURED_ELEMENTS,
  valueLength,
} from "@4x35/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { loadPack, type ResolvedPack } from "../src/index.js";
import {
  context,
  form,
  keyOrder,
  messageVersion,
  NUM_RUNS,
  party,
  ruleAddress,
  shuffledKeys,
} from "./arbitraries.js";

const PACKS: readonly ResolvedPack[] = [loadPack("_test@0.0.1"), loadPack("_test-child@0.0.1")];
const packArb = fc.constantFrom(...PACKS);
/** A version the pack declares. */
const packAndVersion = packArb.chain((p) =>
  fc.tuple(
    fc.constant(p),
    fc.constantFrom(...(Object.keys(p.messageVersions) as MessageVersion[])),
  ),
);

type Evaluate = typeof evaluate;
type Place = typeof place;

function expectCaught<T>(name: string, property: fc.IProperty<T>, seed: number) {
  const result = fc.check(property, { numRuns: NUM_RUNS, seed });
  expect(result.failed, `${name}: the planted bug was not caught`).toBe(true);
  console.log(
    `${name}: planted bug caught after ${result.numRuns} runs; seed=${result.seed}; counterexample=${JSON.stringify(result.counterexample)}`,
  );
}
const run = <T>(property: fc.IProperty<T>) => fc.assert(property, { numRuns: NUM_RUNS });

/** A placement pack variant with overflow on or off for every version the pack declares. */
const withOverflow = (p: ResolvedPack, overflow: boolean): PlacementPack => ({
  id: p.id,
  version: p.version,
  messageVersions: Object.fromEntries(
    Object.entries(p.messageVersions).map(([v, m]) => [v, { ...m, adrLineOverflow: overflow }]),
  ),
});
const placeCase = fc.tuple(ruleAddress, messageVersion, form, packArb, fc.boolean());

// P-RULE-1 ───────────────────────────────────────────────────────────────────────────────────────
const deterministic = (impl: Evaluate) =>
  fc.property(
    packAndVersion,
    party,
    ruleAddress,
    context,
    keyOrder,
    ([pack, version], who, address, ctx, order) => {
      const first = impl(pack, version, who, address, ctx);
      const again = impl(pack, version, who, address, ctx);
      const reordered = impl(
        pack,
        version,
        who,
        { ...address, fields: shuffledKeys(address.fields, order) },
        shuffledKeys(ctx, order),
      );
      expect(again).toEqual(first);
      expect(reordered).toEqual(first);
    },
  );

// P-RULE-2 ───────────────────────────────────────────────────────────────────────────────────────
const namesKnownRule = (impl: Evaluate) =>
  fc.property(packAndVersion, party, ruleAddress, context, ([pack, version], who, address, ctx) => {
    for (const f of impl(pack, version, who, address, ctx)) {
      const rule = pack.rules.find((r) => r.id === f.ruleId);
      expect(rule, `finding names rule ${f.ruleId}`).toBeDefined();
      expect(pack.chain).toContain(rule?.origin);
      expect(CHECK_IDS).toContain(f.check);
      expect(rule?.check).toBe(f.check);
    }
  });

// P-RULE-3 ───────────────────────────────────────────────────────────────────────────────────────
/** Input values by element: what an output value may equal, verbatim. */
function inputs(a: RuleAddress): Map<MapElement, string[]> {
  const m = new Map<MapElement, string[]>();
  for (const e of STRUCTURED_ELEMENTS) {
    const v = a.fields[e];
    if (v !== undefined) m.set(e, [v]);
  }
  m.set("AdrLine", [...a.adrLine, ...Object.values(a.fields)]);
  return m;
}
const neverTruncates = (impl: Place) =>
  fc.property(placeCase, ([address, version, f, pack, overflow]) => {
    const out: Placement = impl(address, version, f, withOverflow(pack, overflow));
    const allowed = inputs(address);
    for (const { element, value } of out.elements) {
      const max = maxLengthIn(version, element);
      expect(max, `${element} exists in ${version}`).toBeDefined();
      expect(valueLength(value)).toBeLessThanOrEqual(max ?? 0);
      expect(allowed.get(element) ?? [], `${element} is an input value verbatim`).toContain(value);
    }
    // Every over-length input is a finding, never an output.
    for (const e of STRUCTURED_ELEMENTS) {
      const v = address.fields[e];
      const max = maxLengthIn(version, e);
      if (v !== undefined && v.trim() !== "" && max !== undefined && valueLength(v) > max) {
        expect(out.findings).toContainEqual(
          expect.objectContaining({ code: "length.exceeded", element: e }),
        );
      }
    }
  });

// P-RULE-4 ───────────────────────────────────────────────────────────────────────────────────────
const ABSENT_IN_03 = ["BldgNm", "Flr", "PstBx", "Room", "TwnLctnNm", "DstrctNm"];
const v03HasNoAbsent = (impl: Place) =>
  fc.property(ruleAddress, form, packArb, fc.boolean(), (address, f, pack, overflow) => {
    const out = impl(address, "pain.001.001.03", f, withOverflow(pack, overflow));
    for (const { element } of out.elements) expect(ABSENT_IN_03).not.toContain(element);
  });

// P-RULE-5 ───────────────────────────────────────────────────────────────────────────────────────
const hybridLimits = (impl: Place) =>
  fc.property(
    ruleAddress,
    messageVersion,
    packArb,
    fc.boolean(),
    (address, version, pack, overflow) => {
      const out = impl(address, version, "hybrid", withOverflow(pack, overflow));
      const lines = out.elements.filter((e) => e.element === "AdrLine").map((e) => e.value);
      const structured = out.elements.filter((e) => e.element !== "AdrLine").map((e) => e.value);
      expect(lines.length).toBeLessThanOrEqual(2);
      for (const line of lines)
        for (const s of structured)
          expect(containsValue(line, s), `${line} repeats ${s}`).toBe(false);
    },
  );

// Planted bugs ───────────────────────────────────────────────────────────────────────────────────
/** Orders findings by the caller's key order: P-RULE-1 must catch it. */
const keyOrderEvaluate: Evaluate = (pack, version, who, address, ctx) => {
  const keys = Object.keys(address.fields);
  const rank = (f: RuleFinding) => (f.element === undefined ? -1 : keys.indexOf(f.element));
  return [...evaluate(pack, version, who, address, ctx)].sort((a, b) => rank(a) - rank(b));
};
/** Labels findings with the check id instead of the rule id: P-RULE-2 must catch it. */
const checkAsRuleEvaluate: Evaluate = (...args) =>
  evaluate(...args).map((f) => ({ ...f, ruleId: f.check }));
/** Truncates over-length values to fit: P-RULE-3 must catch it. */
const truncatingPlace: Place = (address, version, f, pack) => {
  const fields = Object.fromEntries(
    Object.entries(address.fields).map(([e, v]) => {
      const max = maxLengthIn(version, e as MapElement) ?? 70;
      return [e, [...v].slice(0, max).join("")];
    }),
  );
  return place({ ...address, fields }, version, f, pack);
};
/** Passes DstrctNm through whatever the version: P-RULE-4 must catch it. */
const leakyPlace: Place = (address, version, f, pack) => {
  const out = place(address, version, f, pack);
  const d = address.fields.DstrctNm;
  return d === undefined || d.trim() === ""
    ? out
    : { ...out, elements: [...out.elements, { element: "DstrctNm", value: d }] };
};
/** Keeps every input line in hybrid form: P-RULE-5 must catch it. */
const allLinesPlace: Place = (address, version, f, pack) => {
  const out = place({ ...address, adrLine: [] }, version, f, pack);
  const extra = address.adrLine
    .filter((l) => l.trim() !== "" && valueLength(l) <= 70)
    .map((value) => ({ element: "AdrLine" as const, value }));
  return { ...out, elements: [...out.elements, ...extra] };
};

describe("rule-pack properties", () => {
  it(`P-RULE-1: evaluation is deterministic (${NUM_RUNS} runs)`, () => {
    run(deterministic(evaluate));
    expectCaught("P-RULE-1", deterministic(keyOrderEvaluate), 6101);
  });

  it(`P-RULE-2: every finding names a rule in the pack or an ancestor, and a vocabulary check (${NUM_RUNS} runs)`, () => {
    run(namesKnownRule(evaluate));
    expectCaught("P-RULE-2", namesKnownRule(checkAsRuleEvaluate), 6102);
  });

  it(`P-RULE-3: the element map never outputs an over-length value and never shortens one (${NUM_RUNS} runs)`, () => {
    run(neverTruncates(place));
    expectCaught("P-RULE-3", neverTruncates(truncatingPlace), 6103);
  });

  it(`P-RULE-4: pain.001.001.03 output never has BldgNm, Flr, PstBx, Room, TwnLctnNm or DstrctNm (${NUM_RUNS} runs)`, () => {
    run(v03HasNoAbsent(place));
    expectCaught("P-RULE-4", v03HasNoAbsent(leakyPlace), 6104);
  });

  it(`P-RULE-5: hybrid output has at most 2 AdrLine and never repeats a structured value (${NUM_RUNS} runs)`, () => {
    run(hybridLimits(place));
    expectCaught("P-RULE-5", hybridLimits(allLinesPlace), 6105);
  });
});
