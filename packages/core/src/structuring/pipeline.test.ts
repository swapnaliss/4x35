// The structuring pipeline skeleton (M2-10): AC 5 (transliteration chain, kanji finding), the
// registry and group indexes, the dataset and LLM ports, and the chromium format with ZZ defaults.
import { describe, expect, it } from "vitest";
import type { Candidate } from "../proposal.js";
import { nfc } from "../provenance.js";
import { chromiumRecord, countryFormat } from "./chromium.js";
import { LLM_UNAVAILABLE } from "./locate.js";
import { ASIA_MIDEAST_BRAZIL_PARSERS } from "./parsers/asia-mideast-brazil/index.js";
import { EUROPE_US_PARSERS } from "./parsers/europe-us/index.js";
import { PARSERS, parsersFor } from "./parsers/registry.js";
import type { Parser } from "./parsers/types.js";
import { CHARSET_NO_TRANSFORM, type LlmPort, missingRequired, runPipeline } from "./pipeline.js";

const CBPR = { id: "cbpr-plus-generic", version: "1.0.0" };

/** A test parser: proposes line `townLine` (trimmed) as TwnNm by span. */
function townParser(country: string, townLine: number): Parser {
  return {
    id: "test.town",
    version: 1,
    countries: [country],
    parse: (input) => {
      const line = input.lines[townLine];
      if (!line) return [];
      const t = line.text.trim();
      const start = line.start + line.text.indexOf(t);
      return [
        {
          element: "TwnNm",
          value: t,
          provenance: { kind: "span", span: { start, end: start + t.length } },
        },
      ];
    },
  };
}

describe("AC 5: transliteration where the pack charset requires it", () => {
  it("a Cyrillic town under CBPR+ becomes a value through iso9-cyrillic -> latin-ascii", async () => {
    const lines = ["ул. Примерная, д. 1", "Щёлково", "RU"];
    const r = await runPipeline(
      { id: "r-cyr", originalLines: lines },
      { pack: CBPR, charset: "cbpr-plus", parsers: [townParser("RU", 1)] },
    );
    const town = r.proposal.fields.find((f) => f.element === "TwnNm");
    expect(town?.value).toBe("Selkovo");
    expect(town?.provenance).toEqual({
      kind: "transform",
      transform: { id: "iso9-cyrillic@1>latin-ascii@1", version: 2 },
      source: { start: 20, end: 27 },
    });
    expect(nfc(lines.join("\n")).slice(20, 27)).toBe("Щёлково");
    expect(r.proposal.fields.find((f) => f.element === "Ctry")?.value).toBe("RU");
    expect(r.proposal.findings.filter((f) => f.ruleId === CHARSET_NO_TRANSFORM)).toEqual([]);
  });

  it("a kanji town under CBPR+ produces no value and charset.no_deterministic_transform", async () => {
    const r = await runPipeline(
      { id: "r-kanji", originalLines: ["千代田1-1", "東京都", "JP"] },
      { pack: CBPR, charset: "cbpr-plus", parsers: [townParser("JP", 1)] },
    );
    expect(r.proposal.fields.find((f) => f.element === "TwnNm")).toBeUndefined();
    expect(r.proposal.findings).toContainEqual(
      expect.objectContaining({
        ruleId: CHARSET_NO_TRANSFORM,
        target: { element: "TwnNm", index: 0 },
      }),
    );
    // The finding never carries the value.
    for (const f of r.proposal.findings) expect(f.message).not.toContain("東京都");
  });

  it("accented Latin is folded by latin-ascii alone; a value already inside the charset is untouched", async () => {
    const r = await runPipeline(
      { id: "r-lat", originalLines: ["Musterweg 4", "München", "DE"] },
      { pack: CBPR, charset: "cbpr-plus", parsers: [townParser("DE", 1)] },
    );
    expect(r.proposal.fields.find((f) => f.element === "TwnNm")).toMatchObject({
      value: "Munchen",
      provenance: { kind: "transform", transform: { id: "latin-ascii", version: 1 } },
    });
    const plain = await runPipeline(
      { id: "r-asc", originalLines: ["Musterweg 4", "Berlin", "DE"] },
      { pack: CBPR, charset: "cbpr-plus", parsers: [townParser("DE", 1)] },
    );
    expect(plain.proposal.fields.find((f) => f.element === "TwnNm")?.provenance.kind).toBe("span");
  });

  it("without a pack charset nothing is transliterated", async () => {
    const r = await runPipeline(
      { id: "r-none", originalLines: ["ул. Примерная, д. 1", "Щёлково", "RU"] },
      { pack: CBPR, charset: null, parsers: [townParser("RU", 1)] },
    );
    expect(r.proposal.fields.find((f) => f.element === "TwnNm")?.value).toBe("Щёлково");
  });

  it("Devanagari and Arabic towns stay for review under CBPR+", async () => {
    for (const [cc, town] of [
      ["IN", "मुंबई"],
      ["AE", "دبي"],
    ] as const) {
      const r = await runPipeline(
        { id: `r-${cc}`, originalLines: ["Example 1", town, cc] },
        { pack: CBPR, charset: "cbpr-plus", parsers: [townParser(cc, 1)] },
      );
      expect(r.proposal.fields.find((f) => f.element === "TwnNm")).toBeUndefined();
      expect(r.proposal.findings.some((f) => f.ruleId === CHARSET_NO_TRANSFORM)).toBe(true);
    }
  });
});

