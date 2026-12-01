/**
 * United Arab Emirates (`parser.ae`). Sources: UPU address guide for the UAE (09/2014: no postcodes,
 * deliveries to P.O. Boxes); chromium-i18n AE (`fmt` `%N%n%O%n%A%n%S`, `require` AS, no `zip`,
 * emirates in `sub_lnames`). Mapping (design.md, AE table):
 * - no postcode exists: no token ever becomes PstCd;
 * - `P.O. Box` / `PO BOX` / `POB` -> PstBx (the number);
 * - an emirate (`sub_lnames`, spelling variants, `Emirate of X`) as a whole piece or at the end of
 *   one -> CtrySubDvsn; the format has no locality element, so TwnNm is left empty;
 * - office / flat / floor / building / street by the shared recognisers.
 */
import { chromiumRecord } from "../../chromium.js";
import {
  building,
  defineParser,
  floor,
  foldKey,
  nameSet,
  type Piece,
  poBox,
  room,
  street,
  trimRange,
  words,
} from "./common.js";

const NAMES = [
  ...(chromiumRecord("AE")?.sub_lnames ?? "").split("~").filter(Boolean),
  "Umm Al Qaiwain",
  "Umm al-Quwain",
  "Ras Al-Khaimah",
  "Fujeirah",
];
const EMIRATES = nameSet([...NAMES, ...NAMES.map((n) => `Emirate of ${n}`)]);

function emirateSuffix(text: string, run: Piece): Piece | null {
  const ws = words(run);
  for (let n = Math.min(5, ws.length); n >= 1; n--) {
    const first = ws[ws.length - n];
    if (!first) continue;
    const p = trimRange(text, first.start, run.end);
    if (p && EMIRATES.has(foldKey(p.text))) return p;
  }
  return null;
}

export const aeParser = defineParser("AE", (b, lines) => {
  const segs = lines.flatMap((l) => l.segments);
  poBox(b, segs, "ae.po-box");
  room(b, segs, "ae.room");
  floor(b, segs, "ae.floor");
  building(b, segs, "ae.building");
  for (const seg of segs) {
    for (const run of b.freeRuns(seg)) {
      const e = emirateSuffix(b.text, run);
      if (e && b.span("CtrySubDvsn", e.start, e.end, "ae.emirate")) break;
    }
  }
  street(b, segs, "ae.street");
});
