/**
 * Feature: parsers-europe-us. The named examples from M2-13's AC 4 and AC 5, plus the pipeline
 * wiring: the seven parsers run through `runPipeline` from the registry.
 */
import { describe, expect, it } from "vitest";
import { buildProposal, type Proposal } from "../../../proposal.js";
import { runPipeline } from "../../pipeline.js";
import { PARSERS, parsersFor } from "../registry.js";
import type { Parser } from "../types.js";
import { parserInputFor } from "./common.js";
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
