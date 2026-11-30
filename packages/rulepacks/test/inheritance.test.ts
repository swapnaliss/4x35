/**
 * P7 (P-PACK-2), exact inheritance, on the M2-06 test pack extended by its two-rule child
 * (`_test-child@0.0.1` overrides `hybrid-two-lines` and adds `street-required-in-eur`). The helper is
 * shown failing on a planted bug first: a resolver that appends an override instead of replacing.
 */
import { describe, expect, it } from "vitest";
import {
  type PackReader,
  type PackRef,
  parseRef,
  type ResolvedPack,
  resolvePack,
} from "../src/index.js";
import { checkInheritance, ownRules } from "./helpers/inheritance.js";

const CHILD = "_test-child@0.0.1";
const PLANTED_SEED = 7202;

/** Planted bug: the child's override is appended, so the parent's rule still runs too. */
function appendingResolver(ref: PackRef, read: PackReader): ResolvedPack {
  const real = resolvePack(ref, read);
  if (real.extends === undefined) return real;
  const parent = resolvePack(parseRef(real.extends), read);
  const own = real.rules.filter((r) => r.origin === `${real.id}@${real.version}`);
  return { ...real, rules: [...parent.rules, ...own] };
}

describe("P7 (P-PACK-2): exact inheritance", () => {
  it("the test child extends the test pack with two rules, one of them an override", () => {
    const own = ownRules(CHILD).map((r) => r.id);
    expect(own).toEqual(["hybrid-two-lines", "street-required-in-eur"]);
  });

  it("catches the planted bug (an override appended, not replaced)", () => {
    let message = "";
    try {
      checkInheritance(CHILD, { resolve: appendingResolver, seed: PLANTED_SEED });
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    console.log(`P-PACK-2 planted bug, seed ${PLANTED_SEED}: ${message.split("\n")[0]}`);
    expect(message).toMatch(/Property failed/);
  });

  it("holds for the real resolver", () => {
    expect(() => checkInheritance(CHILD)).not.toThrow();
  });
});
