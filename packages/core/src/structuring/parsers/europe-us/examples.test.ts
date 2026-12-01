/**
 * Feature: parsers-europe-us. The named examples from M2-13's AC 4 and AC 5, plus the pipeline
 * wiring: the seven parsers run through `runPipeline` from the registry.
 */
import { describe, expect, it } from "vitest";
import { buildProposal, type Proposal } from "../../../proposal.js";
import { runPipeline } from "../../pipeline.js";
import { PARSERS, parsersFor } from "../registry.js";
import type { Parser } from "../types.js";
import { addressLines, Collector, parserInputFor, postcodeOf } from "./common.js";
import {
  DE_PARSER,
  ES_PARSER,
  EUROPE_US_PARSERS,
  FR_PARSER,
  GB_PARSER,
  IT_PARSER,
  NL_PARSER,
  US_PARSER,
} from "./index.js";

const PACK = { id: "cbpr-plus-generic", version: "1.0.0" };

function run(parser: Parser, lines: string[], country: string): Proposal {
  const input = parserInputFor(lines, country);
  return buildProposal({ id: "r1", originalLines: lines }, PACK, parser.parse(input));
}

function fields(p: Proposal): Record<string, string> {
  return Object.fromEntries(p.fields.map((f) => [f.element, f.value]));
}

describe("M2-13 AC 4: the storyboard German address", () => {
  it("WACHOLDERWEG 52A / D-10115 BERLIN -> StrtNm, BldgNb, TwnNm (span) and PstCd (postcode-format)", () => {
    const p = run(DE_PARSER, ["WACHOLDERWEG 52A", "D-10115 BERLIN"], "DE");
    expect(p.rejected).toEqual([]);
    expect(fields(p)).toEqual({
      StrtNm: "WACHOLDERWEG",
      BldgNb: "52A",
      PstCd: "10115",
      TwnNm: "BERLIN",
    });
    const by = Object.fromEntries(p.fields.map((f) => [f.element, f.provenance]));
    expect(by.StrtNm).toEqual({ kind: "span", span: { start: 0, end: 12 } });
    expect(by.BldgNb).toEqual({ kind: "span", span: { start: 13, end: 16 } });
    expect(by.TwnNm).toEqual({ kind: "span", span: { start: 25, end: 31 } });
    expect(by.PstCd).toEqual({
      kind: "transform",
      transform: { id: "postcode-format.de", version: 1 },
      source: { start: 17, end: 24 },
    });
  });
});

describe("M2-13 AC 5: abbreviations kept, GB special postcodes", () => {
  it("HAUPTSTR. 5 keeps HAUPTSTR. as the street value (no expansion)", () => {
    const p = run(DE_PARSER, ["MUSTERMANN GMBH", "HAUPTSTR. 5", "80331 MUENCHEN"], "DE");
    expect(fields(p)).toMatchObject({ StrtNm: "HAUPTSTR.", BldgNb: "5", PstCd: "80331" });
  });

  it("GIR 0AA yields PstCd GIR 0AA", () => {
    const p = run(GB_PARSER, ["GIRO HOLDINGS LTD", "1 BRIDGE ROAD", "BOOTLE", "GIR 0AA"], "GB");
    expect(p.rejected).toEqual([]);
    expect(fields(p)).toEqual({
      StrtNm: "BRIDGE ROAD",
      BldgNb: "1",
      PstCd: "GIR 0AA",
      TwnNm: "BOOTLE",
    });
  });

  it("a BFPO number yields PstCd BFPO 61", () => {
    const p = run(GB_PARSER, ["SGT A EXAMPLE", "UNIT 9 SUPPORT", "BFPO 61"], "GB");
    expect(fields(p).PstCd).toBe("BFPO 61");
  });
});

describe("registry wiring", () => {
  it("EUROPE_US_PARSERS holds the seven parsers, each found by its country", () => {
    expect(EUROPE_US_PARSERS.map((p) => p.id)).toEqual([
      "parser.de",
      "parser.gb",
      "parser.us",
      "parser.fr",
      "parser.nl",
      "parser.es",
      "parser.it",
    ]);
    for (const p of [DE_PARSER, GB_PARSER, US_PARSER, FR_PARSER, NL_PARSER, ES_PARSER, IT_PARSER]) {
      expect(parsersFor(p.countries[0] as string, PARSERS)).toContain(p);
    }
  });

  it("runPipeline runs the DE parser after the country stage", async () => {
    const lines = ["MUSTER GMBH", "WACHOLDERWEG 52A", "10115 BERLIN", "GERMANY"];
    const { proposal } = await runPipeline(
      { id: "p1", originalLines: lines },
      { pack: PACK, charset: null },
    );
    expect(proposal.rejected).toEqual([]);
    expect(fields(proposal)).toEqual({
      StrtNm: "WACHOLDERWEG",
      BldgNb: "52A",
      PstCd: "10115",
      TwnNm: "BERLIN",
      Ctry: "DE",
    });
  });
});

describe("common.ts helpers", () => {
  it("addressLines skips the country line, account, C/O, country-only and option F 1/ lines", () => {
    const lines = [
      "1/ACME GMBH",
      "/DE00123",
      "C/O A. TEST",
      "2/HAUPTSTR. 5",
      "3/DE/10115 BERLIN",
      "GERMANY",
    ];
    const kept = addressLines(parserInputFor(lines, "DE", { mtOptionF: true }));
    expect(kept.map((l) => [l.index, l.content.text])).toEqual([
      [3, "HAUPTSTR. 5"],
      [4, "10115 BERLIN"],
    ]);
    const labelled = addressLines(
      parserInputFor(["A STR. 1", "10115 BERLIN", "XX"], "DE", { countryLine: 2 }),
    );
    expect(labelled.map((l) => l.index)).toEqual([0, 1]);
  });

  it("postcodeOf: transform when it changes the text, span as written, otherwise nothing", () => {
    const seg = (text: string) => ({ start: 0, end: text.length, text });
    expect(postcodeOf("NL", seg("1012 AB"))?.provenance.kind).toBe("span");
    expect(postcodeOf("NL", seg("1012ab"))).toMatchObject({
      value: "1012 AB",
      provenance: { kind: "transform", transform: { id: "postcode-format.nl", version: 1 } },
    });
    expect(postcodeOf("DE", seg("DE-10115"))).toBeNull();
    expect(postcodeOf("US", seg("1234"))).toBeNull();
  });

  it("Collector drops an element offered twice and two candidates that share characters", () => {
    const span = (element: "TwnNm" | "PstCd" | "StrtNm", start: number, end: number) => ({
      element,
      value: "x".repeat(end - start),
      provenance: { kind: "span" as const, span: { start, end } },
    });
    const c = new Collector();
    c.add(span("TwnNm", 0, 3));
    c.add(span("TwnNm", 5, 8));
    c.add(span("PstCd", 10, 15));
    c.add(span("StrtNm", 12, 20));
    expect(c.emit()).toEqual([]);
  });
});
