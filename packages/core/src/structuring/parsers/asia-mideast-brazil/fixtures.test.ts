/**
 * Feature: parsers-asia-mideast-brazil (M2-12 AC 3, 4, 5, 6). Every hand-written fixture in
 * `fixtures/structuring/parsers/{jp,in,cn,sg,hk,ae,br}.jsonl` produces exactly its expected fields
 * (value, and kind when not `span`), nothing for its `empty` elements, and exactly its findings.
 * Every candidate is also replayed through `buildProposal` (no rejection). The per-country
 * exact-match report (n per country) is written to `$TMPDIR/parsers-asia-mideast-brazil.json`.
 * The fixtures are synthetic and the parties fictional; they are written independently of the
 * M2-24 generator templates (ADR 0020).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { type Element, isElement } from "../../../elements.js";
import { buildProposal } from "../../../proposal.js";
import { runPipeline } from "../../pipeline.js";
import { type GroupParser, type ParseResult, parserInput } from "./common.js";
import { HK_PLACEHOLDER_POSTCODE } from "./hk.js";
import { ASIA_MIDEAST_BRAZIL_PARSERS } from "./index.js";

const DIR = fileURLToPath(
  new URL("../../../../../../fixtures/structuring/parsers/", import.meta.url),
);
const COUNTRIES = ["JP", "IN", "CN", "SG", "HK", "AE", "BR"] as const;

type Expected = string | { value: string; kind: "transform"; transform: string };
interface Fixture {
  id: string;
  note: string;
  country: string;
  originalLines: string[];
  mtOptionF?: boolean;
  countryLine?: number;
  expect: Record<string, Expected>;
  empty: string[];
  findings?: string[];
}

const load = (cc: string): Fixture[] =>
  readFileSync(join(DIR, `${cc.toLowerCase()}.jsonl`), "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as Fixture);

const parserFor = (cc: string): GroupParser => {
  const p = ASIA_MIDEAST_BRAZIL_PARSERS.find((x) => x.countries.includes(cc));
  if (!p) throw new Error(`no parser for ${cc}`);
  return p;
};

function run(f: Fixture): ParseResult {
  return parserFor(f.country).analyse(
    parserInput(f.country, f.originalLines, {
      mtOptionF: f.mtOptionF === true,
      countryLine: f.countryLine ?? null,
    }),
  );
}

/** Produced fields in the fixture's notation. */
function produced(result: ParseResult): Record<string, Expected> {
  const out: Record<string, Expected> = {};
  for (const c of result.candidates) {
    const element = typeof c.element === "string" ? c.element : c.element.element;
    const p = c.provenance;
    out[element] =
      p.kind === "transform"
        ? {
            value: c.value,
            kind: "transform",
            transform: `${p.transform.id}@${p.transform.version}`,
          }
        : c.value;
  }
  return out;
}

const report: Record<
  string,
  { n: number; recordsExact: number; fields: Record<string, { expected: number; exact: number }> }
> = {};

describe("parser fixtures (AC 3)", () => {
  for (const cc of COUNTRIES) {
    const fixtures = load(cc);
    const stats = {
      n: fixtures.length,
      recordsExact: 0,
      fields: {} as Record<string, { expected: number; exact: number }>,
    };
    report[cc] = stats;

    it(`${cc}: at least 15 fixtures, at least 3 with a field left empty, ids unique, synthetic`, () => {
      expect(fixtures.length).toBeGreaterThanOrEqual(15);
      expect(fixtures.filter((f) => f.id.includes("-empty-")).length).toBeGreaterThanOrEqual(3);
      expect(new Set(fixtures.map((f) => f.id)).size).toBe(fixtures.length);
      for (const f of fixtures) {
        expect(f.country).toBe(cc);
        expect(f.note.length).toBeGreaterThan(0);
        for (const e of [...Object.keys(f.expect), ...f.empty]) expect(isElement(e)).toBe(true);
        for (const e of f.empty) expect(Object.keys(f.expect)).not.toContain(e);
      }
    });

    it.each(fixtures.map((f) => [f.id, f] as const))(`${cc} · %s`, (_id, f) => {
      const result = run(f);
      const got = produced(result);
      const expected = f.expect;
      for (const [element, value] of Object.entries(expected)) {
        const s = stats.fields[element] ?? { expected: 0, exact: 0 };
        stats.fields[element] = s;
        s.expected++;
        if (JSON.stringify(got[element]) === JSON.stringify(value)) s.exact++;
      }
      const exact = JSON.stringify(sorted(got)) === JSON.stringify(sorted(expected));
      if (exact) stats.recordsExact++;
      expect(sorted(got)).toEqual(sorted(expected));
      for (const e of f.empty) expect(got[e as Element]).toBeUndefined();
      expect(result.findings.map((x) => x.ruleId).sort()).toEqual([...(f.findings ?? [])].sort());
      const proposal = buildProposal(
        { id: f.id, originalLines: f.originalLines },
        { id: "cbpr-plus-generic", version: "1.0.0" },
        result.candidates,
      );
      expect(proposal.rejected).toEqual([]);
      expect(proposal.fields.length).toBe(result.candidates.length);
    });
  }
});

