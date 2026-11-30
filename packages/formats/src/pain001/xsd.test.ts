/**
 * Offline XSD validation (M2-03, ADR 0010). AC 6: for .03 and .09, a fixture with every `PstlAdr`
 * replaced by a rendered structured address passes `validateXsd`; the unchanged .12 fixture passes
 * for .12. The XSDs come from the build-time cache `schemas/xsd/` (`scripts/fetch-xsd.sh`, M0-04).
 */
import { readFileSync } from "node:fs";
import type { MapElement, MessageVersion, PlacedElement } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { orderIndex } from "./postal-address-order.js";
import { readPain001 } from "./read.js";
import { renderPostalAddress } from "./render.js";
import { splice } from "./splice.js";
import { FIXTURE_DIR } from "./test-support.js";
import { validateXsd, XSD_FILES } from "./xsd.js";

const XSD_DIR = new URL("../../../../schemas/xsd/", import.meta.url);
const xsd = (v: MessageVersion) => readFileSync(new URL(XSD_FILES[v], XSD_DIR), "utf8");
const fixture = (file: string) => new Uint8Array(readFileSync(new URL(file, FIXTURE_DIR)));
const el = (element: string, value: string): PlacedElement => ({
  element: element as MapElement,
  value,
});

type Writable = "pain.001.001.03" | "pain.001.001.09";

/** A structured address with non-ASCII text and characters that need escaping. */
const STRUCTURED: Readonly<Record<Writable, PlacedElement[]>> = {
  "pain.001.001.03": [
    el("Ctry", "DE"),
    el("TwnNm", "München"),
    el("PstCd", "80331"),
    el("StrtNm", "Müller & Söhne <Hof>"),
    el("BldgNb", "27"),
    el("CtrySubDvsn", "Bayern"),
  ],
  "pain.001.001.09": [
    el("StrtNm", "Hauptstraße"),
    el("BldgNb", "27"),
    el("BldgNm", "Exempelhaus"),
    el("Flr", "3"),
    el("Room", "301"),
    el("PstCd", "80331"),
    el("TwnNm", "München"),
    el("TwnLctnNm", "Altstadt"),
    el("DstrctNm", "Mitte"),
    el("Ctry", "DE"),
  ],
};

function replaceAll(file: string, version: Writable) {
  const bytes = fixture(file);
  const r = readPain001(bytes);
  if (!r.ok) throw new Error(JSON.stringify(r.findings));
  expect(r.document.version).toBe(version);
  const edits = r.document.parties.map((p) => ({
    byteStart: p.location.byteStart,
    byteEnd: p.location.byteEnd,
    xml: renderPostalAddress(STRUCTURED[version], version, p.layout),
  }));
  expect(edits.length).toBeGreaterThan(3);
  return { out: splice(bytes, edits), count: edits.length };
}

describe("validateXsd (AC 6)", () => {
  for (const [file, version] of [
    ["pain.001.001.03-default-crlf-spaces.xml", "pain.001.001.03"],
    ["pain.001.001.03-ns2-lf-tabs.xml", "pain.001.001.03"],
    ["pain.001.001.09-default-lf-spaces.xml", "pain.001.001.09"],
    ["pain.001.001.09-ns2-crlf-tabs.xml", "pain.001.001.09"],
  ] as const) {
    it(`${file}: every PstlAdr replaced by a rendered structured address is valid`, async () => {
      const { out, count } = replaceAll(file, version);
      const result = await validateXsd(out, version, xsd(version));
      expect(result.errors).toEqual([]);
      expect(result.valid).toBe(true);
      // The reader finds every rendered address, its elements in the XSD sequence order.
      const again = readPain001(out);
      if (!again.ok) throw new Error("spliced output rejected");
      expect(again.document.parties).toHaveLength(count);
      const expected = STRUCTURED[version]
        .map((e) => e.element as string)
        .sort((a, b) => orderIndex(version, a) - orderIndex(version, b));
      for (const p of again.document.parties) expect(p.lineElements).toEqual(expected);
    });
  }

  for (const file of [
    "pain.001.001.12-default-lf-spaces.xml",
    "pain.001.001.12-ns2-crlf-tabs.xml",
  ]) {
    it(`${file} unchanged is valid for .12`, async () => {
      const result = await validateXsd(fixture(file), "pain.001.001.12", xsd("pain.001.001.12"));
      expect(result.errors).toEqual([]);
      expect(result.valid).toBe(true);
    });
  }

  it("the unchanged .03, .09 and signed fixtures are valid too", async () => {
    for (const [file, v] of [
      ["pain.001.001.03-default-crlf-spaces.xml", "pain.001.001.03"],
      ["pain.001.001.09-default-lf-spaces.xml", "pain.001.001.09"],
      ["pain.001.001.09-signed.xml", "pain.001.001.09"],
    ] as const) {
      expect((await validateXsd(fixture(file), v, xsd(v))).errors).toEqual([]);
    }
  });

  it("an invalid file is reported with xmllint's messages", async () => {
    const wrong = await validateXsd(
      fixture("pain.001.001.09-default-lf-spaces.xml"),
      "pain.001.001.03",
      xsd("pain.001.001.03"),
    );
    expect(wrong.valid).toBe(false);
    expect(wrong.errors.length).toBeGreaterThan(0);
    // An element PostalAddress6 lacks, spliced in by hand (the renderer would refuse it).
    const original = fixture("pain.001.001.03-default-crlf-spaces.xml");
    const r = readPain001(original);
    if (!r.ok) throw new Error("rejected");
    const p = r.document.parties[0];
    if (!p) throw new Error("no party");
    const bad = splice(original, [
      {
        byteStart: p.location.byteStart,
        byteEnd: p.location.byteEnd,
        xml: "<PstlAdr><BldgNm>X</BldgNm></PstlAdr>",
      },
    ]);
    const res = await validateXsd(bad, "pain.001.001.03", xsd("pain.001.001.03"));
    expect(res.valid).toBe(false);
    expect(res.errors.join("\n")).toMatch(/BldgNm/);
  });

  it("refuses a DOCTYPE before running xmllint", async () => {
    await expect(
      validateXsd(fixture("pain.001.001.09-xxe.xml"), "pain.001.001.09", xsd("pain.001.001.09")),
    ).rejects.toThrow("ingest.pain001.doctype_forbidden");
  });
});
