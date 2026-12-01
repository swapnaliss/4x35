/**
 * Italy (`parser.it`). chromium-i18n `%A%n%Z %C %S`, zip `\d{5}`, require `ACSZ`, `sub_keys` the
 * province codes; UPU (Poste Italiane): `Via …` then the number; CAP, town and province on the last
 * line (`00184 ROMA RM`).
 * - PstCd: the 5-digit CAP (span); `I-00184` through `postcode-format.it@1`.
 * - TwnNm + CtrySubDvsn: `00184 ROMA RM` or `00184 Roma (RM)`; the province only when it is a
 *   chromium IT `sub_key` written in upper case. A trailing two-letter code that is not a province
 *   leaves both empty (unsettled); with no trailing code the whole remainder is TwnNm.
 * - StrtNm + BldgNb: `Via del Corso 12`, `Via Roma, 12`, `Piazza Navona 3/A`, `12A`.
 * - PstBx: `Casella Postale 123`, `C.P. 123` -> `123`.
 */
import { countryFormat } from "../../chromium.js";
import type { Parser, ParserInput } from "../types.js";
import { addressLines, groupSeg, spanOf, townSeg } from "./common.js";
import { parsePostcodeFirst, streetThenNumber } from "./postcode-first.js";

const NUMBER = String.raw`\d{1,5}(?:\s?\/\s?[a-z0-9]{1,3}|[a-z])?`;
const PROVINCE = /^(?<town>.*?\p{L}.*?)\s+(?:\((?<pp>[A-Z]{2})\)|(?<p>[A-Z]{2}))$/du;
const PROVINCES = new Set(countryFormat("IT")?.subKeys ?? []);

export const IT_PARSER: Parser = Object.freeze({
  id: "parser.it",
  version: 1,
  countries: Object.freeze(["IT"]),
  parse: (input: ParserInput) =>
    parsePostcodeFirst(input, addressLines(input), {
      country: "IT",
      postcode: /(?<![\p{L}\p{N}-])(?:I-)?\d{5}(?![\p{L}\p{N}])/giu,
      poBox: /^(?:casella\s+postale|c\.\s?p\.|cp)\s+(?<box>\d{1,6})$/diu,
      town: (text, seg, out) => {
        const t = townSeg(text, seg, "IT");
        if (!t) return;
        const m = PROVINCE.exec(t.text);
        const prov = m ? (groupSeg(text, t, m, "pp") ?? groupSeg(text, t, m, "p")) : null;
        const town = m ? groupSeg(text, t, m, "town") : null;
        if (prov && town && PROVINCES.has(prov.text)) {
          out.add(spanOf("TwnNm", town));
          out.add(spanOf("CtrySubDvsn", prov));
        } else if (!m && !/[()]/u.test(t.text)) out.add(spanOf("TwnNm", t));
      },
      street: (text, segs, out) => streetThenNumber(text, segs, NUMBER, out),
    }),
});
