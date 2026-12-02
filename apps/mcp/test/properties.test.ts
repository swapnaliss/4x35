/**
 * Feature: mcp-server (M3-02). P1 = P-MCP-1 and P2 = P-MCP-2 (AC 3), fast-check, 500 runs each, on
 * the same tool functions the server registers, with the bundled packs from `dist/packs`.
 *
 * Arbitraries follow `.kiro/steering/specs.md`: address-shaped lines (street words, numbers,
 * postcodes, towns, country lines) with whitespace runs, tabs and NBSP, CJK, Devanagari, Arabic,
 * Cyrillic and accented Latin in NFC and NFD, and tokens whose lengths sit around the element limits
 * (15/16/17, 34/35/36, 69/70/71).
 */
import {
  MESSAGE_VERSIONS,
  maxLengthIn,
  PROVENANCE_KINDS,
  ProvenanceSchema,
  proposeField,
  recordInput,
  TARGET_FORMS,
  valueLength,
} from "@4x35/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { packStore } from "../src/packs.js";
import type { StructureAddressInput } from "../src/tools/schemas.js";
import { structureAddressTool } from "../src/tools/structure-address.js";
import { PACKS } from "./support.js";

const NUM_RUNS = 500;
const store = packStore(PACKS);

const word = fc.constantFrom(
  "Juniper",
  "ROAD",
  "Str.",
  "Holunderstraße",
  "Ulmenstr.",
  "Rue de la Paix",
  "C/O",
  "Suite 281",
  "PO BOX 12",
  "KESTREL HOUSE",
  "Köln",
  "München",
  "São Paulo",
  "東京都",
  "愛知県豊田市",
  "नई दिल्ली",
  "دبي",
  "Москва",
  "улица Ленина",
  "Dubai",
);
const number = fc.integer({ min: 1, max: 99999 }).map(String);
const postcode = fc.constantFrom(
  "403-0011",
  "〒471-0031",
  "732128",
  "D-51105",
  "81247",
  "AB10 2WW",
  "NG22 8HF",
  "94127",
  "HI 96818",
  "CA 94127",
  "75002",
);
const country = fc.constantFrom(
  "JAPAN",
  "Nippon",
  "India",
  "IN",
  "Deutschland",
  "DE",
  "UK",
  "Great Britain",
  "UNITED STATES",
  "USA",
  "РОССИЯ",
  "日本",
  "भारत",
  "UAE",
);
/** One long token per length band, so values land on both sides of each element limit. */
const longToken = fc
  .constantFrom(15, 16, 17, 34, 35, 36, 69, 70, 71)
  .chain((n) => fc.constantFrom("A", "é", "ß", "東").map((c) => c.repeat(n)));
const space = fc.constantFrom(" ", " ", " ", "   ", "\t", " ", ", ", " , ");
const token = fc.oneof(
  { weight: 4, arbitrary: word },
  { weight: 2, arbitrary: number },
  { weight: 2, arbitrary: postcode },
  { weight: 1, arbitrary: country },
  { weight: 1, arbitrary: longToken },
);
const line = fc
  .tuple(fc.array(fc.tuple(token, space), { minLength: 1, maxLength: 4 }), fc.boolean())
  .map(([parts, nfd]) => {
    const s = parts
      .map(([t, sp]) => t + sp)
      .join("")
      .slice(0, 120);
    return nfd ? s.normalize("NFD") : s;
  });
const input: fc.Arbitrary<StructureAddressInput> = fc
  .record({
    lines: fc.array(line, { minLength: 1, maxLength: 4 }),
    countryHint: fc.option(fc.constantFrom("JP", "IN", "DE", "GB", "US", "RU", "AE"), {
      nil: undefined,
    }),
    form: fc.constantFrom(...TARGET_FORMS),
    messageVersion: fc.constantFrom(...MESSAGE_VERSIONS),
    packId: fc.constantFrom(
      "cbpr-plus-generic",
      "cbpr-plus-generic@1.1.0",
      "cbpr-plus-generic@1.0.0",
    ),
  })
  .map(({ countryHint, ...rest }) => (countryHint === undefined ? rest : { ...rest, countryHint }));

describe("mcp-server properties (M3-02)", () => {
  it("P-MCP-1: every structure_address value has a valid provenance, fits its element and is never truncated", async () => {
    await fc.assert(
      fc.asyncProperty(input, async (args) => {
        const out = await structureAddressTool(args, store);
        const text = recordInput(args.lines);
        for (const f of out.fields) {
          // A valid provenance kind, and never `dataset` (no dataset port in the MCP path).
          expect(ProvenanceSchema.safeParse(f.provenance).success).toBe(true);
          expect(PROVENANCE_KINDS).toContain(f.provenance.kind);
          expect(f.provenance.kind).not.toBe("dataset");
          // Fits the element in the requested version.
          const max = maxLengthIn(args.messageVersion, f.element);
          expect(max).toBeDefined();
          expect(valueLength(f.value)).toBeLessThanOrEqual(max ?? -1);
          // Never invented or truncated: the value replays exactly from its provenance.
          const replay = proposeField(text, f.placedFrom ?? f.element, f.value, f.provenance);
          expect(replay.ok).toBe(true);
        }
        // An over-length value is a finding and is left out, never cut to fit.
        for (const finding of out.findings) {
          if (finding.stage === "placement" && finding.code === "length.exceeded") {
            expect(out.fields.some((f) => f.element === finding.element)).toBe(false);
            expect(out.needsReview).toBe(true);
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("P-MCP-2: same input and pack version give byte-identical structure_address output", async () => {
    await fc.assert(
      fc.asyncProperty(input, async (args) => {
        const first = JSON.stringify(await structureAddressTool(args, store));
        // A fresh pack store (packs read again) and a deep copy of the input.
        const again = JSON.stringify(
          await structureAddressTool(structuredClone(args), packStore(PACKS)),
        );
        expect(again).toBe(first);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
