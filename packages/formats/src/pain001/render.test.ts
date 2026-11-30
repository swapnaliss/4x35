/**
 * `renderPostalAddress` and the XSD sequence table (M2-03). AC 5: a .03 address with an element
 * PostalAddress6 lacks is refused naming the element, and a value one character over its XSD length
 * is refused, never truncated. Plus sequence order, escaping, layout reuse and the agreement with
 * M2-06's element map.
 */
import {
  ELEMENT_MAP,
  type MapElement,
  MESSAGE_VERSIONS,
  type MessageVersion,
  maxLengthIn,
  type PlacedElement,
} from "@4x35/core";
import { describe, expect, it } from "vitest";
import { orderEntry, POSTAL_ADDRESS_ORDER } from "./postal-address-order.js";
import { readPain001 } from "./read.js";
import { escapeText, RenderError, renderPostalAddress } from "./render.js";

const el = (element: string, value: string): PlacedElement => ({
  element: element as MapElement,
  value,
});
const flat = { prefix: "", indent: "", eol: "" };

function refusal(fn: () => unknown): RenderError {
  try {
    fn();
  } catch (e) {
    if (e instanceof RenderError) return e;
    throw e;
  }
  throw new Error("expected a RenderError");
}

describe("renderPostalAddress: refusals (AC 5)", () => {
  for (const name of ["BldgNm", "Flr", "PstBx", "Room", "TwnLctnNm", "DstrctNm"]) {
    it(`.03 refuses ${name} and names it`, () => {
      const e = refusal(() =>
        renderPostalAddress(
          [el("TwnNm", "Oslo"), el(name, "X"), el("Ctry", "NO")],
          "pain.001.001.03",
          flat,
        ),
      );
      expect(e.code).toBe("element.unavailable_in_version");
      expect(e.element).toBe(name);
      expect(e.message).toContain(name);
      // .09 has it.
      expect(() => renderPostalAddress([el(name, "X")], "pain.001.001.09", flat)).not.toThrow();
    });
  }

  for (const version of ["pain.001.001.03", "pain.001.001.09"] as const) {
    for (const entry of POSTAL_ADDRESS_ORDER[version].sequence) {
      if (entry.max === null || entry.element === "Ctry") continue;
      it(`${version} ${entry.element}: ${entry.max} characters render, ${entry.max + 1} are refused (never truncated)`, () => {
        // Code points, not UTF-16 units: an astral character counts once.
        const at = "𝔸".repeat(entry.max as number);
        const xml = renderPostalAddress([el(entry.element, at)], version, flat);
        expect(xml).toContain(at);
        const e = refusal(() => renderPostalAddress([el(entry.element, `${at}a`)], version, flat));
        expect(e.code).toBe("length.exceeded");
        expect(e.element).toBe(entry.element);
        expect(e.params).toEqual({ max: entry.max, length: (entry.max as number) + 1 });
      });
    }
  }

  it("refuses .12 (read only), an empty value, a repeat, an 8th AdrLine, a bad Ctry and XML-illegal characters", () => {
    expect(refusal(() => renderPostalAddress([], "pain.001.001.12", flat)).code).toBe(
      "version.read_only",
    );
    expect(
      refusal(() => renderPostalAddress([el("TwnNm", "")], "pain.001.001.09", flat)).code,
    ).toBe("value.empty");
    expect(
      refusal(() =>
        renderPostalAddress([el("TwnNm", "A"), el("TwnNm", "B")], "pain.001.001.09", flat),
      ).code,
    ).toBe("element.repeated");
    const eight = Array.from({ length: 8 }, (_, i) => el("AdrLine", `line ${i}`));
    expect(refusal(() => renderPostalAddress(eight, "pain.001.001.09", flat)).code).toBe(
      "adrline.limit_exceeded",
    );
    expect(() => renderPostalAddress(eight.slice(0, 7), "pain.001.001.09", flat)).not.toThrow();
    expect(
      refusal(() => renderPostalAddress([el("Ctry", "no")], "pain.001.001.09", flat)).code,
    ).toBe("value.pattern");
    expect(
      refusal(() => renderPostalAddress([el("Ctry", "NOR")], "pain.001.001.09", flat)).code,
    ).toBe("length.exceeded");
    for (const bad of ["a\u0001b", "a￾b", "a\uD800b"]) {
      expect(
        refusal(() => renderPostalAddress([el("StrtNm", bad)], "pain.001.001.09", flat)).code,
      ).toBe("value.invalid_character");
    }
    expect(refusal(() => renderPostalAddress([el("Foo", "x")], "pain.001.001.09", flat)).code).toBe(
      "element.unavailable_in_version",
    );
  });
});

