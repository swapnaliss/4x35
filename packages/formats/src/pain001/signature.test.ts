/**
 * Signatures and `MsgId` (M2-03, ADR 0010). AC 7: the signed fixture is detected; `replaceMsgId`
 * changes only the `MsgId` text bytes (P-XML-1 applied: every other byte unchanged and in order).
 */
import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readPain001 } from "./read.js";
import { detectSignature, MSG_ID_MAX, replaceMsgId } from "./signature.js";
import { FIXTURE_DIR, NUM_RUNS, textArb } from "./test-support.js";

const fixture = (file: string) => new Uint8Array(readFileSync(new URL(file, FIXTURE_DIR)));
const enc = (s: string) => new TextEncoder().encode(s);
const UNSIGNED = [
  "pain.001.001.03-default-crlf-spaces.xml",
  "pain.001.001.03-ns2-lf-tabs.xml",
  "pain.001.001.09-default-lf-spaces.xml",
  "pain.001.001.09-ns2-crlf-tabs.xml",
  "pain.001.001.12-default-lf-spaces.xml",
  "pain.001.001.12-ns2-crlf-tabs.xml",
];

describe("detectSignature (AC 7)", () => {
  it("detects the signed fixture", () => {
    expect(detectSignature(fixture("pain.001.001.09-signed.xml"))).toBe(true);
  });

  it("does not flag the unsigned fixtures", () => {
    for (const f of UNSIGNED) expect(detectSignature(fixture(f))).toBe(false);
  });

  it("only the xmldsig namespace counts, at any prefix", () => {
    const signed = new TextDecoder().decode(fixture("pain.001.001.09-signed.xml"));
    const other = signed.replaceAll("http://www.w3.org/2000/09/xmldsig#", "urn:example:not-dsig");
    expect(detectSignature(enc(other))).toBe(false);
    const reprefixed = signed.replace(/ds:/g, "sig:").replace("xmlns:ds=", "xmlns:sig=");
    expect(detectSignature(enc(reprefixed))).toBe(true);
  });

  it("a rejected file throws the reader's finding", () => {
    expect(() => detectSignature(fixture("pain.001.001.09-doctype.xml"))).toThrow(
      "ingest.pain001.doctype_forbidden",
    );
  });
});

describe("replaceMsgId (AC 7)", () => {
  const signed = fixture("pain.001.001.09-signed.xml");
  const r = readPain001(signed);
  if (!r.ok || r.document.msgId === null) throw new Error("fixture rejected");
  const { byteStart, byteEnd } = r.document.msgId;

  it("changes only the MsgId text bytes", () => {
    const out = replaceMsgId(signed, "NEW-MSG-ID-0001");
    const read = readPain001(out);
    if (!read.ok) throw new Error("rejected");
    expect(read.document.msgId?.value).toBe("NEW-MSG-ID-0001");
    expect(out.subarray(0, byteStart)).toEqual(signed.subarray(0, byteStart));
    expect(new TextDecoder().decode(out.subarray(byteStart, byteStart + 15))).toBe(
      "NEW-MSG-ID-0001",
    );
    expect(out.subarray(byteStart + 15)).toEqual(signed.subarray(byteEnd));
    expect(read.document.signed).toBe(true); // the signature element itself is not touched
  });

  it("P-XML-1 applied to replaceMsgId: bytes outside the MsgId text are unchanged and in order", () => {
    const idArb = textArb.filter((s) => [...s].length <= MSG_ID_MAX);
    fc.assert(
      fc.property(idArb, (id) => {
        const out = replaceMsgId(signed, id);
        const tail = signed.length - byteEnd;
        expect(out.subarray(0, byteStart)).toEqual(signed.subarray(0, byteStart));
        expect(out.subarray(out.length - tail)).toEqual(signed.subarray(byteEnd));
        const read = readPain001(out);
        if (!read.ok) throw new Error("rejected");
        expect(read.document.msgId?.value).toBe(id);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("refuses an empty or over-long id and an XML-illegal character (never shortened)", () => {
    expect(() => replaceMsgId(signed, "")).toThrow(RangeError);
    expect(() => replaceMsgId(signed, "X".repeat(MSG_ID_MAX + 1))).toThrow("1–35");
    expect(() => replaceMsgId(signed, "X".repeat(MSG_ID_MAX))).not.toThrow();
    expect(() => replaceMsgId(signed, "a\u0001")).toThrow("value.invalid_character");
  });
});
