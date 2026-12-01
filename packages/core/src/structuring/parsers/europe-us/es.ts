/**
 * Spain (`parser.es`). chromium-i18n `%A%n%Z %C %S`, zip `\d{5}`, require `ACSZ`; UPU: street,
 * number, floor and door on one line; the code before the town; the province in parentheses.
 * - PstCd: `28013` (span); `E-28013` through `postcode-format.es@1`.
 * - TwnNm + CtrySubDvsn: `28013 Madrid (Madrid)` -> `Madrid`, `Madrid` (the text inside the
 *   parentheses, which are not part of the value). Without parentheses everything is TwnNm.
 * - StrtNm, BldgNb, Flr, Room: `Calle Mayor, 5, 3º B` -> `Calle Mayor`, `5`, `3º`, `B` (the door);
 *   `C/ Mayor 5` keeps `C/ Mayor`; `s/n` (no number) gives no BldgNb.
 * - PstBx: `Apartado 123`, `Apartado de Correos 123`, `Apdo. 123` -> `123`.
 */
import type { Parser, ParserInput } from "../types.js";
import { addressLines, type Collector, groupSeg, type Seg, spanOf, townSeg } from "./common.js";
import { parsePostcodeFirst } from "./postcode-first.js";

const NUMBER = String.raw`\d{1,4}[a-z]?|s\/n`;
const FLOOR = String.raw`\d{1,2}\s?[ºª°]|bajo|entresuelo|entlo\.?|[aá]tico|principal|pral\.?`;
const DOOR = String.raw`izda\.?|dcha\.?|izq\.?|dch\.?|centro|ctro\.?|\d{1,2}[ºª]|[a-z0-9]{1,3}`;
const FLOOR_DOOR = new RegExp(`^(?<flr>${FLOOR})(?:(?:\\s+|\\s?-\\s?)(?<door>${DOOR}))?$`, "iud");
const STREET_NO = new RegExp(
  `^(?<str>.*?\\p{L}.*?)\\s+(?<no>${NUMBER})(?:\\s+(?<rest>(?:${FLOOR}).*))?$`,
  "iud",
);
const NO_ONLY = new RegExp(`^(?:${NUMBER})$`, "iu");
const NO_NUMBER = /^s\/n$/iu;

function floorDoor(text: string, seg: Seg | null, out: Collector): void {
  if (!seg) return;
  const m = FLOOR_DOOR.exec(seg.text);
  if (!m) return;
  out.add(spanOf("Flr", groupSeg(text, seg, m, "flr") ?? seg));
  const door = groupSeg(text, seg, m, "door");
  if (door) out.add(spanOf("Room", door));
}

function number(no: Seg | null, out: Collector): void {
  if (no && !NO_NUMBER.test(no.text)) out.add(spanOf("BldgNb", no));
}

function street(text: string, segs: readonly Seg[], out: Collector): void {
  // `Calle Mayor, 5, 3º B`: a number-only segment after the street segment.
  const k = segs.findIndex((s, i) => i > 0 && NO_ONLY.test(s.text));
  if (k > 0) {
    const str = segs[k - 1] as Seg;
    if (/\p{L}/u.test(str.text) && !/\d/u.test(str.text)) {
      out.add(spanOf("StrtNm", str));
      number(segs[k] ?? null, out);
      floorDoor(text, segs[k + 1] ?? null, out);
    }
    return;
  }
  // `C/ Mayor 5, 3º B` or `Calle Mayor 5 3º B`.
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i] as Seg;
    const m = STREET_NO.exec(seg.text);
    if (!m) continue;
    const str = groupSeg(text, seg, m, "str");
    if (str) out.add(spanOf("StrtNm", str));
    number(groupSeg(text, seg, m, "no"), out);
    floorDoor(text, groupSeg(text, seg, m, "rest") ?? segs[i + 1] ?? null, out);
    return;
  }
}

const PROVINCE = /^(?<town>.*?\p{L}.*?)\s*\((?<prov>[^()]*\p{L}[^()]*)\)$/du;

export const ES_PARSER: Parser = Object.freeze({
  id: "parser.es",
  version: 1,
  countries: Object.freeze(["ES"]),
  parse: (input: ParserInput) =>
    parsePostcodeFirst(input, addressLines(input), {
      country: "ES",
      postcode: /(?<![\p{L}\p{N}-])(?:E-)?\d{5}(?![\p{L}\p{N}])/giu,
      poBox: /^(?:apartado(?:\s+de\s+correos)?|apdo\.?)\s+(?<box>\d{1,6})$/diu,
      town: (text, seg, out) => {
        const t = townSeg(text, seg, "ES");
        if (!t) return;
        const m = PROVINCE.exec(t.text);
        const town = m ? groupSeg(text, t, m, "town") : null;
        const prov = m ? groupSeg(text, t, m, "prov") : null;
        if (town && prov) {
          out.add(spanOf("TwnNm", town));
          out.add(spanOf("CtrySubDvsn", prov));
        } else if (!/[()]/u.test(t.text)) out.add(spanOf("TwnNm", t));
      },
      street,
    }),
});
