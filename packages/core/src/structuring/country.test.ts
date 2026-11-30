// Country detection (M2-10 AC 3): every fixture in fixtures/structuring/country/ yields the expected
// Ctry and provenance kind, and every proposed Ctry passes the Proposal constructor. All parties in
// the fixtures are fictional.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildProposal } from "../proposal.js";
import { nfc } from "../provenance.js";
import {
  COUNTRY_CONFLICT,
  COUNTRY_UNKNOWN,
  detectCountry,
  POSTCODE_SHAPE_RULE,
} from "./country.js";

const DIR = fileURLToPath(new URL("../../../../fixtures/structuring/country/", import.meta.url));

interface Fixture {
  id: string;
  originalLines: string[];
  countryLine?: number;
  mtOptionF?: boolean;
  expect: {
    ctry: string | null;
    kind?: "span" | "transform" | "inferred";
    transform?: string;
    rule?: string;
    finding?: string;
  };
}

const files = readdirSync(DIR).filter((f) => f.endsWith(".jsonl"));
const fixtures: Array<Fixture & { file: string }> = files.flatMap((file) =>
  readFileSync(join(DIR, file), "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => ({ ...(JSON.parse(l) as Fixture), file })),
);

const PACK = { id: "core-minimal", version: "0.1.0" };

describe("country fixtures (AC 3)", () => {
  it("covers code, name, alias, postcode shape, conflict, absent and five scripts", () => {
    expect(files.sort()).toEqual([
      "absent.jsonl",
      "by-alias.jsonl",
      "by-code.jsonl",
      "by-name.jsonl",
      "by-postcode.jsonl",
      "conflict.jsonl",
      "scripts.jsonl",
    ]);
    expect(new Set(fixtures.map((f) => f.id)).size).toBe(fixtures.length);
  });

  it.each(fixtures.map((f) => [`${f.file} · ${f.id}`, f] as const))("%s", (_name, f) => {
    const d = detectCountry({
      originalLines: f.originalLines,
      countryLine: f.countryLine ?? null,
      mtOptionF: f.mtOptionF ?? false,
    });
    if (f.expect.ctry === null) {
      expect(d.candidate).toBeNull();
      expect(d.finding?.ruleId).toBe(f.expect.finding);
      return;
    }
    expect(d.finding).toBeNull();
    expect(d.candidate?.value).toBe(f.expect.ctry);
    const p = d.candidate?.provenance;
    expect(p?.kind).toBe(f.expect.kind);
    if (p?.kind === "transform")
      expect(p.transform).toEqual({ id: f.expect.transform, version: 1 });
    if (p?.kind === "inferred") expect(p.ruleId).toBe(f.expect.rule);
    // The constructor accepts it: the provenance replays on the NFC input.
    const proposal = buildProposal(
      { id: f.id, originalLines: f.originalLines },
      PACK,
      d.candidate ? [d.candidate] : [],
    );
    expect(proposal.rejected).toEqual([]);
    expect(proposal.fields.map((x) => [x.element, x.value])).toEqual([["Ctry", f.expect.ctry]]);
  });
});

describe("the three AC 3 examples", () => {
  it("P.R. CHINA -> CN through country-alias", () => {
    const d = detectCountry({ originalLines: ["88 Example Road", "P.R. CHINA"] });
    expect(d.candidate).toEqual({
      element: "Ctry",
      value: "CN",
      provenance: {
        kind: "transform",
        transform: { id: "country-alias", version: 1 },
        source: { start: 16, end: 26 },
      },
    });
  });
  it("a German postcode shape alone -> DE, inferred", () => {
    const d = detectCountry({ originalLines: ["Musterweg 4", "D-10115 Berlin"] });
    expect(d.candidate?.value).toBe("DE");
    expect(d.candidate?.provenance).toEqual({
      kind: "inferred",
      ruleId: POSTCODE_SHAPE_RULE,
      from: { span: { start: 12, end: 19 } },
    });
  });
  it("DE on the last line plus FRANCE -> no Ctry and country.conflict", () => {
    const d = detectCountry({ originalLines: ["1 Rue X", "75002 PARIS, FRANCE", "DE"] });
    expect(d.outcome).toBe("conflict");
    expect(d.candidate).toBeNull();
    expect(d.finding).toMatchObject({ ruleId: COUNTRY_CONFLICT, target: { element: "Ctry" } });
  });
});

describe("signal rules", () => {
  it("offsets index the NFC input", () => {
    const lines = ["Genève", "CH"];
    const d = detectCountry({ originalLines: lines });
    const p = d.candidate?.provenance;
    expect(p?.kind).toBe("span");
    if (p?.kind === "span")
      expect(nfc(lines.join("\n")).slice(p.span.start, p.span.end)).toBe("CH");
  });
  it("a lower-case code inside a line is not a country; upper case as the last token is", () => {
    expect(detectCountry({ originalLines: ["Example 1", "Milano it"] }).outcome).toBe("unknown");
    expect(detectCountry({ originalLines: ["Example 1", "MILANO IT"] }).candidate?.value).toBe(
      "IT",
    );
  });
  it("a subdivision after a comma (US state) is not a country", () => {
    for (const t of ["Atlanta, Georgia", "Dover, DE", "Los Angeles, CA"]) {
      expect(detectCountry({ originalLines: ["1 Example Ave", t] }).outcome).toBe("unknown");
    }
  });
  it("the postcode shape is not used when an explicit signal exists", () => {
    const d = detectCountry({ originalLines: ["Musterweg 4", "D-10115 Berlin", "AT"] });
    expect(d.candidate?.value).toBe("AT");
    expect(d.candidate?.provenance.kind).toBe("span");
  });
  it("a mapped line that is not a country gives no mapped signal", () => {
    const d = detectCountry({ originalLines: ["Example 1", "Nowhere"], countryLine: 1 });
    expect(d.outcome).toBe("unknown");
    expect(d.finding?.ruleId).toBe(COUNTRY_UNKNOWN);
  });
  it("MT101 3/ lines are read only when the record is option F", () => {
    const lines = ["2/RUA EXEMPLO 5", "3/PT/LISBOA"];
    expect(detectCountry({ originalLines: lines, mtOptionF: true }).candidate?.value).toBe("PT");
    expect(detectCountry({ originalLines: lines }).outcome).toBe("unknown");
  });
  it("is deterministic", () => {
    const lines = ["88 Example Road", "Pudong, Shanghai 200120", "P.R. CHINA"];
    expect(detectCountry({ originalLines: lines })).toEqual(
      detectCountry({ originalLines: lines }),
    );
  });
});