describe("pipeline stages", () => {
  it("records the country finding; no parser runs without a country", async () => {
    let ran = false;
    const spy: Parser = {
      id: "spy",
      version: 1,
      countries: ["DE"],
      parse: () => {
        ran = true;
        return [];
      },
    };
    const r = await runPipeline(
      { id: "r-unk", originalLines: ["Unit 4", "Sample Park"] },
      { pack: CBPR, charset: null, parsers: [spy] },
    );
    expect(ran).toBe(false);
    expect(r.country.outcome).toBe("unknown");
    expect(r.proposal.fields).toEqual([]);
    expect(r.proposal.findings.map((f) => f.ruleId)).toEqual(["country.unknown"]);
  });

  it("calls the dataset port with (country, candidates, NFC lines)", async () => {
    const seen: unknown[] = [];
    await runPipeline(
      { id: "r-ds", originalLines: ["Genève", "CH"] },
      {
        pack: CBPR,
        charset: null,
        dataset: {
          lookup: async (req) => {
            seen.push(req);
            return [];
          },
        },
      },
    );
    expect(seen).toEqual([
      {
        country: "CH",
        candidates: [
          {
            element: "Ctry",
            value: "CH",
            provenance: { kind: "span", span: { start: 7, end: 9 } },
          },
        ],
        lines: ["Genève", "CH"],
      },
    ]);
  });

  it("calls the LLM port only when a required element is still missing", async () => {
    const calls: string[][] = [];
    const llm: LlmPort = {
      label: async (req) => {
        calls.push([...req.missing]);
        return { kind: "labels", labels: [] };
      },
    };
    await runPipeline(
      { id: "r-llm1", originalLines: ["Musterweg 4", "Berlin", "DE"] },
      { pack: CBPR, charset: null, llm },
    );
    expect(calls).toEqual([["TwnNm", "PstCd"]]);
    const full: Candidate[] = [
      {
        element: "TwnNm",
        value: "Berlin",
        provenance: { kind: "span", span: { start: 12, end: 18 } },
      },
      { element: "PstCd", value: "4", provenance: { kind: "span", span: { start: 10, end: 11 } } },
    ];
    const r = await runPipeline(
      { id: "r-llm2", originalLines: ["Musterweg 4", "Berlin", "DE"] },
      { pack: CBPR, charset: null, llm, dataset: { lookup: async () => full } },
    );
    expect(calls).toHaveLength(1);
    expect(r.llmCalled).toBe(false);
  });

  it("M2-14: LLM labels are located in the input; unavailability and option F names are handled", async () => {
    const seen: string[][] = [];
    const labels: LlmPort = {
      label: async (req) => {
        seen.push([...req.lines]);
        return {
          kind: "labels",
          labels: [
            { element: "TwnNm", substring: "Berlin" },
            { element: "StrtNm", substring: "Musterweg" },
            { element: "Ctry", substring: "DE" },
          ],
        };
      },
    };
    const r = await runPipeline(
      { id: "r-llm3", originalLines: ["Musterweg 4", "Berlin", "DE"] },
      { pack: CBPR, charset: null, llm: labels },
    );
    const town = r.proposal.fields.find((f) => f.element === "TwnNm");
    expect(town).toMatchObject({
      value: "Berlin",
      provenance: { kind: "span", span: { start: 12, end: 18 } },
      origin: "llm",
    });
    // Ctry is never taken from the LLM; the country stage's field has no origin flag.
    expect(r.proposal.fields.find((f) => f.element === "Ctry")?.origin).toBeUndefined();
    expect(r.llm).toEqual({ located: 2, unavailable: null });

    const down: LlmPort = { label: async () => ({ kind: "unavailable", reason: "timeout" }) };
    const d = await runPipeline(
      { id: "r-llm4", originalLines: ["Musterweg 4", "Berlin", "DE"] },
      { pack: CBPR, charset: null, llm: down },
    );
    const base = await runPipeline(
      { id: "r-llm4", originalLines: ["Musterweg 4", "Berlin", "DE"] },
      { pack: CBPR, charset: null },
    );
    expect(d.proposal.fields).toEqual(base.proposal.fields);
    expect(d.proposal.findings.map((f) => f.ruleId)).toContain(LLM_UNAVAILABLE);

    await runPipeline(
      {
        id: "r-llm5",
        originalLines: ["1/ACME TRADING GMBH", "2/MUSTERWEG 4", "3/DE/BERLIN"],
        mtOptionF: true,
      },
      { pack: CBPR, charset: null, llm: labels },
    );
    expect(seen.at(-1)).toEqual(["2/MUSTERWEG 4", "3/DE/BERLIN"]);
  });

  it("M2-14: option F codes are masked and a line repeating the party name is never sent", async () => {
    // As recorded in packages/llm/fixtures/v1/hw-mt-option-f-name.json: the model labelled the
    // line codes "2" and "3". Each occurs once, but only inside a code, so neither is located.
    const codes: LlmPort = {
      label: async () => ({
        kind: "labels",
        labels: [
          { element: "Flr", substring: "2" },
          { element: "PstCd", substring: "3" },
          { element: "StrtNm", substring: "MUSTERWEG" },
        ],
      }),
    };
    const f = await runPipeline(
      {
        id: "r-llm6",
        originalLines: ["1/ORCHARDLY TRADING GMBH", "2/MUSTERWEG 4", "3/DE/BERLIN"],
        mtOptionF: true,
      },
      { pack: CBPR, charset: null, llm: codes },
    );
    const els = f.proposal.fields.map((x) => x.element);
    expect(els).not.toContain("Flr");
    expect(els).not.toContain("PstCd");
    expect(
      f.proposal.findings
        .filter((x) => x.ruleId === "llm.substring_not_unique")
        .map((x) => x.target?.element),
    ).toEqual(["Flr", "PstCd"]);

    // As in packages/llm/fixtures/v1/demo-r0005.json: the synthetic record repeats the party name
    // as its first line. That line is not sent.
    const sent: string[][] = [];
    const spy: LlmPort = {
      label: async (req) => {
        sent.push([...req.lines]);
        return { kind: "labels", labels: [] };
      },
    };
    await runPipeline(
      {
        id: "r-llm7",
        originalLines: ["Sofia  Quillon", "231 Bedok Ria Crescent", "Singapore 489895"],
        partyName: "SOFIA QUILLON",
      },
      { pack: CBPR, charset: null, llm: spy },
    );
    expect(sent).toEqual([["231 Bedok Ria Crescent", "Singapore 489895"]]);
  });

  it("a candidate without provenance from any stage is rejected by the constructor, never proposed", async () => {
    const r = await runPipeline(
      { id: "r-bad", originalLines: ["Musterweg 4", "Berlin", "DE"] },
      {
        pack: CBPR,
        charset: null,
        dataset: {
          lookup: async () => [
            {
              element: "TwnNm",
              value: "Munich",
              provenance: { kind: "span", span: { start: 12, end: 18 } },
            },
          ],
        },
      },
    );
    expect(r.proposal.fields.map((f) => f.element)).toEqual(["Ctry"]);
    expect(r.proposal.rejected.map((x) => x.reason)).toEqual(["span.mismatch"]);
  });
});

