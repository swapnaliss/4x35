/**
 * Germany (`parser.de`). chromium-i18n `%A%n%Z %C`, zip `\d{5}`; UPU: PLZ before the town, the
 * house number after the street, never a `D-` prefix in a domestic address.
 * - PstCd: the 5-digit PLZ (span); `D-10115` -> `10115` only through `postcode-format.de@1`.
 *   `DE-10115` is left empty: the transform strips only the CEPT `D-`, and a substring span would
 *   be a value the table does not derive.
 * - TwnNm: the rest of the PLZ segment (span), or the next line when the PLZ ends a line.
 * - StrtNm + BldgNb: `Wacholderweg 52a`, `Hauptstr. 5` (kept as written), `Am Markt 3-5`.
 * - PstBx: `Postfach 12 34 56` -> `12 34 56`.
 * - `Packstation`, `Postfiliale`, `Postlagernd`: no street (left for review).
 */
import type { Parser, ParserInput } from "../types.js";
import { addressLines, type Collector, type Seg, spanOf, townSeg } from "./common.js";
import { parsePostcodeFirst, streetThenNumber } from "./postcode-first.js";

const NUMBER = String.raw`\d{1,4}(?:\s?[a-z])?(?:\s?[-/]\s?\d{1,4}(?:\s?[a-z])?)?`;

export const DE_PARSER: Parser = Object.freeze({
  id: "parser.de",
  version: 1,
  countries: Object.freeze(["DE"]),
  parse: (input: ParserInput) =>
    parsePostcodeFirst(input, addressLines(input), {
      country: "DE",
      postcode: /(?<![\p{L}\p{N}-])(?:(?:DE|D)-)?\d{5}(?![\p{L}\p{N}])/giu,
      poBox: /^postfach\s+(?<box>\d(?:[\d ]*\d)?)$/diu,
      noStreet: /\b(?:packstation|postfiliale|postlagernd)\b/iu,
      town: (text: string, seg: Seg, out: Collector) => {
        const t = townSeg(text, seg, "DE");
        if (t) out.add(spanOf("TwnNm", t));
      },
      street: (text, segs, out) => streetThenNumber(text, segs, NUMBER, out),
    }),
});
