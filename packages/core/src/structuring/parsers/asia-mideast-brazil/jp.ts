/**
 * Japan (`parser.jp`). Sources: UPU address guide for Japan; chromium-i18n JP (`fmt`
 * `〒%Z%n%S%n%A%n%O%n%N`, `lfmt` `%N%n%O%n%A, %S%n%Z`, `require` ASZ, `zip` `\d{3}-?\d{4}`,
 * prefectures in `sub_keys` / `sub_lnames`). Mapping (design.md, JP table):
 * - postcode `\d{3}-?\d{4}` (optionally after 〒), the only such token -> PstCd;
 * - `<name>-ku` ward -> DstrctNm; `<name>-shi` / `<name> City` -> TwnNm;
 * - a prefecture (`sub_lnames`, with -ken/-fu/-to/Prefecture) -> CtrySubDvsn, except a bare
 *   prefecture-named token right after a ward when no city is written -> TwnNm (wards exist only
 *   inside cities: `Bunkyo-ku, TOKYO` is Tokyo's Bunkyo ward); a bare name counts only as a whole
 *   piece (`OSAKA SAMPLE TRADING` is a name, not a prefecture);
 * - the town area before the ward (or city) -> TwnLctnNm; chōme-ban-gō (`4-3-2`) is not a BldgNb
 *   and stays unassigned; building / floor by the shared recognisers;
 * - kanji/kana lines: kanji spans only (prefecture `sub_keys`, `…市`, `…区`, the town area) and
 *   the postcode; never a Latin value (romanised values come from Japan Post, M2-11).
 */
import { chromiumRecord } from "../../chromium.js";
import {
  type Builder,
  building,
  CJK_CHAR,
  defineParser,
  floor,
  foldKey,
  matches,
  nameSet,
  type Piece,
  type PreparedLine,
  room,
  type Segment,
  trimRange,
  uniqueToken,
  words,
} from "./common.js";

const REC = chromiumRecord("JP");
const PREF_LATIN = nameSet((REC?.sub_lnames ?? "").split("~").filter(Boolean));
const PREF_KANJI: readonly string[] = (REC?.sub_keys ?? "").split("~").filter(Boolean);

const POSTCODE = /(?<![\p{L}\p{M}\p{N}-])(〒\s?)?(\d{3}-?\d{4})(?![\p{L}\p{M}\p{N}-])/dgu;
const WARD = /^[\p{L}\p{M}]+(?:-|\s)KU$/iu;
const CITY = /^[\p{L}\p{M}]+(?:-|\s)(?:SHI|CITY)$/iu;
const PREF_SUFFIX = /^([\p{L}\p{M}]+)(?:(?:-|\s)(?:KEN|FU|TO)|\s+PREFECTURE)$/iu;
const BLOCK_WORD = /^(?:\d+(?:-\d+)*|\d+-?CHOME)$/iu;
const LETTERS = /^[\p{L}\p{M}'’-]+$/u;

const CJK = "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ヶ々]";
const KANJI_CITY = new RegExp(`^${CJK}+?市(?:市)?`, "u");
const KANJI_WARD = new RegExp(`^${CJK}+?区`, "u");
const KANJI_AREA = new RegExp(
  `^(${CJK}+?)(?=[0-9０-９]|[一二三四五六七八九十〇]+(?:丁目|番)|丁目|$|[^\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ヶ々])`,
  "u",
);

interface Group extends Piece {
  /** The group is the whole free run (a bare prefecture name counts only then). */
  readonly whole: boolean;
}

/** Word groups of a run: single words and two-word pairs (`Bunkyo ku`, `Yokohama City`). */
function wordGroups(run: Piece, text: string): Group[] {
  const ws = words(run);
  const out: Group[] = [];
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    if (!w) continue;
    out.push({ ...w, whole: ws.length === 1 });
    const next = ws[i + 1];
    if (next) {
      const pair = { start: w.start, end: next.end, text: text.slice(w.start, next.end) };
      out.push({ ...pair, whole: ws.length === 2 });
    }
  }
  return out;
}

/** Whether only separators, or text outside every prepared segment (an MT101 `3/JP/` code, a
 * skipped line), lies between `from` and `to`. */
function adjacent(text: string, segs: readonly Segment[], from: number, to: number): boolean {
  if (from > to) return false;
  for (let i = from; i < to; i++) {
    if (/[\s,;]/u.test(text.charAt(i))) continue;
    if (segs.some((s) => s.start <= i && i < s.end)) return false;
  }
  return true;
}

