// Examples for the country-only stage and core-minimal@0.1.0 (M1-07). Synthetic addresses.
import { describe, expect, it } from "vitest";
import {
  CORE_MINIMAL,
  CORE_MINIMAL_REF,
  checkCoreMinimal,
  detectCountry,
  proposeCountry,
} from "../src/index.js";

const ID = "00000000-0000-4000-8000-000000000008";
const ctry = (lines: string[]) =>
  proposeCountry({ id: ID, originalLines: lines }, CORE_MINIMAL).proposal.fields.find(
    (f) => f.element === "Ctry",
  );

describe("country-only structuring (M1-07)", () => {
  it("an upper-case alpha-2 line is a span", () => {
    const f = ctry(["Musterstrasse 1", "10115 Berlin", "DE"]);
    expect(f?.value).toBe("DE");
    expect(f?.provenance).toEqual({ kind: "span", span: { start: 29, end: 31 } });
  });

  it("a lower-case alpha-2 line is case.upper of its span", () => {
    const f = ctry(["1 Example Road", "fr"]);
    expect(f?.value).toBe("FR");
    expect(f?.provenance).toEqual({
      kind: "transform",
      transform: { id: "case.upper", version: 1 },
      source: { start: 15, end: 17 },
    });
  });

  it("an upper-case alpha-2 last token counts; a lower-case one inside a line does not", () => {
    expect(ctry(["Via Esempio 5, 00100 Roma IT"])?.value).toBe("IT");
    expect(ctry(["Calle de Prueba 3 es"])).toBeUndefined();
    expect(ctry(["12 Main Street in town"])).toBeUndefined();
  });

  it("a name or alpha-3 alone gives no Ctry (country-alias arrives in M2-10)", () => {
    expect(detectCountry(["Example Lane 2", "Germany"]).outcome).toBe("not_coded");
    expect(detectCountry(["Example Lane 2", "DEU"]).outcome).toBe("not_coded");
    expect(ctry(["Example Lane 2", "Berlin, Germany"])).toBeUndefined();
  });

  it("a name agreeing with the code keeps the code; two countries give nothing", () => {
    expect(ctry(["Example Lane 2, Germany", "DE"])?.value).toBe("DE");
    expect(detectCountry(["Example Lane 2, France", "DE"]).outcome).toBe("ambiguous");
    expect(ctry(["Example Lane 2, France", "DE"])).toBeUndefined();
  });

  it("no country: no Ctry", () => {
    expect(detectCountry(["Unit 4", "Sample Park"]).outcome).toBe("none");
    expect(detectCountry([]).outcome).toBe("none");
  });

  it("offsets are into the NFC input (a decomposed line before the code)", () => {
    const f = ctry(["München", "DE"]);
    expect(f?.provenance).toEqual({ kind: "span", span: { start: 8, end: 10 } });
  });
});

describe("core-minimal@0.1.0 (M1-07)", () => {
  it("is named and described", () => {
    expect(CORE_MINIMAL_REF).toBe("core-minimal@0.1.0");
    expect(CORE_MINIMAL.description).toBe("structural checks only; no bank rules");
  });

  it("finds ctry.missing and twnnm.missing in check order, for both forms", () => {
    for (const form of ["hybrid", "structured"] as const) {
      expect(checkCoreMinimal([], form).map((f) => f.ruleId)).toEqual([
        "ctry.missing",
        "twnnm.missing",
      ]);
      expect(checkCoreMinimal([{ element: "Ctry", value: "DE" }], form)).toEqual([
        { ruleId: "twnnm.missing", element: "TwnNm" },
      ]);
      expect(
        checkCoreMinimal(
          [
            { element: "Ctry", value: "DE" },
            { element: "TwnNm", value: "Berlin" },
          ],
          form,
        ),
      ).toEqual([]);
    }
  });
});
