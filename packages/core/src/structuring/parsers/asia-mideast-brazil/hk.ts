/**
 * Hong Kong (`parser.hk`). Sources: UPU address guide for Hong Kong (04/2025); chromium-i18n HK
 * (`fmt` `%S%n%C%n%A%n%O%n%N`, `lfmt` `%N%n%O%n%A%n%C%n%S`, `require` AS, no `zip`, areas in
 * `sub_keys`). Mapping (design.md, HK table):
 * - no postcode exists: no token ever becomes PstCd; `999077` (a placeholder that leaks into data)
 *   is claimed and raises `parser.hk.placeholder_postcode`;
 * - the three areas Kowloon / Hong Kong Island / New Territories (`sub_keys`, plus `N.T.`) as a whole
 *   piece or at the end of one -> CtrySubDvsn;
 * - a district or well-known locality (closed list: the 18 districts and localities named in the
 *   UPU guide's examples) as a whole piece or at the end of one -> TwnNm (chromium `%C`);
 * - Flat / Room / Unit -> Room, `12/F` -> Flr, building names -> BldgNm, street by the shared
 *   recognisers.
 */
import { chromiumRecord } from "../../chromium.js";
import {
  type Builder,
  building,
  defineParser,
  floor,
  foldKey,
  matches,
  nameSet,
  type Piece,
  room,
  type Segment,
  street,
  trimRange,
  words,
} from "./common.js";

export const HK_PLACEHOLDER_POSTCODE = "parser.hk.placeholder_postcode";

const AREAS = nameSet([...(chromiumRecord("HK")?.sub_keys ?? "").split("~"), "N.T."]);

/** The 18 districts (single generic words only with `District`) and common localities. */
const LOCALITIES = nameSet([
  "Central and Western",
  "Central & Western",
  "Wan Chai",
  "Eastern District",
  "Southern District",
  "Yau Tsim Mong",
  "Sham Shui Po",
  "Kowloon City",
  "Wong Tai Sin",
  "Kwun Tong",
  "Kwai Tsing",
  "Tsuen Wan",
  "Tuen Mun",
  "Yuen Long",
  "North District",
  "Tai Po",
  "Sha Tin",
  "Shatin",
  "Sai Kung",
  "Islands District",
  "Central",
  "Sheung Wan",
  "Admiralty",
  "Causeway Bay",
  "North Point",
  "Quarry Bay",
  "Tsim Sha Tsui",
  "Mong Kok",
  "Kowloon Bay",
  "Kowloon Tong",
  "Hung Hom",
  "Kwai Chung",
  "Tsing Yi",
  "Tseung Kwan O",
  "Aberdeen",
  "Chai Wan",
  "Lai Chi Kok",
  "Cheung Sha Wan",
  "San Po Kong",
  "Fo Tan",
  "Tung Chung",
]);

const PLACEHOLDER = /(?<![\p{L}\p{M}\p{N}])999077(?![\p{L}\p{M}\p{N}])/dgu;

/**
 * The longest word suffix of `run` whose key is in `set`. A one-word name only matches the whole
 * run: `Queen's Road Central` is a street, not a street plus the locality Central.
 */
function suffixIn(
  text: string,
  run: Piece,
  set: ReadonlySet<string>,
  singleWordSuffix = false,
): Piece | null {
  const ws = words(run);
  for (let n = Math.min(4, ws.length); n >= 1; n--) {
    const first = ws[ws.length - n];
    if (!first || (n === 1 && ws.length > 1 && !singleWordSuffix)) continue;
    const p = trimRange(text, first.start, run.end);
    if (p && set.has(foldKey(p.text))) return p;
  }
  return null;
}

function places(b: Builder, segs: readonly Segment[]): void {
  for (const seg of segs) {
    for (const run of b.freeRuns(seg)) {
      let rest: Piece | null = run;
      const area = suffixIn(b.text, run, AREAS, true);
      if (area && b.span("CtrySubDvsn", area.start, area.end, "hk.area")) {
        rest = trimRange(b.text, run.start, area.start);
      }
      if (!rest || b.has("TwnNm")) continue;
      const town = suffixIn(b.text, rest, LOCALITIES);
      if (town) b.span("TwnNm", town.start, town.end, "hk.district");
    }
  }
}

export const hkParser = defineParser("HK", (b, lines) => {
  const segs = lines.flatMap((l) => l.segments);
  for (const p of matches(b, segs, PLACEHOLDER, 0)) {
    b.claim(p.value.start, p.value.end);
    b.finding(
      HK_PLACEHOLDER_POSTCODE,
      "Hong Kong has no postcodes; 999077 is a placeholder and is not proposed as PstCd.",
    );
  }
  room(b, segs, "hk.room");
  floor(b, segs, "hk.floor");
  places(b, segs);
  building(b, segs, "hk.building");
  street(b, segs, "hk.street");
});
