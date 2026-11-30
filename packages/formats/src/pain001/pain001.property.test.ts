/**
 * The pain.001 splice properties (M2-03, ADR 0010, `.kiro/specs/ingest-pain001/design.md`), each
 * at least 500 runs (`NUM_RUNS`) over generated documents: random PmtInf/transaction/party counts,
 * namespace prefixes, indentation (spaces, tabs, mixed), LF/CRLF, non-ASCII names in several scripts
 * (NFC and NFD), and random splice sets.
 *   P-XML-1  for any splice set, bytes outside the spliced ranges are unchanged and in order
 *   P-XML-2  splicing each PstlAdr with its own original bytes returns the original file
 *   P-XML-3  the reader finds the same parties and ranges in the splice output as the writer
 *            reported (ranges shift only by the length deltas)
 *   P-XML-4  any input containing <!DOCTYPE is rejected before any other parsing
 * Each property also runs against a planted wrong implementation and must fail it; the
 * counterexamples and seeds are recorded in design.md.
 */
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";

vi.mock("./scan.js", async (orig) => {
  const actual = await orig<typeof import("./scan.js")>();
  return { ...actual, scanXml: vi.fn(actual.scanXml) };
});

const { readPain001 } = await import("./read.js");
const { renderPostalAddress } = await import("./render.js");
const scan = await import("./scan.js");
const { splice, splicedRanges } = await import("./splice.js");
const { buildPain001, docSpecArb, edgeLengthArb, NUM_RUNS, textArb } = await import(
  "./test-support.js"
);

type Splice = typeof splice;
type Edit = { byteStart: number; byteEnd: number; xml: string };
type Party = import("./read.js").Pain001Party;

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

/** A generated document, its bytes and the reader's parties (the document is always accepted). */
const docArb = docSpecArb.map((spec) => {
  const bytes = enc(buildPain001(spec).xml);
  const r = readPain001(bytes);
  if (!r.ok) throw new Error(`generated document rejected: ${JSON.stringify(r.findings)}`);
  return { spec, bytes, parties: r.document.parties, version: r.document.version };
});

/** AdrLine values that fit (≤ 70 code points), including lengths 15/16/17, 34/35/36 and 69/70. */
const lineArb = fc.oneof(
  textArb.filter((s) => [...s].length <= 70),
  edgeLengthArb,
);

