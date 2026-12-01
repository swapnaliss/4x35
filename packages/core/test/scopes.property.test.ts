/**
 * API token scopes (M3-01, `.kiro/specs/api-tokens/design.md`): P-TOK-2 on the pure scope rule and
 * P-TOK-3 on the token write path. Each property also runs against a planted bug and must fail on
 * it. The server tests P-TOK-2 again over the real authZ matrix and P-TOK-1 on the token bytes.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ELEMENT_MAX_LENGTH,
  type Field,
  isAutoApprovable,
  type Provenance,
  proposeField,
  RECORD_STATES,
  recordStatusAfterWrite,
  TOKEN_LIKE,
  TOKEN_PATTERN,
  TOKEN_SCOPES,
  TokenIssueSchema,
  type TokenScope,
  tokenAllows,
  tokenFieldWrite,
  tokenLive,
} from "../src/index.js";
import { element, NUM_RUNS, nonEmptyId, originalLines, word } from "./arbitraries.js";

function expectCaught<T>(name: string, property: fc.IProperty<T>, seed: number) {
  const result = fc.check(property, { numRuns: NUM_RUNS, seed });
  expect(result.failed, `${name}: the planted bug was not caught`).toBe(true);
  console.log(
    `${name}: planted bug caught after ${result.numRuns} runs; seed=${result.seed}; counterexample=${JSON.stringify(result.counterexample)}`,
  );
}

const scope = fc.constantFrom(...TOKEN_SCOPES);
const scopeSet = fc.subarray([...TOKEN_SCOPES]);
const required = fc.option(scope, { nil: null });

// P-TOK-2 ───────────────────────────────────────────────────────────────────────────────────────
type Allows = typeof tokenAllows;
const pTok2 = (allows: Allows) =>
  fc.property(required, scopeSet, (req, granted) => {
    const allowed = allows(req, granted);
    return allowed === (req !== null && granted.includes(req));
  });

describe("scopes · P-TOK-2 (allowed only when the required scope is held)", () => {
  it(`holds over every required scope (or none) × every scope subset (${NUM_RUNS} runs)`, () => {
    fc.assert(pTok2(tokenAllows), { numRuns: NUM_RUNS });
  });

  it("is exhaustive over the closed list: 5 requirements × 16 subsets", () => {
    const subsets = TOKEN_SCOPES.reduce<TokenScope[][]>(
      (acc, s) => acc.concat(acc.map((a) => [...a, s])),
      [[]],
    );
    expect(subsets).toHaveLength(16);
    for (const req of [null, ...TOKEN_SCOPES]) {
      for (const granted of subsets) {
        expect(tokenAllows(req, granted)).toBe(req !== null && granted.includes(req));
      }
    }
  });

  it("catches a planted bug: any scope admits any route", () => {
    expectCaught<[TokenScope | null, TokenScope[]]>(
      "P-TOK-2 (any scope)",
      pTok2((_req, granted) => granted.length > 0),
      20261201,
    );
  });

  it("catches a planted bug: a route without a scope admits every token", () => {
    expectCaught<[TokenScope | null, TokenScope[]]>(
      "P-TOK-2 (null route open)",
      pTok2((req, granted) => req === null || granted.includes(req as TokenScope)),
      20261202,
    );
  });
});

// P-TOK-3 ───────────────────────────────────────────────────────────────────────────────────────
type Write = typeof tokenFieldWrite;
type Status = typeof recordStatusAfterWrite;

/** A record's lines, one element, a value (in or out of the text, any length) and a token id. */
const tokenEdit = fc.record({
  lines: originalLines,
  element,
  value: fc.oneof(word, fc.string({ minLength: 1, maxLength: 200 })),
  tokenId: nonEmptyId,
  validatorsAgree: fc.boolean(),
  /** Fields already on the record from the deterministic pipeline (span / transform). */
  others: fc.array(fc.constantFrom<Provenance>({ kind: "span", span: { start: 0, end: 1 } }), {
    maxLength: 5,
  }),
});

const pTok3 = (write: Write, status: Status) =>
  fc.property(tokenEdit, ({ lines, element: e, value, tokenId, validatorsAgree, others }) => {
    const r = write(lines.join("\n"), e, 0, value, tokenId);
    if (!r.ok) return r.reason !== undefined; // refused, nothing written
    const f = r.field;
    if (f.provenance.kind !== "external") return false;
    if (f.provenance.tokenId !== tokenId) return false;
    if (f.value !== value) return false; // never shortened, never altered
    if (isAutoApprovable(f, validatorsAgree)) return false;
    const fields: Pick<Field, "provenance">[] = [...others.map((p) => ({ provenance: p })), f];
    return status(fields, validatorsAgree) === "needs_review";
  });

