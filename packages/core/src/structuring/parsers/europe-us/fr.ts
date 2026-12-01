/**
 * France (`parser.fr`). chromium-i18n `%A%n%Z %C`, zip `\d{2} ?\d{3}`, upper `CX`; UPU: number
 * before the street, the 5-digit code before the town.
 * - PstCd: `75008` (span), `75 008` at the start of a segment (span, the chromium pattern accepts
 *   it), `F-75008` -> `75008` through `postcode-format.fr@1`.
 * - TwnNm: everything after the code, CEDEX included (`PARIS CEDEX 08`): a CEDEX code belongs to
 *   its distribution office, so the line is kept whole rather than split into parts no element holds.
 * - BldgNb + StrtNm: `12 rue de la Paix`, `12 bis rue ...`, `12, rue ...`.
 * - PstBx: `BP 123`, `B.P. 123` -> `123`.
 */
import type { Parser, ParserInput } from "../types.js";
import { addressLines, type Collector, type Seg, spanOf, sub, townSeg } from "./common.js";
import { parsePostcodeFirst } from "./postcode-first.js";

const NUMBER = String.raw`\d{1,4}(?:\s?(?:bis|ter|quater|[a-d]))?`;
const NUMBER_FIRST = new RegExp(`^(?<no>${NUMBER})\\s+(?<str>\\p{L}.*)$`, "iud");
const NUMBER_ONLY = new RegExp(`^(?:${NUMBER})$`, "iu");

function street(text: string, segs: readonly Seg[], out: Collector): void {
  segs.forEach((seg, i) => {
    const m = NUMBER_FIRST.exec(seg.text);
    if (m) {
      const no = m.indices?.groups?.no;
      const str = m.indices?.groups?.str;
      const n = no ? sub(text, seg, no[0], no[1]) : null;
      const s = str ? sub(text, seg, str[0], str[1]) : null;
      if (n && s) {
        out.add(spanOf("BldgNb", n));
        out.add(spanOf("StrtNm", s));
      }
      return;
    }
    const next = segs[i + 1];
    if (NUMBER_ONLY.test(seg.text) && next && /^\p{L}/u.test(next.text) && !/\d/u.test(next.text)) {
      out.add(spanOf("BldgNb", seg));
      out.add(spanOf("StrtNm", next));
    }
  });
}

export const FR_PARSER: Parser = Object.freeze({
  id: "parser.fr",
  version: 1,
  countries: Object.freeze(["FR"]),
  parse: (input: ParserInput) =>
    parsePostcodeFirst(input, addressLines(input), {
      country: "FR",
      postcode: /^\d{2} \d{3}(?![\p{L}\p{N}])|(?<![\p{L}\p{N}-])(?:F-)?\d{5}(?![\p{L}\p{N}])/giu,
      poBox: /^b\.?\s?p\.?\s+(?<box>\d{1,6})$/diu,
      town: (text: string, seg: Seg, out: Collector) => {
        const t = townSeg(text, seg, "FR");
        if (t) out.add(spanOf("TwnNm", t));
      },
      street,
    }),
});
