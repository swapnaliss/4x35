/**
 * Feature: parsers-europe-us. M2-13 AC 3 and AC 6: every hand-written fixture in
 * `fixtures/structuring/parsers/<cc>.jsonl` produces exactly its expected fields (values and
 * provenance), including the "left empty" cases, and the per-country report is written to
 * `$TMPDIR/parsers-europe-us.json` (`os.tmpdir()`).
 *
 * Fixture line: `{id, lines, country, countryLine?, mtOptionF?, expect: {Element: value},
 * transforms?: {Element: "id@version"}, empty?: [Element], note}`. An element in `expect` is a span
 * unless `transforms` names its transform; `empty` lists elements that must stay empty.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { isElement } from "../../../elements.js";
import { buildProposal } from "../../../proposal.js";
import { recordInput } from "../../../provenance.js";
import type { Parser } from "../types.js";
import { parserInputFor } from "./common.js";
import { EUROPE_US_PARSERS } from "./index.js";

interface Fixture {
  readonly id: string;
  readonly lines: string[];
  readonly country: string;
  readonly countryLine?: number | null;
  readonly mtOptionF?: boolean;
  readonly expect: Record<string, string>;
  readonly transforms?: Record<string, string>;
  readonly empty?: string[];
  readonly note: string;
}

const ROOT = new URL("../../../../../../", import.meta.url);
const COUNTRIES = ["de", "gb", "us", "fr", "nl", "es", "it"] as const;
const PACK = { id: "cbpr-plus-generic", version: "1.0.0" };

function load(cc: string): Fixture[] {
  const path = new URL(`fixtures/structuring/parsers/${cc}.jsonl`, ROOT);
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as Fixture);
}

const report: Record<string, { n: number; passed: number; leftEmpty: number; ids: string[] }> = {};

describe.each(COUNTRIES)("fixtures %s (AC 3)", (cc) => {
  const fixtures = load(cc);
  const parser = EUROPE_US_PARSERS.find((p) => p.countries.includes(cc.toUpperCase())) as Parser;
  report[cc.toUpperCase()] = { n: fixtures.length, passed: 0, leftEmpty: 0, ids: [] };

  it("has at least 15 fixtures, 3 or more of them 'left empty', all well formed", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(15);
    expect(fixtures.filter((f) => (f.empty ?? []).length > 0).length).toBeGreaterThanOrEqual(3);
    expect(new Set(fixtures.map((f) => f.id)).size).toBe(fixtures.length);
    for (const f of fixtures) {
      expect(f.country).toBe(cc.toUpperCase());
      for (const e of [...Object.keys(f.expect), ...(f.empty ?? [])])
        expect(isElement(e)).toBe(true);
      for (const e of f.empty ?? []) expect(f.expect[e]).toBeUndefined();
      expect(f.lines.every((l) => [...l].length <= 35)).toBe(true);
    }
  });

  it.each(fixtures.map((f) => [f.id, f] as const))("%s", (_id, f) => {
    const input = parserInputFor(f.lines, f.country, {
      countryLine: f.countryLine ?? null,
      mtOptionF: f.mtOptionF === true,
    });
    const candidates = parser.parse(input);
    const proposal = buildProposal({ id: f.id, originalLines: f.lines }, PACK, candidates);
    expect(proposal.rejected).toEqual([]);
    const got = Object.fromEntries(proposal.fields.map((x) => [x.element, x.value]));
    expect(got).toEqual(f.expect);
    const text = recordInput(f.lines).normalize("NFC");
    for (const field of proposal.fields) {
      const want = f.transforms?.[field.element];
      if (want) {
        expect(field.provenance.kind).toBe("transform");
        if (field.provenance.kind === "transform") {
          const t = field.provenance.transform;
          expect(`${t.id}@${t.version}`).toBe(want);
        }
      } else {
        expect(field.provenance).toMatchObject({ kind: "span" });
        if (field.provenance.kind === "span") {
          const { start, end } = field.provenance.span;
          expect(text.slice(start, end)).toBe(field.value);
        }
      }
    }
    for (const e of f.empty ?? []) expect(got[e]).toBeUndefined();
    const row = report[cc.toUpperCase()];
    if (row) {
      row.passed++;
      if ((f.empty ?? []).length > 0) row.leftEmpty++;
      row.ids.push(f.id);
    }
  });
});

afterAll(() => {
  const countries = Object.fromEntries(
    Object.entries(report).map(([cc, r]) => [
      cc,
      { n: r.n, passed: r.passed, leftEmpty: r.leftEmpty },
    ]),
  );
  const total = Object.values(report).reduce((s, r) => s + r.n, 0);
  const passed = Object.values(report).reduce((s, r) => s + r.passed, 0);
  const out = {
    ticket: "M2-13",
    spec: ".kiro/specs/parsers-europe-us/",
    parsers: EUROPE_US_PARSERS.map((p) => `${p.id}@${p.version}`),
    fixtures: "fixtures/structuring/parsers/<cc>.jsonl",
    countries,
    total: { n: total, passed },
  };
  writeFileSync(join(tmpdir(), "parsers-europe-us.json"), `${JSON.stringify(out, null, 2)}\n`);
});