const sorted = (o: Record<string, Expected>) =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

const byId = (cc: string, id: string): Fixture => {
  const f = load(cc).find((x) => x.id === id);
  if (!f) throw new Error(`fixture ${id} missing`);
  return f;
};

describe("registered in the pipeline", () => {
  it("runPipeline uses parser.jp through the registry for a JP record", async () => {
    const r = await runPipeline(
      { id: "jp-pipeline", originalLines: ["4-3-2, Hakusan Bunkyo-ku, TOKYO 112-0001", "JAPAN"] },
      { pack: { id: "cbpr-plus-generic", version: "1.0.0" }, charset: null },
    );
    const fields = Object.fromEntries(r.proposal.fields.map((f) => [f.element, f.value]));
    expect(fields).toEqual({
      Ctry: "JP",
      DstrctNm: "Bunkyo-ku",
      PstCd: "112-0001",
      TwnLctnNm: "Hakusan",
      TwnNm: "TOKYO",
    });
    expect(r.proposal.rejected).toEqual([]);
  });
});

describe("named cases (AC 4, AC 5)", () => {
  it("AC 4: `4-3-2, Hakusan Bunkyo-ku, TOKYO 112-0001` gives TwnNm TOKYO, DstrctNm Bunkyo-ku, PstCd 112-0001, all span", () => {
    const r = run(byId("JP", "jp-ac4-hakusan"));
    const pick = (e: Element) =>
      r.candidates.find((c) => c.element === e) ?? expect.fail(`no ${e}`);
    expect(pick("TwnNm")).toMatchObject({ value: "TOKYO", provenance: { kind: "span" } });
    expect(pick("DstrctNm")).toMatchObject({ value: "Bunkyo-ku", provenance: { kind: "span" } });
    expect(pick("PstCd")).toMatchObject({ value: "112-0001", provenance: { kind: "span" } });
  });

  it("AC 4: a kanji-only JP fixture yields no Latin values", () => {
    const f = byId("JP", "jp-kanji-only-bunkyo");
    expect(f.originalLines.join("")).not.toMatch(/[A-Za-z]/u);
    const r = run(f);
    expect(r.candidates.length).toBeGreaterThan(0);
    for (const c of r.candidates) expect(c.value).not.toMatch(/\p{Script=Latin}/u);
  });

  it("AC 5: HK `999077` gives no PstCd and the finding parser.hk.placeholder_postcode", () => {
    const r = run(byId("HK", "hk-placeholder-999077"));
    expect(r.candidates.some((c) => c.element === "PstCd")).toBe(false);
    expect(r.candidates.some((c) => c.value.includes("999077"))).toBe(false);
    expect(r.findings.map((f) => f.ruleId)).toEqual([HK_PLACEHOLDER_POSTCODE]);
    expect(HK_PLACEHOLDER_POSTCODE).toBe("parser.hk.placeholder_postcode");
  });

  it("AC 5: AE `PO BOX 12345 DUBAI` gives PstBx 12345 and no PstCd", () => {
    const r = run(byId("AE", "ae-ac5-po-box-dubai"));
    expect(byId("AE", "ae-ac5-po-box-dubai").originalLines).toEqual(["PO BOX 12345 DUBAI"]);
    expect(r.candidates.find((c) => c.element === "PstBx")).toMatchObject({
      value: "12345",
      provenance: { kind: "span" },
    });
    expect(r.candidates.some((c) => c.element === "PstCd")).toBe(false);
  });
});

afterAll(() => {
  const dir = process.env.TMPDIR ?? tmpdir();
  mkdirSync(dir, { recursive: true });
  const out = {
    ticket: "M2-12",
    note: "Per-field exact-match counts on the hand-written synthetic fixtures (fixtures/structuring/parsers). Not an accuracy claim: measured accuracy is M3-06/M3-07.",
    countries: report,
  };
  const path = join(dir, "parsers-asia-mideast-brazil.json");
  writeFileSync(path, `${JSON.stringify(out, null, 2)}\n`);
  console.log(`parser fixture report -> ${path}\n${JSON.stringify(out, null, 2)}`);
});