function addressXml(version: string, party: Party, lines: readonly string[]): string {
  const elements = lines.map((value) => ({ element: "AdrLine" as const, value }));
  if (version === "pain.001.001.03" || version === "pain.001.001.09") {
    return renderPostalAddress(elements, version, party.layout);
  }
  // .12 is read-only for the renderer; the splice itself does not care what the XML is.
  const p = party.layout.prefix === "" ? "" : `${party.layout.prefix}:`;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<${p}PstlAdr>${lines.map((l) => `<${p}AdrLine>${esc(l)}</${p}AdrLine>`).join("")}</${p}PstlAdr>`;
}

/** A document plus a random subset of its parties, each with new address lines. */
const spliceCaseArb = docArb.chain((d) =>
  fc
    .subarray(
      d.parties.map((_, i) => i),
      { minLength: 0 },
    )
    .chain((chosen) =>
      fc
        .tuple(...chosen.map(() => fc.array(lineArb, { minLength: 1, maxLength: 3 })))
        .map((lines) => {
          const edits: Edit[] = chosen.map((i, k) => {
            const party = d.parties[i] as Party;
            return {
              byteStart: party.location.byteStart,
              byteEnd: party.location.byteEnd,
              xml: addressXml(d.version, party, lines[k] ?? []),
            };
          });
          return { ...d, chosen, edits };
        }),
    ),
);

/** Arbitrary byte ranges (not only PstlAdr) with arbitrary text: the splice is format-agnostic. */
const rawSpliceArb = docArb.chain((d) =>
  fc
    .uniqueArray(fc.nat({ max: d.bytes.length }), { minLength: 0, maxLength: 12 })
    .map((cuts) => [...cuts].sort((a, b) => a - b))
    .chain((cuts) => {
      const pairs: Array<[number, number]> = [];
      for (let i = 0; i + 1 < cuts.length; i += 2) pairs.push([cuts[i] ?? 0, cuts[i + 1] ?? 0]);
      return fc.tuple(...pairs.map(() => fc.oneof(textArb, fc.constant("")))).chain((xmls) =>
        fc.shuffledSubarray(
          pairs.map(([s, e], k) => ({ byteStart: s, byteEnd: e, xml: xmls[k] ?? "" })),
          { minLength: pairs.length, maxLength: pairs.length },
        ),
      );
    })
    .map((edits) => ({ bytes: d.bytes, edits })),
);

// ---- P-XML-1 ------------------------------------------------------------------------------------

// **Feature: ingest-pain001, Property 1: bytes outside the spliced ranges are unchanged**
/** Independent oracle: walk the edits in byte order and compare each kept segment. */
function checkOutsideUnchanged(original: Uint8Array, edits: readonly Edit[], out: Uint8Array) {
  const sorted = [...edits].sort((a, b) => a.byteStart - b.byteStart);
  let src = 0;
  let dst = 0;
  for (const e of sorted) {
    const keep = e.byteStart - src;
    expect(out.subarray(dst, dst + keep)).toEqual(original.subarray(src, e.byteStart));
    dst += keep;
    const xml = enc(e.xml);
    expect(out.subarray(dst, dst + xml.length)).toEqual(xml);
    dst += xml.length;
    src = e.byteEnd;
  }
  expect(out.subarray(dst)).toEqual(original.subarray(src));
  expect(out.length).toBe(dst + original.length - src);
}

const pXml1 = (impl: Splice) =>
  fc.property(rawSpliceArb, ({ bytes, edits }) => {
    checkOutsideUnchanged(bytes, edits, impl(bytes, edits));
  });

// ---- P-XML-2 ------------------------------------------------------------------------------------

// **Feature: ingest-pain001, Property 2: splicing a range with its own bytes is the identity**
const pXml2 = (impl: Splice) =>
  fc.property(
    docArb.chain((d) =>
      fc.subarray([...d.parties], { minLength: 0 }).map((ps) => ({ bytes: d.bytes, ps })),
    ),
    ({ bytes, ps }) => {
      const edits = ps.map((p) => ({
        byteStart: p.location.byteStart,
        byteEnd: p.location.byteEnd,
        xml: dec(bytes.subarray(p.location.byteStart, p.location.byteEnd)),
      }));
      expect(impl(bytes, edits)).toEqual(bytes);
    },
  );

// ---- P-XML-3 ------------------------------------------------------------------------------------

// **Feature: ingest-pain001, Property 3: the reader finds what the splice reported**
const pXml3 = (impl: Splice) =>
  fc.property(spliceCaseArb, ({ bytes, parties, edits, chosen }) => {
    const out = impl(bytes, edits);
    const r = readPain001(out);
    if (!r.ok) throw new Error(`splice output rejected: ${JSON.stringify(r.findings)}`);
    const after = r.document.parties;
    // Same parties, same roles, XPaths, names and indexes.
    const identity = (p: Party) => [
      p.partyRole,
      p.location.xpath,
      p.name,
      p.location.pmtInfIndex,
      p.location.txIndex,
    ];
    expect(after.map(identity)).toEqual(parties.map(identity));
    // Ranges: what the writer reported for spliced parties, shifted by the deltas otherwise.
    const reported = splicedRanges(bytes, edits);
    const expected = parties.map((p) => {
      const k = chosen.indexOf(parties.indexOf(p));
      if (k !== -1) return [reported[k]?.byteStart, reported[k]?.byteEnd];
      const delta = edits
        .filter((e) => e.byteEnd <= p.location.byteStart)
        .reduce((n, e) => n + enc(e.xml).length - (e.byteEnd - e.byteStart), 0);
      return [p.location.byteStart + delta, p.location.byteEnd + delta];
    });
    expect(after.map((p) => [p.location.byteStart, p.location.byteEnd])).toEqual(expected);
    // And the spliced parties now hold the new lines.
    for (const [k, i] of chosen.entries()) {
      const xml = edits[k]?.xml ?? "";
      expect(dec(out.subarray(after[i]?.location.byteStart, after[i]?.location.byteEnd))).toBe(xml);
    }
  });

// ---- P-XML-4 ------------------------------------------------------------------------------------

// **Feature: ingest-pain001, Property 4: any DOCTYPE is rejected first**
const doctypeArb = fc
  .tuple(
    fc.constantFrom("<!DOCTYPE", "<!doctype", "<!DocType", "<!dOcTyPe"),
    fc.constantFrom(" Document>", ' Document [<!ENTITY x SYSTEM "file:///etc/hostname">]>', ">"),
  )
  .map(([d, rest]) => `${d}${rest}`);

/** Where the DOCTYPE goes: after the declaration, after a comment, inside the root, at the end. */
const p4CaseArb = fc.record({
  doc: docArb,
  doctype: doctypeArb,
  where: fc.constantFrom("prolog", "after-comment", "inside", "end"),
  width: fc.constantFrom("utf8", "utf16le", "utf16be", "utf8-bom"),
});

function withDoctype(xml: string, doctype: string, where: string): string {
  const declEnd = xml.indexOf("?>") + 2;
  switch (where) {
    case "prolog":
      return `${xml.slice(0, declEnd)}${doctype}${xml.slice(declEnd)}`;
    case "after-comment":
      return `${xml.slice(0, declEnd)}<!-- c -->${doctype}${xml.slice(declEnd)}`;
    case "inside": {
      const at = xml.indexOf("<", xml.indexOf("Document") + 1);
      return `${xml.slice(0, at)}${doctype}${xml.slice(at)}`;
    }
    default:
      return `${xml}${doctype}`;
  }
}

function encodeAs(text: string, width: string): Uint8Array {
  if (width === "utf16le") return new Uint8Array(Buffer.from(`﻿${text}`, "utf16le"));
  if (width === "utf16be") return new Uint8Array(Buffer.from(`﻿${text}`, "utf16le").swap16());
  if (width === "utf8-bom") return Uint8Array.from([0xef, 0xbb, 0xbf, ...enc(text)]);
  return enc(text);
}

type Reader = (bytes: Uint8Array) => ReturnType<typeof readPain001>;

const pXml4 = (read: Reader) =>
  fc.property(p4CaseArb, ({ doc, doctype, where, width }) => {
    vi.mocked(scan.scanXml).mockClear();
    const bytes = encodeAs(withDoctype(dec(doc.bytes), doctype, where), width);
    const r = read(bytes);
    expect(r).toEqual({ ok: false, findings: [{ code: "ingest.pain001.doctype_forbidden" }] });
    expect(scan.scanXml).not.toHaveBeenCalled();
  });

// ---- planted bugs -------------------------------------------------------------------------------

/** Off by one: the byte just before each edit is dropped. */
const offByOneSplice: Splice = (original, edits) =>
  splice(
    original,
    edits.map((e) => ({ ...e, byteStart: Math.max(0, e.byteStart - (e.byteStart > 0 ? 1 : 0)) })),
  );
/** Normalises the replacement text (NFC), which breaks the identity for NFD names. */
const normalisingSplice: Splice = (original, edits) =>
  splice(
    original,
    edits.map((e) => ({ ...e, xml: e.xml.normalize("NFC") })),
  );
/** Treats the replacement's length in UTF-16 units as bytes: later ranges drift. */
const unitLengthSplice: Splice = (original, edits) => {
  const out = splice(original, edits);
  const extra = edits.reduce((n, e) => n + (enc(e.xml).length - e.xml.length), 0);
  return extra === 0 ? out : out.subarray(0, out.length - extra);
};
/** Decodes first and only then looks for a DOCTYPE (the order P-XML-4 forbids). */
const parseFirstReader: Reader = (bytes) => {
  try {
    const { text } = scan.decodeXml(bytes);
    scan.scanXml(text, {});
  } catch {
    // fall through to the real reader's verdict
  }
  return readPain001(bytes);
};

function planted(property: fc.IProperty<never> | fc.IPropertyWithHooks<never>, label: string) {
  // No shrinking: the first failure is enough to prove the property bites.
  const result = fc.check(property as fc.IProperty<unknown>, {
    numRuns: NUM_RUNS,
    seed: 20261130,
    endOnFailure: true,
  });
  // Recorded in design.md (seed 20261130).
  console.info(
    `${label}: failed=${result.failed} at run ${result.numRuns}; seed ${result.seed}; path ${result.counterexamplePath}`,
  );
  return result;
}

describe("pain.001 splice properties (P-XML-1..4)", () => {
  it(`P-XML-1: bytes outside the spliced ranges are unchanged and in order (${NUM_RUNS} runs)`, () => {
    fc.assert(pXml1(splice), { numRuns: NUM_RUNS });
  }, 120_000);

  it(`P-XML-2: splicing each PstlAdr with its own bytes returns the original (${NUM_RUNS} runs)`, () => {
    fc.assert(pXml2(splice), { numRuns: NUM_RUNS });
  }, 120_000);

  it(`P-XML-3: the reader finds what the splice reported (${NUM_RUNS} runs)`, () => {
    fc.assert(pXml3(splice), { numRuns: NUM_RUNS });
  }, 120_000);

  it(`P-XML-4: any <!DOCTYPE is rejected before any other parsing (${NUM_RUNS} runs)`, () => {
    fc.assert(pXml4(readPain001), { numRuns: NUM_RUNS });
  }, 120_000);
});

describe("each property catches its planted bug", () => {
  it("P-XML-1 fails an off-by-one splice", () => {
    expect(planted(pXml1(offByOneSplice) as never, "P-XML-1 off-by-one").failed).toBe(true);
  }, 120_000);
  it("P-XML-2 fails a normalising splice", () => {
    expect(planted(pXml2(normalisingSplice) as never, "P-XML-2 NFC").failed).toBe(true);
  }, 120_000);
  it("P-XML-3 fails a splice that counts UTF-16 units as bytes", () => {
    expect(planted(pXml3(unitLengthSplice) as never, "P-XML-3 unit length").failed).toBe(true);
  }, 120_000);
  it("P-XML-4 fails a reader that parses before looking for a DOCTYPE", () => {
    expect(planted(pXml4(parseFirstReader) as never, "P-XML-4 parse first").failed).toBe(true);
  }, 120_000);
});
