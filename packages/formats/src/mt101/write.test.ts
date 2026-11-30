/**
 * MT101 writer (M2-04): AC 4 (a 40-character street → `mt101.value_too_long`, output identical to
 * the input), the line layout of 59F/50F, `mt101.charset`, and `spliceField`.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { charsetFinding, nonXCharacters } from "./charset.js";
import { readMt101 } from "./read.js";
import { MT101_FINDINGS, type Mt101Party } from "./types.js";
import {
  renderField,
  renderField50F,
  renderField59F,
  rewriteField,
  spliceField,
  spliceFields,
} from "./write.js";

const FIXTURES = new URL("../../../../fixtures/ingest/mt101/", import.meta.url);
const fixture = (file: string) => new Uint8Array(readFileSync(new URL(file, FIXTURES)));
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));
const text = (b: Uint8Array) => new TextDecoder().decode(b);

function firstParty(file: string, tagOption: string): { bytes: Uint8Array; party: Mt101Party } {
  const bytes = fixture(file);
  const r = readMt101(bytes);
  if (!r.ok) throw new Error("read failed");
  const party = r.parties.find((p) => `${p.location.tag}${p.location.option}` === tagOption);
  if (!party) throw new Error(`no ${tagOption}`);
  return { bytes, party };
}

describe("AC 4: a value that cannot fit is refused, never shortened", () => {
  it("AC 4: a 59F built from fields with a 40-character street yields mt101.value_too_long and the output is identical to the input", () => {
    const { bytes, party } = firstParty("seq-a-ordering-customer-crlf.txt", "59F");
    const street = "KOENIGIN-LUISE-STRASSE DER BEISPIELE AB"; // 39 + 1 below
    const street40 = `${street}C`;
    expect(Array.from(street40)).toHaveLength(40);
    const rendered = renderField59F(party.account, ["MUSTER WERKZEUG GMBH"], {
      StrtNm: street40,
      TwnNm: "BERLIN",
      PstCd: "10115",
      Ctry: "DE",
    });
    expect(rendered.ok).toBe(false);
    if (rendered.ok) return;
    expect(rendered.findings).toEqual([
      { code: MT101_FINDINGS.valueTooLong, target: "StrtNm", length: 40, limit: 33 },
    ]);
    const out = rewriteField(bytes, party.location, rendered);
    expect(same(out.bytes, bytes)).toBe(true);
    expect(out.findings).toEqual(rendered.findings);
    // No finding carries the value itself.
    expect(JSON.stringify(out.findings)).not.toContain("KOENIGIN");
  });

  it("refuses a fifth coded line and a 36-character account line", () => {
    const five = renderField59F("ACC", ["NAME"], {
      StrtNm: "MAIN STREET",
      BldgNm: "TOWER",
      PstBx: "PO BOX 1",
      TwnNm: "TOWN",
      Ctry: "DE",
    });
    expect(five).toEqual({
      ok: false,
      findings: [{ code: MT101_FINDINGS.valueTooLong, target: "lines", length: 5, limit: 4 }],
    });
    const account = "A".repeat(35); // "/" + 35 = 36
    const long = renderField59F(account, ["NAME"], { TwnNm: "TOWN", Ctry: "DE" });
    expect(long).toEqual({
      ok: false,
      findings: [{ code: MT101_FINDINGS.valueTooLong, target: "account", length: 36, limit: 35 }],
    });
    // 34 characters + "/" = 35 fits.
    expect(renderField59F("A".repeat(34), ["NAME"], { TwnNm: "TOWN", Ctry: "DE" }).ok).toBe(true);
  });

  it("needs a town and a country for the 3/ line", () => {
    expect(renderField59F(null, ["NAME"], { StrtNm: "MAIN STREET 1", Ctry: "DE" })).toEqual({
      ok: false,
      findings: [{ code: MT101_FINDINGS.townCountryRequired, target: "TwnNm" }],
    });
  });
});

describe("renderField59F / renderField50F layout", () => {
  it("street and number on one line when they fit; 3/CC/PostCode Town; the message's EOL", () => {
    const r = renderField59F("SYNTHACC00020002", ["MUSTER WERKZEUG GMBH"], {
      StrtNm: "BEISPIELWEG",
      BldgNb: "12",
      PstCd: "10115",
      TwnNm: "BERLIN",
      Ctry: "DE",
    });
    expect(r).toEqual({
      ok: true,
      lines: [
        "/SYNTHACC00020002",
        "1/MUSTER WERKZEUG GMBH",
        "2/BEISPIELWEG 12",
        "3/DE/10115 BERLIN",
      ],
      text: ":59F:/SYNTHACC00020002\r\n1/MUSTER WERKZEUG GMBH\r\n2/BEISPIELWEG 12\r\n3/DE/10115 BERLIN",
    });
    const lf = renderField59F(null, ["N"], { TwnNm: "LYON", Ctry: "FR" }, { eol: "\n" });
    expect(lf.ok && lf.text).toBe(":59F:1/N\n3/FR/LYON");
  });

  it("street and number on two lines when together they pass 33 characters", () => {
    const street = "A".repeat(30);
    const r = renderField59F(null, ["N"], {
      StrtNm: street,
      BldgNb: "123",
      TwnNm: "T",
      Ctry: "DE",
    });
    expect(r.ok && r.lines).toEqual(["1/N", `2/${street}`, "2/123", "3/DE/T"]);
  });

  it("50F keeps a party identifier first line verbatim", () => {
    const r = renderField50F("IDNO/GB/SYNTH00012345", ["JANE EXAMPLE"], {
      StrtNm: "FICTION ROAD",
      BldgNb: "9",
      TwnNm: "SAMPLEBURY",
      Ctry: "GB",
    });
    expect(r.ok && r.text).toBe(
      ":50F:IDNO/GB/SYNTH00012345\r\n1/JANE EXAMPLE\r\n2/FICTION ROAD 9\r\n3/GB/SAMPLEBURY",
    );
  });

  it("a character outside SWIFT X is mt101.charset, never replaced", () => {
    const r = renderField59F(null, ["MÜLLER & SÖHNE"], { TwnNm: "KÖLN", Ctry: "DE" });
    expect(r).toEqual({
      ok: false,
      findings: [
        { code: MT101_FINDINGS.charset, target: "name", characters: ["Ü", "&", "Ö"] },
        { code: MT101_FINDINGS.charset, target: "TwnNm", characters: ["Ö"] },
      ],
    });
    expect(nonXCharacters("東京\tA\u00a0")).toEqual(["東", "京", "\t", "\u00a0"]);
    expect(charsetFinding("x", "ABC 123/-?:().,'+")).toBeUndefined();
  });
});

describe("spliceField", () => {
  it("replaces exactly one field and leaves every other byte, the EOL after it included", () => {
    const { bytes, party } = firstParty("seq-a-ordering-customer-crlf.txt", "59");
    const rendered = renderField59F(party.account, ["SOCIETE EXEMPLE SARL"], {
      AdrLine: ["C/O CABINET IMAGINAIRE"],
      PstBx: "BP 4521",
      PstCd: "75001",
      TwnNm: "PARIS",
      Ctry: "FR",
    });
    if (!rendered.ok) throw new Error(JSON.stringify(rendered.findings));
    const out = rewriteField(bytes, party.location, rendered);
    const { byteStart, byteEnd } = party.location;
    expect(same(out.bytes.subarray(0, byteStart), bytes.subarray(0, byteStart))).toBe(true);
    const tail = bytes.subarray(byteEnd);
    expect(same(out.bytes.subarray(out.bytes.length - tail.length), tail)).toBe(true);
    expect(text(out.bytes)).toContain(
      ":59F:/SYNTHACC00030003\r\n1/SOCIETE EXEMPLE SARL\r\n2/BP 4521\r\n2/C/O CABINET IMAGINAIRE\r\n3/FR/75001 PARIS\r\n:71A:SHA",
    );
    // The result reads back as a 59F with the same location start.
    const again = readMt101(out.bytes);
    if (!again.ok) throw new Error("re-read failed");
    expect(again.parties.find((p) => p.location.byteStart === byteStart)?.location.option).toBe(
      "F",
    );
  });

  it("re-emitting every field of every fixture returns the original bytes", () => {
    for (const file of [
      "seq-a-ordering-customer-crlf.txt",
      "seq-b-ordering-customers-crlf.txt",
      "two-messages-crlf.txt",
    ]) {
      const bytes = fixture(file);
      const r = readMt101(bytes);
      if (!r.ok) throw new Error("read failed");
      const edits = r.messages.flatMap((m) =>
        m.fields.map((f) => ({
          location: f.location,
          text: renderField(f.location, f.lines, m.eol),
        })),
      );
      expect(same(spliceFields(bytes, edits), bytes)).toBe(true);
    }
  });

  it("refuses a range outside the file and overlapping ranges", () => {
    const b = new Uint8Array([1, 2, 3]);
    expect(() => spliceField(b, { byteStart: 2, byteEnd: 4 }, "x")).toThrow(RangeError);
    expect(() =>
      spliceFields(b, [
        { location: { byteStart: 0, byteEnd: 2 }, text: "a" },
        { location: { byteStart: 1, byteEnd: 3 }, text: "b" },
      ]),
    ).toThrow(RangeError);
  });
});
