/**
 * Singapore (`parser.sg`). Sources: UPU address guide for Singapore; chromium-i18n SG (`fmt`
 * `%N%n%O%n%A%nSINGAPORE %Z`, `require` AZ, `zip` `\d{6}`). Mapping (design.md, SG table):
 * - `SINGAPORE 123456` -> TwnNm `SINGAPORE` (the format's literal locality line) + PstCd `123456`;
 *   `S123456` / `S(123456)` -> PstCd; otherwise the only 6-digit token -> PstCd; a bare `SINGAPORE`
 *   with no postcode is the country, and TwnNm stays empty;
 * - `Blk` / `Block 123A` -> BldgNb, the rest of its segment -> StrtNm;
 * - `#05-12` -> Flr `05` + Room `12`;
 * - street, room, floor (`Level 3`) and building by the shared recognisers.
 */
import {
  building,
  defineParser,
  floor,
  group,
  matches,
  room,
  street,
  uniqueToken,
} from "./common.js";

const TOWN_POSTCODE =
  /(?<![\p{L}\p{M}\p{N}])(SINGAPORE)\s*[-,]?\s*\(?(\d{6})\)?(?![\p{L}\p{M}\p{N}])/dgiu;
const S_POSTCODE = /(?<![\p{L}\p{M}\p{N}])S\s?\(?(\d{6})\)?(?![\p{L}\p{M}\p{N}])/dgu;
const BARE_POSTCODE = /(?<![\p{L}\p{M}\p{N}])(\d{6})(?![\p{L}\p{M}\p{N}])/dgu;
const UNIT =
  /(?<![\p{L}\p{M}\p{N}])(?:(?:UNIT|APT)\s*)?#\s?([A-Z]?\d{1,3})\s?-\s?(\d{1,5}[A-Z]?)(?![\p{L}\p{M}\p{N}])/dgiu;
const BLOCK = /(?<![\p{L}\p{M}\p{N}])(?:BLK|BLOCK)\.?\s*(\d{1,4}[A-Z]?)(?![\p{L}\p{M}\p{N}])/dgiu;
const STREET_REST = /^[\p{L}\p{M}][\p{L}\p{M}\s.'’-]*(?:\s\d{1,3}[A-Z]?)?$/u;

export const sgParser = defineParser("SG", (b, lines) => {
  const segs = lines.flatMap((l) => l.segments);

  const town = uniqueToken(b, matches(b, segs, TOWN_POSTCODE, 2));
  if (town) {
    const name = group(b.text, town.seg, town.m, 1);
    b.span("PstCd", town.value.start, town.value.end, "sg.postcode");
    if (name) b.span("TwnNm", name.start, name.end, "sg.town");
  }
  if (!b.has("PstCd")) {
    const s = uniqueToken(b, matches(b, segs, S_POSTCODE, 1));
    if (s && b.span("PstCd", s.value.start, s.value.end, "sg.postcode-s")) {
      b.claim(s.whole.start, s.value.start);
    }
  }
  if (!b.has("PstCd")) {
    const bare = uniqueToken(b, matches(b, segs, BARE_POSTCODE, 1));
    if (bare) b.span("PstCd", bare.value.start, bare.value.end, "sg.postcode-bare");
  }

  for (const u of matches(b, segs, UNIT, 1)) {
    if (!b.free(u.whole.start, u.whole.end)) continue;
    const roomNo = group(b.text, u.seg, u.m, 2);
    if (b.has("Flr") || b.has("Room") || !roomNo) continue;
    b.span("Flr", u.value.start, u.value.end, "sg.unit");
    b.span("Room", roomNo.start, roomNo.end, "sg.unit");
    b.claim(u.whole.start, u.value.start);
    b.claim(u.value.end, roomNo.start);
  }

  for (const blk of matches(b, segs, BLOCK, 1)) {
    if (b.has("BldgNb") || !b.free(blk.whole.start, blk.whole.end)) continue;
    b.span("BldgNb", blk.value.start, blk.value.end, "sg.block");
    b.claim(blk.whole.start, blk.value.start);
    const rest = b.freeRuns(blk.seg).find((r) => r.start >= blk.whole.end);
    if (rest && STREET_REST.test(rest.text))
      b.span("StrtNm", rest.start, rest.end, "sg.block-street");
  }

  room(b, segs, "sg.room");
  floor(b, segs, "sg.floor");
  building(b, segs, "sg.building");
  street(b, segs, "sg.street");
});
