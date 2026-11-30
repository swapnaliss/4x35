/** The pain.001 scanner (M2-03): byte offsets, DOCTYPE search and decoding. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ByteOffsets, containsDoctype, decodeXml, Pain001Error } from "./scan.js";

const enc = (s: string) => new TextEncoder().encode(s);

describe("ByteOffsets: exact UTF-16 unit → UTF-8 byte conversion", () => {
  it("1-, 2-, 3- and 4-byte characters", () => {
    const text = "aé€😀b"; // units: 1,1,1,2,1  bytes: 1,2,3,4,1
    const o = new ByteOffsets(text, 0);
    expect([0, 1, 2, 3, 5, 6].map((u) => o.at(u))).toEqual([0, 1, 3, 6, 10, 11]);
  });

  it("a BOM base, a query behind the cursor, out of range and inside a surrogate pair", () => {
    const o = new ByteOffsets("é😀", 3);
    expect(o.at(3)).toBe(3 + 2 + 4);
    expect(o.at(1)).toBe(3 + 2); // behind the cursor: restarts
    expect(() => o.at(2)).toThrow("splits a surrogate pair");
    expect(() => o.at(4)).toThrow(RangeError);
    expect(() => o.at(-1)).toThrow(RangeError);
  });

  it("agrees with TextEncoder on every prefix of generated text", () => {
    fc.assert(
      fc.property(fc.string({ unit: "grapheme", maxLength: 40 }), (s) => {
        const o = new ByteOffsets(s, 0);
        for (let i = 0; i <= s.length; i++) {
          const c = s.charCodeAt(i - 1);
          if (i > 0 && i < s.length && c >= 0xd800 && c <= 0xdbff) continue; // inside a pair
          expect(o.at(i)).toBe(enc(s.slice(0, i)).length);
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe("containsDoctype", () => {
  it("finds <!DOCTYPE in any letter case, as single bytes and as UTF-16LE/BE", () => {
    for (const d of ["<!DOCTYPE", "<!doctype", "<!DocType"]) {
      expect(containsDoctype(enc(`<?xml version="1.0"?>${d} x><x/>`))).toBe(true);
      expect(containsDoctype(new Uint8Array(Buffer.from(`${d} x>`, "utf16le")))).toBe(true);
      const be = Buffer.from(`${d} x>`, "utf16le").swap16();
      expect(containsDoctype(new Uint8Array(be))).toBe(true);
    }
  });

  it("is false for a document without one (or a near miss)", () => {
    expect(containsDoctype(enc(`<?xml version="1.0"?><Document><!-- DOCTYP --></Document>`))).toBe(
      false,
    );
    expect(containsDoctype(enc("<!DOCTYP"))).toBe(false);
    expect(containsDoctype(new Uint8Array())).toBe(false);
  });
});

describe("decodeXml", () => {
  const codeOf = (b: Uint8Array) => {
    try {
      decodeXml(b);
      return "ok";
    } catch (e) {
      if (e instanceof Pain001Error) return e.finding.code;
      throw e;
    }
  };

  it("UTF-8 with and without a BOM; the BOM is the base", () => {
    expect(decodeXml(enc("<a/>"))).toEqual({ text: "<a/>", base: 0 });
    expect(decodeXml(Uint8Array.from([0xef, 0xbb, 0xbf, ...enc("<a/>")]))).toEqual({
      text: "<a/>",
      base: 3,
    });
  });

  it("refuses a declared non-UTF-8 encoding, a UTF-16 BOM and invalid UTF-8", () => {
    expect(codeOf(enc(`<?xml version="1.0" encoding="ISO-8859-1"?><a/>`))).toBe(
      "ingest.pain001.encoding_unsupported",
    );
    expect(codeOf(enc(`<?xml version="1.0" encoding='utf-8'?><a/>`))).toBe("ok");
    expect(codeOf(Uint8Array.from([0xff, 0xfe, 0x3c, 0x00]))).toBe(
      "ingest.pain001.encoding_unsupported",
    );
    expect(codeOf(Uint8Array.from([0x3c, 0x61, 0xc3, 0x3e]))).toBe("ingest.pain001.decode_error");
  });
});