describe("scopes · P-TOK-3 (a token write is external and goes to needs_review)", () => {
  it(`holds for any value, element and record (${NUM_RUNS} runs)`, () => {
    fc.assert(pTok3(tokenFieldWrite, recordStatusAfterWrite), { numRuns: NUM_RUNS });
  });

  it("an over-length value is kept whole (a finding later, never cut)", () => {
    const long = "x".repeat(ELEMENT_MAX_LENGTH.TwnNm + 5);
    const r = tokenFieldWrite("", "TwnNm", 0, long, "11111111-1111-4111-8111-111111111111");
    expect(r.ok && r.field.value).toBe(long);
  });

  it("a write without a token id is refused", () => {
    expect(tokenFieldWrite("Berlin", "TwnNm", 0, "Berlin", "")).toEqual({
      ok: false,
      reason: "external.token_missing",
    });
  });

  it("needs_review is a state of the record machine", () => {
    expect(RECORD_STATES).toContain("needs_review");
  });

  it("catches a planted bug: a token write recorded as a span", () => {
    const asSpan: Write = (input, e, index, value) => {
      const start = input.indexOf(value);
      if (start < 0) return { ok: false, reason: "span.mismatch" };
      return proposeField(input, { element: e, index }, value, {
        kind: "span",
        span: { start, end: start + value.length },
      });
    };
    expectCaught("P-TOK-3 (span)", pTok3(asSpan, recordStatusAfterWrite), 20261203);
  });

  it("catches a planted bug: external treated as auto-approvable when validators agree", () => {
    const lenient = (f: Pick<Field, "provenance">, agree: boolean) =>
      f.provenance.kind === "external" ? agree : isAutoApprovable(f, agree);
    const status: Status = (fields, agree) =>
      fields.length > 0 && fields.every((f) => lenient(f, agree))
        ? "auto_approvable"
        : "needs_review";
    expectCaught("P-TOK-3 (external approvable)", pTok3(tokenFieldWrite, status), 20261205);
  });

  it("catches a planted bug: the record status ignores the token field", () => {
    const firstOnly: Status = (fields, agree) =>
      fields[0] !== undefined && isAutoApprovable(fields[0], agree)
        ? "auto_approvable"
        : "needs_review";
    expectCaught("P-TOK-3 (status)", pTok3(tokenFieldWrite, firstOnly), 20261204);
  });
});

describe("scopes · token shape and issue request", () => {
  it("the whole-token pattern and the scanner pattern agree on a well-formed token", () => {
    const t = `4x35_${"aB3".repeat(14)}a`;
    expect(TOKEN_PATTERN.test(t)).toBe(true);
    expect(TOKEN_LIKE.test(`x=${t}`)).toBe(true);
    expect(TOKEN_PATTERN.test(t.slice(0, -1))).toBe(false);
  });

  it("issue: scopes from the closed list, at least one, no repeats; expiry 1..90, default 30", () => {
    expect(TokenIssueSchema.parse({ scopes: ["records:read"] }).expiresInDays).toBe(30);
    for (const bad of [
      { scopes: [] },
      { scopes: ["records:approve"] },
      { scopes: ["records:read", "records:read"] },
      { scopes: ["records:read"], expiresInDays: 0 },
      { scopes: ["records:read"], expiresInDays: 91 },
      { scopes: ["records:read"], expiresInDays: 1.5 },
    ]) {
      expect(TokenIssueSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(TokenIssueSchema.parse({ scopes: [...TOKEN_SCOPES], expiresInDays: 90 }).scopes).toEqual(
      [...TOKEN_SCOPES],
    );
  });

  it("a token is live until revoked or expired", () => {
    const now = new Date("2026-12-01T12:00:00Z");
    const later = new Date("2026-12-02T12:00:00Z");
    expect(tokenLive({ expiresAt: later, revokedAt: null }, now)).toBe(true);
    expect(tokenLive({ expiresAt: now, revokedAt: null }, now)).toBe(false);
    expect(tokenLive({ expiresAt: later, revokedAt: now }, now)).toBe(false);
    expect(tokenLive({ expiresAt: null, revokedAt: null }, now)).toBe(false);
  });
});
