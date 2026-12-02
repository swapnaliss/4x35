/**
 * E1 (M2-22, `.kiro/specs/export/design.md`): for generated pain.001.001.03 and .09 documents, the
 * corrected payment file built by `buildPaymentFile` with the M2-03 writer (`splice`,
 * `replaceMsgId`) keeps every byte outside the spliced `PstlAdr` ranges (and the `MsgId` text when a
 * new one is chosen) identical to the original, in order. Run against the real writer and a planted
 * bug. Every document is synthetic.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  readPain001,
  renderPostalAddress,
  replaceMsgId,
  splice,
} from "../../../formats/src/index.js";
import { buildPain001, docSpecArb } from "../../../formats/src/pain001/test-support.js";
import {
  buildPaymentFile,
  type PartySplice,
  type PaymentFileWriter,
  paymentFileRefusal,
  unchangedSegments,
} from "../../src/index.js";
import { NUM_RUNS } from "../arbitraries.js";

const utf8 = new TextEncoder();
const WRITER: PaymentFileWriter = { splice, replaceMsgId };

const input = docSpecArb
  .filter((d) => d.version !== "pain.001.001.12")
  .chain((spec) =>
    fc.record({
      // At most 2 PmtInf × 3 transactions keeps 1,000 runs near 20 s; the shapes stay the generator's.
      spec: fc.constant({
        ...spec,
        pmtInfs: spec.pmtInfs.slice(0, 2).map((p) => ({ ...p, txs: p.txs.slice(0, 3) })),
      }),
      // Which parties get an "after" address (by position), and the values it holds.
      pick: fc.array(fc.boolean(), { minLength: 64, maxLength: 64 }),
      town: fc.stringMatching(/^[A-Za-z][A-Za-z -]{0,20}$/),
      ctry: fc.constantFrom("SE", "DE", "FR", "CH", "NL", "DK", "FI", "NO"),
      newMsgId: fc.option(fc.stringMatching(/^[A-Z0-9-]{1,35}$/), { nil: null }),
    }),
  );

function e1(writer: PaymentFileWriter) {
  return fc.property(input, ({ spec, pick, town, ctry, newMsgId }) => {
    const original = utf8.encode(buildPain001({ ...spec, signed: false }).xml);
    const read = readPain001(original);
    if (!read.ok) throw new Error(`generator wrote an unreadable file: ${read.findings[0]?.code}`);
    const doc = read.document;
    const parties: PartySplice[] = doc.parties.map((p, i) => ({
      partyId: String(i),
      byteStart: p.location.byteStart,
      byteEnd: p.location.byteEnd,
      afterXml: pick[i % pick.length]
        ? renderPostalAddress(
            [
              { element: "TwnNm", value: town },
              { element: "Ctry", value: ctry },
            ],
            doc.version,
            p.layout,
          )
        : null,
    }));
    const request = { version: doc.version, signed: false, confirmSignature: false, newMsgId };
    expect(paymentFileRefusal(request)).toBeNull();
    const out = buildPaymentFile(original, parties, request, writer);

    const ranges = out.edits.map((e) => ({ ...e, length: utf8.encode(e.xml).length }));
    if (newMsgId !== null && doc.msgId !== null) {
      ranges.push({
        byteStart: doc.msgId.byteStart,
        byteEnd: doc.msgId.byteEnd,
        xml: newMsgId,
        length: utf8.encode(newMsgId).length,
      });
    }
    const seg = unchangedSegments(original, out.bytes, ranges);
    // Same total length once the edits are accounted for: nothing added or lost elsewhere.
    const delta = ranges.reduce((n, r) => n + r.length - (r.byteEnd - r.byteStart), 0);
    expect(out.bytes.length).toBe(original.length + delta);
    seg.original.forEach((s, i) => {
      expect(Buffer.from(seg.output[i] ?? new Uint8Array()).equals(Buffer.from(s))).toBe(true);
    });
    expect(out.changed).toBe(parties.filter((p) => p.afterXml !== null).length);
  });
}

describe("E1 corrected payment file (M2-22)", () => {
  it(`E1: bytes outside the spliced PstlAdr ranges (and MsgId) are identical to the original, pain.001 .03 and .09 (${NUM_RUNS} runs)`, () => {
    fc.assert(e1(WRITER), { numRuns: NUM_RUNS });
  }, 180_000);

  it("E1: the planted bug (the writer normalises CRLF to LF) is caught", () => {
    const planted: PaymentFileWriter = {
      splice: (o, e) => {
        const text = new TextDecoder().decode(splice(o, e)).replaceAll("\r\n", "\n");
        return utf8.encode(text);
      },
      replaceMsgId,
    };
    const result = fc.check(e1(planted), { numRuns: NUM_RUNS, seed: 2201 });
    expect(result.failed, "the planted bug was not caught").toBe(true);
    console.log(
      `E1: planted bug caught after ${result.numRuns} runs; seed=${result.seed}; counterexample version=${result.counterexample?.[0]?.spec.version}`,
    );
  }, 180_000);

  it("E1: pain.001.001.12 is read-only and a signed file needs the user's confirmation", () => {
    const base = { signed: false, confirmSignature: false, newMsgId: null };
    expect(paymentFileRefusal({ ...base, version: "pain.001.001.12" })).toBe("version_read_only");
    expect(paymentFileRefusal({ ...base, version: "pain.001.001.09", signed: true })).toBe(
      "signature_unconfirmed",
    );
    expect(
      paymentFileRefusal({
        ...base,
        version: "pain.001.001.03",
        signed: true,
        confirmSignature: true,
      }),
    ).toBeNull();
  });
});
