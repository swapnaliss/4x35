/**
 * India (`parser.in`). Sources: UPU address guide for India; chromium-i18n IN (`fmt`
 * `%N%n%O%n%A%n%T%n%F%n%L%n%C %Z%n%S`, `require` ACSZ, `zip` `\d{6}`, states in `sub_keys` /
 * `sub_names`). Mapping (design.md, IN table):
 * - PIN `\d{6}` bounded by non-digits, the only one in the record -> PstCd, also when merged
 *   with the city (`MUMBAI 400001`, `Mumbai-400001`);
 * - the word run directly before the PIN (`%C %Z`) -> TwnNm, unless it is a state; a state there
 *   -> CtrySubDvsn and the city is the piece before it; a state with nothing before it leaves TwnNm
 *   empty (`DELHI 110034`: state or city is not settled by the text);
 * - a state name as a whole piece anywhere -> CtrySubDvsn;
 * - landmarks (`Near …`, `Opp. …`, `Behind …`) are claimed and never become StrtNm or anything else;
 * - `House No 21` / `H.No. 21` / `Door No 21` -> BldgNb;
 * - street, flat, floor, building and PO box by the shared recognisers.
 */
import { chromiumRecord } from "../../chromium.js";
import {
  type Builder,
  building,
  defineParser,
  floor,
  foldKey,
  lastWordRun,
  matches,
  nameSet,
  type Piece,
  poBox,
  room,
  type Segment,
  street,
  trimRange,
  uniqueToken,
  words,
} from "./common.js";

const REC = chromiumRecord("IN");
const STATES = nameSet([...(REC?.sub_keys ?? "").split("~"), ...(REC?.sub_names ?? "").split("~")]);

const PIN = /(?<![\p{L}\p{M}\p{N}])(\d{6})(?![\p{L}\p{M}\p{N}])/dgu;
const LANDMARK =
  /(?<![\p{L}\p{M}\p{N}])(?:NEAR|NR\.|OPP\.?|OPPOSITE|BEHIND|BESIDE|NEXT\s+TO|ADJACENT\s+TO|ADJ\.)(?![\p{L}\p{M}\p{N}])/iu;
const HOUSE_NO =
  /(?<![\p{L}\p{M}\p{N}])(?:HOUSE|H\.|DOOR)\s*NO\.?\s*:?\s*(\d{1,5}[A-Z]?(?:[/-]\d{1,4}[A-Z]?)?)(?![\p{L}\p{M}\p{N}])/dgiu;
const PLACE = /^[\p{L}\p{M}][\p{L}\p{M}\s.'’-]*$/u;

const isState = (p: Piece) => STATES.has(foldKey(p.text));

/** A piece that names a place: letters only, at most three words, not a landmark. */
const placeLike = (p: Piece | null | undefined): p is Piece =>
  !!p && PLACE.test(p.text) && words(p).length <= 3 && !LANDMARK.test(p.text);

/** A qualifier that makes a state name part of a city name (`New Delhi`, `South Goa`). */
const QUALIFIER = /^(?:NEW|OLD|NORTH|SOUTH|EAST|WEST|CENTRAL)$/iu;

/** Splits a trailing state off a word run: [rest, state]. */
function splitState(text: string, run: Piece): [Piece | null, Piece | null] {
  const ws = words(run);
  for (let n = Math.min(4, ws.length); n >= 1; n--) {
    const first = ws[ws.length - n];
    if (!first) continue;
    if (QUALIFIER.test(ws[ws.length - n - 1]?.text ?? "")) continue;
    const tail = { start: first.start, end: run.end, text: text.slice(first.start, run.end) };
    if (isState(tail)) return [trimRange(text, run.start, first.start), tail];
  }
  return [run, null];
}

/** The free piece before `seg` on the same line. */
function previousPiece(b: Builder, segs: readonly Segment[], seg: Segment): Piece | null {
  const i = segs.indexOf(seg);
  const prev = i > 0 ? segs[i - 1] : undefined;
  if (!prev || prev.line !== seg.line) return null;
  return b.whole(prev);
}

function postal(b: Builder, segs: readonly Segment[], pin: Piece, seg: Segment): void {
  const text = b.text;
  const after = trimRange(text, pin.end, seg.end);
  if (after && b.free(after.start, after.end)) {
    const a = lastWordRun(text, after, after.end);
    if (a && a.start === after.start && isState(a))
      b.span("CtrySubDvsn", a.start, a.end, "in.state");
  }
  let before = lastWordRun(text, seg, pin.start);
  let fromPrev = false;
  if (before && !b.free(before.start, before.end)) return;
  if (!before && trimRange(text, seg.start, pin.start) === null) {
    before = previousPiece(b, segs, seg);
    fromPrev = true;
  }
  if (!before) return;
  const [rest, state] = splitState(text, before);
  if (state) {
    b.span("CtrySubDvsn", state.start, state.end, "in.state");
    let city = rest;
    if (!city && !fromPrev) city = previousPiece(b, segs, seg);
    else if (!city) {
      const i = segs.indexOf(seg);
      const prev = segs[i - 1];
      city = prev ? previousPiece(b, segs, prev) : null;
    }
    if (placeLike(city) && !isState(city)) b.span("TwnNm", city.start, city.end, "in.city");
    return;
  }
  if (placeLike(before)) b.span("TwnNm", before.start, before.end, "in.city");
}

export const inParser = defineParser("IN", (b, lines) => {
  const segs = lines.flatMap((l) => l.segments);
  poBox(b, segs, "in.po-box");
  const pin = uniqueToken(b, matches(b, segs, PIN, 1));
  if (pin) b.span("PstCd", pin.value.start, pin.value.end, "in.pin");

  // Landmarks: from the keyword to the end of its segment, never an address element.
  for (const seg of segs) {
    const m = LANDMARK.exec(seg.text);
    if (!m) continue;
    for (const run of b.freeRuns({ start: seg.start + m.index, end: seg.end, text: "" })) {
      b.claim(run.start, run.end);
    }
  }

  room(b, segs, "in.flat");
  for (const h of matches(b, segs, HOUSE_NO, 1)) {
    if (
      b.free(h.whole.start, h.whole.end) &&
      b.span("BldgNb", h.value.start, h.value.end, "in.house-no")
    ) {
      b.claim(h.whole.start, h.value.start);
    }
  }
  floor(b, segs, "in.floor");
  if (pin && b.flags.some((f) => f.element === "PstCd")) postal(b, segs, pin.value, pin.seg);
  if (!b.has("CtrySubDvsn")) {
    for (const seg of segs) {
      const run = b.whole(seg);
      if (run && isState(run) && b.span("CtrySubDvsn", run.start, run.end, "in.state")) break;
    }
  }
  street(b, segs, "in.street");
  building(b, segs, "in.building");
});