describe("registry and group indexes", () => {
  it("the registry is the two frozen group indexes, in order", () => {
    expect(PARSERS).toEqual([...ASIA_MIDEAST_BRAZIL_PARSERS, ...EUROPE_US_PARSERS]);
    expect(Object.isFrozen(PARSERS)).toBe(true);
    expect(Object.isFrozen(ASIA_MIDEAST_BRAZIL_PARSERS)).toBe(true);
    expect(Object.isFrozen(EUROPE_US_PARSERS)).toBe(true);
  });
  it("parsersFor keeps registry order and filters by country", () => {
    const a = townParser("JP", 0);
    const b = { ...townParser("DE", 0), id: "b" };
    const c = { ...townParser("JP", 1), id: "c" };
    expect(parsersFor("JP", [a, b, c]).map((p) => p.id)).toEqual(["test.town", "c"]);
  });
});

describe("chromium format with ZZ defaults", () => {
  it("a country's own fmt/require win; a missing field comes from ZZ", () => {
    const de = countryFormat("DE");
    expect(de?.fmt).toBe("%N%n%O%n%A%n%Z %C");
    expect(de?.require).toBe("ACZ");
    expect(de?.from.require).toBe("DE");
    // IE and PH have no `require` in chromium-i18n (BL-01 7130373907): ZZ supplies "AC".
    expect(chromiumRecord("IE")?.require).toBeUndefined();
    expect(countryFormat("IE")?.require).toBe("AC");
    expect(countryFormat("IE")?.from.require).toBe("ZZ");
    expect(countryFormat("PH")?.require).toBe("AC");
    expect(countryFormat("XX")).toBeNull();
  });
  it("missingRequired maps chromium require letters to elements", () => {
    expect(missingRequired(countryFormat("US"), [])).toEqual([
      "Ctry",
      "TwnNm",
      "CtrySubDvsn",
      "PstCd",
    ]);
    expect(missingRequired(null, [])).toEqual(["Ctry"]);
  });
});