describe("renderPostalAddress: output", () => {
  it("emits the XSD sequence order whatever the input order; AdrLine keep their order, last", () => {
    const xml = renderPostalAddress(
      [
        el("AdrLine", "second"),
        el("Ctry", "DE"),
        el("AdrLine", "third"),
        el("TwnNm", "Berlin"),
        el("BldgNb", "7"),
        el("StrtNm", "Beispielweg"),
        el("PstCd", "10115"),
      ],
      "pain.001.001.03",
      flat,
    );
    expect(xml).toBe(
      "<PstlAdr><StrtNm>Beispielweg</StrtNm><BldgNb>7</BldgNb><PstCd>10115</PstCd>" +
        "<TwnNm>Berlin</TwnNm><Ctry>DE</Ctry><AdrLine>second</AdrLine><AdrLine>third</AdrLine></PstlAdr>",
    );
  });

  it("escapes & < > and CR/LF/TAB so a parser returns the value exactly", () => {
    const value = `A & B <C> "D" 'E'\tF\r\nG`;
    expect(escapeText(value)).toBe(`A &amp; B &lt;C&gt; "D" 'E'&#9;F&#13;&#10;G`);
    const xml = renderPostalAddress([el("StrtNm", value)], "pain.001.001.09", {
      prefix: "",
      indent: "",
      eol: "",
    });
    const doc = `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09"><CstmrCdtTrfInitn><GrpHdr><MsgId>M</MsgId><InitgPty><Nm>N</Nm>${xml}</InitgPty></GrpHdr></CstmrCdtTrfInitn></Document>`;
    const r = readPain001(new TextEncoder().encode(doc));
    if (!r.ok) throw new Error(JSON.stringify(r.findings));
    expect(r.document.parties[0]?.originalLines).toEqual([value]);
  });

  it("reuses the prefix, indentation and EOL of the replaced element", () => {
    const xml = renderPostalAddress([el("TwnNm", "Oslo"), el("Ctry", "NO")], "pain.001.001.09", {
      prefix: "ns2",
      indent: "\t\t",
      childIndent: "\t\t\t",
      eol: "\r\n",
    });
    expect(xml).toBe(
      "<ns2:PstlAdr>\r\n\t\t\t<ns2:TwnNm>Oslo</ns2:TwnNm>\r\n\t\t\t<ns2:Ctry>NO</ns2:Ctry>\r\n\t\t</ns2:PstlAdr>",
    );
    // No child indent known: one step deeper than the element, tab when it is indented with tabs.
    expect(
      renderPostalAddress([el("Ctry", "NO")], "pain.001.001.09", {
        prefix: "",
        indent: "    ",
        eol: "\n",
      }),
    ).toBe("<PstlAdr>\n      <Ctry>NO</Ctry>\n    </PstlAdr>");
    expect(renderPostalAddress([], "pain.001.001.03", flat)).toBe("<PstlAdr/>");
  });
});

describe("postal-address-order agrees with M2-06's element map", () => {
  for (const version of MESSAGE_VERSIONS as readonly MessageVersion[]) {
    it(`${version}: same elements, same order, same lengths`, () => {
      const order = POSTAL_ADDRESS_ORDER[version];
      const map = ELEMENT_MAP[version];
      expect(order.addressType).toBe(map.addressType);
      const structured = order.sequence.filter(
        (s) =>
          s.element !== "AdrLine" &&
          s.element !== "AdrTp" &&
          s.element !== "Dept" &&
          s.element !== "SubDept",
      );
      expect(structured.map((s) => s.element)).toEqual(map.elements.map((m) => m.element));
      for (const m of map.elements) {
        expect(orderEntry(version, m.element)?.max).toBe(maxLengthIn(version, m.element));
      }
      expect(orderEntry(version, "AdrLine")).toMatchObject({
        max: map.adrLine.max,
        maxOccurs: map.adrLine.maxOccurs,
      });
    });
  }
});
