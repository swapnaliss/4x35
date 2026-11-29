import { describe, expect, it } from "vitest";
import { ELEMENT_MAX_LENGTH } from "../elements.js";
import {
  ELEMENT_MAP,
  MESSAGE_VERSIONS,
  maxLengthIn,
  type PlacementPack,
  place,
  type RuleAddress,
} from "./element-map.js";

const pack = (overflow: boolean): PlacementPack => ({
  id: "_unit",
  version: "0.0.1",
  messageVersions: {
    "pain.001.001.03": { forms: ["structured", "hybrid"], adrLineOverflow: overflow },
    "pain.001.001.09": { forms: ["structured", "hybrid"], adrLineOverflow: overflow },
    "pain.001.001.12": { forms: ["structured", "hybrid"], adrLineOverflow: overflow },
  },
});

const withDistrict: RuleAddress = {
  fields: { StrtNm: "Calle Mayor", BldgNb: "5", TwnNm: "Madrid", DstrctNm: "Centro", Ctry: "ES" },
  adrLine: [],
};

describe("place: AC 5 (DstrctNm in pain.001.001.03)", () => {
  it("hybrid with overflow allowed puts DstrctNm in an AdrLine", () => {
    const out = place(withDistrict, "pain.001.001.03", "hybrid", pack(true));
    expect(out.findings).toEqual([]);
    expect(out.elements).toContainEqual({ element: "AdrLine", value: "Centro" });
    expect(out.elements.some((e) => e.element === "DstrctNm")).toBe(false);
  });

  it("hybrid with overflow not allowed returns element.unavailable_in_version", () => {
    const out = place(withDistrict, "pain.001.001.03", "hybrid", pack(false));
    expect(out.findings.map((f) => [f.code, f.element])).toEqual([
      ["element.unavailable_in_version", "DstrctNm"],
    ]);
    expect(out.elements.some((e) => e.element === "AdrLine")).toBe(false);
  });

  it("structured form returns element.unavailable_in_version", () => {
    const out = place(withDistrict, "pain.001.001.03", "structured", pack(true));
    expect(out.findings.map((f) => [f.code, f.element])).toEqual([
      ["element.unavailable_in_version", "DstrctNm"],
    ]);
    expect(out.findings[0]?.messageKey).toBe("rules.placement.element_unavailable_in_version");
  });

  it("the same address in pain.001.001.09 keeps DstrctNm structured", () => {
    const out = place(withDistrict, "pain.001.001.09", "hybrid", pack(false));
    expect(out.elements).toContainEqual({ element: "DstrctNm", value: "Centro" });
    expect(out.findings).toEqual([]);
  });
});

describe("place: other outcomes", () => {
  it("never truncates: an over-length value is left out with length.exceeded", () => {
    const town = "T".repeat(36);
    const out = place(
      { fields: { TwnNm: town, Ctry: "DE" }, adrLine: [] },
      "pain.001.001.09",
      "structured",
      pack(false),
    );
    expect(out.elements).toEqual([{ element: "Ctry", value: "DE" }]);
    expect(out.findings[0]).toMatchObject({
      code: "length.exceeded",
      element: "TwnNm",
      params: { length: 36, max: 35 },
    });
    // 36 fits PostalAddress27's 140.
    const v12 = place(
      { fields: { TwnNm: town }, adrLine: [] },
      "pain.001.001.12",
      "structured",
      pack(false),
    );
    expect(v12.elements).toEqual([{ element: "TwnNm", value: town }]);
  });

  it("keeps at most 2 AdrLine in hybrid form, then reports the overflow", () => {
    const a: RuleAddress = {
      fields: { TwnNm: "Madrid", Ctry: "ES", Flr: "3", Room: "12" },
      adrLine: ["Edificio Norte"],
    };
    const out = place(a, "pain.001.001.03", "hybrid", pack(true));
    expect(out.elements.filter((e) => e.element === "AdrLine").map((e) => e.value)).toEqual([
      "Edificio Norte",
      "3",
    ]);
    expect(out.findings.map((f) => [f.code, f.element])).toEqual([
      ["element.unavailable_in_version", "Room"],
    ]);
  });

  it("drops an AdrLine that repeats a structured value", () => {
    const a: RuleAddress = { fields: { TwnNm: "Madrid", Ctry: "ES" }, adrLine: ["28013 MADRID"] };
    const out = place(a, "pain.001.001.09", "hybrid", pack(false));
    expect(out.findings.map((f) => f.code)).toEqual(["adrline.duplicates_structured"]);
  });

  it("rejects AdrLine in structured form and a form the pack does not allow", () => {
    const a: RuleAddress = { fields: { TwnNm: "Madrid", Ctry: "ES" }, adrLine: ["Calle Mayor 5"] };
    expect(
      place(a, "pain.001.001.09", "structured", pack(false)).findings.map((f) => f.code),
    ).toEqual(["element.unavailable_in_form"]);
    const hybridOnly: PlacementPack = {
      id: "_unit",
      version: "0.0.1",
      messageVersions: { "pain.001.001.09": { forms: ["hybrid"], adrLineOverflow: false } },
    };
    expect(
      place(
        { fields: { TwnNm: "Madrid" }, adrLine: [] },
        "pain.001.001.09",
        "structured",
        hybridOnly,
      ).findings[0]?.code,
    ).toBe("form.not_allowed_by_pack");
  });

  it("emits structured elements in XSD order whatever the input key order", () => {
    const a: RuleAddress = {
      fields: { Ctry: "DE", TwnNm: "Berlin", StrtNm: "Unter den Linden" },
      adrLine: [],
    };
    expect(
      place(a, "pain.001.001.09", "structured", pack(false)).elements.map((e) => e.element),
    ).toEqual(["StrtNm", "TwnNm", "Ctry"]);
  });
});

describe("ELEMENT_MAP facts (pinned XSDs)", () => {
  it(".09 PostalAddress24 lengths equal the core element lengths (PROJECT.md §1)", () => {
    for (const { element, max } of ELEMENT_MAP["pain.001.001.09"].elements) {
      expect(max, element).toBe(ELEMENT_MAX_LENGTH[element as keyof typeof ELEMENT_MAX_LENGTH]);
    }
    expect(ELEMENT_MAP["pain.001.001.09"].elements).toHaveLength(12);
  });

  it(".03 PostalAddress6 lacks the six elements", () => {
    for (const e of ["BldgNm", "Flr", "PstBx", "Room", "TwnLctnNm", "DstrctNm"] as const) {
      expect(maxLengthIn("pain.001.001.03", e), e).toBeUndefined();
    }
  });

  it(".12 PostalAddress27 adds CareOf and UnitNb and widens five elements to 140", () => {
    expect(maxLengthIn("pain.001.001.12", "CareOf")).toBe(140);
    expect(maxLengthIn("pain.001.001.12", "UnitNb")).toBe(16);
    for (const e of ["StrtNm", "BldgNm", "TwnNm", "TwnLctnNm", "DstrctNm"] as const) {
      expect(maxLengthIn("pain.001.001.12", e), e).toBe(140);
    }
    expect(maxLengthIn("pain.001.001.12", "CtrySubDvsn")).toBe(35);
  });

  it("every version allows AdrLine 70 x 0..7", () => {
    for (const v of MESSAGE_VERSIONS)
      expect(ELEMENT_MAP[v].adrLine).toEqual({ max: 70, maxOccurs: 7 });
  });
});