/** The town area: letter words directly before `anchor` in its run, else the previous segment. */
function townArea(b: Builder, segs: readonly Segment[], anchor: Piece): void {
  const seg = segs.find((s) => s.start <= anchor.start && anchor.end <= s.end);
  if (!seg) return;
  const before = trimRange(b.text, seg.start, anchor.start);
  let source: Piece | null = before;
  if (!source) {
    const i = segs.indexOf(seg);
    const prev = i > 0 ? segs[i - 1] : undefined;
    source = prev ? (b.freeRuns(prev).at(-1) ?? null) : null;
  }
  if (!source || !b.free(source.start, source.end)) return;
  const ws = words(source);
  while (ws.length > 0 && BLOCK_WORD.test(ws[0]?.text ?? "")) ws.shift();
  while (ws.length > 0 && BLOCK_WORD.test(ws.at(-1)?.text ?? "")) ws.pop();
  const first = ws[0];
  const last = ws.at(-1);
  if (!first || !last || ws.length > 3 || !ws.every((w) => LETTERS.test(w.text))) return;
  b.span("TwnLctnNm", first.start, last.end, "jp.town-area");
}

function latin(b: Builder, lines: readonly PreparedLine[]): void {
  const segs = lines.flatMap((l) => l.segments);
  room(b, segs, "jp.room");
  floor(b, segs, "jp.floor");
  building(b, segs, "jp.building");

  const groups = segs.flatMap((s) => b.freeRuns(s).flatMap((r) => wordGroups(r, b.text)));
  const ward = groups.find((g) => WARD.test(g.text) && b.free(g.start, g.end));
  if (ward) b.span("DstrctNm", ward.start, ward.end, "jp.ward");
  const city = groups.find((g) => CITY.test(g.text) && b.free(g.start, g.end));
  if (city) b.span("TwnNm", city.start, city.end, "jp.city");

  for (const g of groups) {
    if (!b.free(g.start, g.end)) continue;
    const suffixed = PREF_SUFFIX.exec(g.text);
    if (suffixed && PREF_LATIN.has(foldKey(suffixed[1] ?? ""))) {
      b.span("CtrySubDvsn", g.start, g.end, "jp.prefecture");
      continue;
    }
    if (!g.whole || g.text.includes(" ") || !PREF_LATIN.has(foldKey(g.text))) continue;
    if (ward && !city && !b.has("TwnNm") && adjacent(b.text, segs, ward.end, g.start)) {
      b.span("TwnNm", g.start, g.end, "jp.ward-city");
    } else {
      b.span("CtrySubDvsn", g.start, g.end, "jp.prefecture");
    }
  }

  const anchor = ward ?? city;
  if (anchor) townArea(b, segs, anchor);
}

function kanji(b: Builder, line: PreparedLine): void {
  const text = b.text;
  const firstCjk = line.text.search(CJK_CHAR);
  let at = line.start + Math.max(0, firstCjk);
  const pref = PREF_KANJI.map((p) => ({ p, i: line.text.indexOf(p) }))
    .filter((x) => x.i >= 0)
    .sort((x, y) => x.i - y.i)[0];
  if (pref) {
    const s = line.start + pref.i;
    if (b.span("CtrySubDvsn", s, s + pref.p.length, "jp.kanji-prefecture")) at = s + pref.p.length;
  }
  const rest = () => text.slice(at, line.end);
  let anchored = false;
  const city = KANJI_CITY.exec(rest());
  if (city && b.span("TwnNm", at, at + city[0].length, "jp.kanji-city")) {
    at += city[0].length;
    anchored = true;
  }
  const ward = KANJI_WARD.exec(rest());
  if (ward && b.span("DstrctNm", at, at + ward[0].length, "jp.kanji-ward")) {
    at += ward[0].length;
    anchored = true;
  }
  if (!anchored) return;
  const area = KANJI_AREA.exec(rest());
  const g = area?.[1];
  if (g && CJK_CHAR.test(g)) b.span("TwnLctnNm", at, at + g.length, "jp.kanji-town-area");
}

export const jpParser = defineParser("JP", (b, lines) => {
  const segs = lines.flatMap((l) => l.segments);
  const pc = uniqueToken(b, matches(b, segs, POSTCODE, 2));
  if (pc && b.span("PstCd", pc.value.start, pc.value.end, "jp.postcode")) {
    b.claim(pc.whole.start, pc.value.start);
  }
  const cjk = lines.filter((l) => CJK_CHAR.test(l.text));
  for (const l of cjk) kanji(b, l);
  latin(
    b,
    lines.filter((l) => !CJK_CHAR.test(l.text)),
  );
});
