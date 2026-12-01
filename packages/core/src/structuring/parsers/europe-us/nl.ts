/**
 * The Netherlands (`parser.nl`). chromium-i18n `%A%n%Z %C`, zip
 * `[1-9]\d{3} ?(?:[A-RT-Z][A-Z]|S[BCE-RT-Z])`; UPU: street then number, `1234 AB` before the town.
 * - PstCd: `1012 AB` (span); `1012AB`, `1012 ab` and `NL-1012 AB` -> `1012 AB` through
 *   `postcode-format.nl@1` (the transform is preferred whenever it changes the text).
 * - TwnNm: the rest of the postcode segment.
 * - StrtNm + BldgNb: `Keizersgracht 123`, `123-A`, `123 hs`, `123A`, `12-II`, `12-2`.
 * - PstBx: `Postbus 1234` -> `1234`.
 */
import type { Parser, ParserInput } from "../types.js";
import { addressLines, type Collector, type Seg, spanOf, townSeg } from "./common.js";
import { parsePostcodeFirst, streetThenNumber } from "./postcode-first.js";

const NUMBER = String.raw`\d{1,5}(?:\s?-\s?[a-z0-9]{1,4}|\s(?:hs|h|bis|[a-z]|i{1,3}|iv|zw|bg)|[a-z]{1,2})?`;

export const NL_PARSER: Parser = Object.freeze({
  id: "parser.nl",
  version: 1,
  countries: Object.freeze(["NL"]),
  parse: (input: ParserInput) =>
    parsePostcodeFirst(input, addressLines(input), {
      country: "NL",
      postcode: /(?<![\p{L}\p{N}-])(?:NL-)?[1-9]\d{3} ?[a-z]{2}(?![\p{L}\p{N}])/giu,
      poBox: /^postbus\s+(?<box>\d{1,6})$/diu,
      town: (text: string, seg: Seg, out: Collector) => {
        const t = townSeg(text, seg, "NL");
        if (t) out.add(spanOf("TwnNm", t));
      },
      street: (text, segs, out) => streetThenNumber(text, segs, NUMBER, out),
    }),
});
