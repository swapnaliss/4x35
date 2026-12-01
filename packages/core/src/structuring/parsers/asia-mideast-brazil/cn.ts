/**
 * China (`parser.cn`). Sources: UPU address guide for China; chromium-i18n CN (`fmt`
 * `%Z%n%S%C%D%n%A%n%O%n%N`, `lfmt` `%N%n%O%n%A%n%D%n%C%n%S, %Z`, `require` ACSZ, `zip` `\d{6}`,
 * provinces in `sub_keys` / `sub_lnames`). Mapping (design.md, CN table):
 * - Latin (small to big): postcode `\d{6}`, the only one -> PstCd; `… District` / `… Qu` -> DstrctNm;
 *   a province (`sub_lnames` base, optionally with Province / Sheng) -> CtrySubDvsn; the
 *   municipalities Beijing, Shanghai, Tianjin, Chongqing written bare -> TwnNm; the place-name piece
 *   directly before the postcode, or right after the district, -> TwnNm; street by the shared
 *   recogniser;
 * - Chinese script: spans only (no pinyin transform exists): province (`sub_keys`) -> CtrySubDvsn,
 *   but 北京市 / 上海市 / 天津市 / 重庆市 -> TwnNm; `…市` -> TwnNm; `…区` -> DstrctNm; the postcode.
 */
import { chromiumRecord } from "../../chromium.js";
import {
  type Builder,
  building,
  CJK_CHAR,
  defineParser,
  floor,
  foldKey,
  lastWordRun,
  matches,
  nameSet,
  type Piece,
  type PreparedLine,
  poBox,
  room,
  type Segment,
  STREET_SUFFIX,
  street,
  trimRange,
  uniqueToken,
  words,
} from "./common.js";

const REC = chromiumRecord("CN");
const NOT_MAINLAND = new Set(["Macau", "Taiwan", "Hong Kong", "澳门", "台湾", "香港"]);
const MUNICIPALITIES = nameSet(["Beijing", "Shanghai", "Tianjin", "Chongqing"]);
const MUNICIPALITIES_HAN = ["北京市", "上海市", "天津市", "重庆市"];
/** Province base names: `Guangdong Sheng` -> `Guangdong`, `Guangxi Zhuangzuzizhiqu` -> `Guangxi`. */
const PROVINCES = nameSet(
  (REC?.sub_lnames ?? "")
    .split("~")
    .filter((n) => n && !NOT_MAINLAND.has(n))
    .map((n) => n.split(" ")[0] ?? n)
    .filter((n) => !MUNICIPALITIES.has(foldKey(n))),
);
const PROVINCES_HAN: readonly string[] = [
  ...(REC?.sub_keys ?? "").split("~"),
  ...(REC?.sub_names ?? "").split("~"),
]
  .filter((n) => n && !NOT_MAINLAND.has(n) && !MUNICIPALITIES_HAN.includes(n))
  .sort((a, b) => b.length - a.length);

const POSTCODE = /(?<![\p{L}\p{M}\p{N}])(\d{6})(?![\p{L}\p{M}\p{N}])/dgu;
const PROVINCE_SUFFIX = /^([\p{L}\p{M}]+)(?:\s+(?:PROVINCE|SHENG))$/iu;
const DISTRICT_WORD = /^(?:DISTRICT|QU)$/iu;
const HYPHEN_QU = /^[\p{L}\p{M}]+-QU$/iu;
const SUFFIX_WORD = new RegExp(`^(?:${STREET_SUFFIX})$`, "iu");
const PLACE = /^[\p{L}\p{M}][\p{L}\p{M}\s'’-]*$/u;

const CJK = "[\\p{Script=Han}]";
const HAN_CITY = new RegExp(`^${CJK}+?市`, "u");
const HAN_DISTRICT = new RegExp(`^${CJK}+?区`, "u");

type Kind = "province" | "municipality" | null;
function placeKind(p: Piece): Kind {
  const key = foldKey(p.text);
  if (MUNICIPALITIES.has(key)) return "municipality";
  if (PROVINCES.has(key)) return "province";
  const m = PROVINCE_SUFFIX.exec(p.text);
  if (m && PROVINCES.has(foldKey(m[1] ?? ""))) return "province";
  return null;
}

const placeLike = (p: Piece | null | undefined): p is Piece =>
  !!p && PLACE.test(p.text) && words(p).length <= 3;

/** `Pudong New District`, `Chaoyang District`, `Haidian Qu`, `Haidian-qu`: up to three words
 * before the keyword, stopping at digits and street-type words. */
function district(b: Builder, segs: readonly Segment[]): Piece | null {
  for (const seg of segs) {
    for (const run of b.freeRuns(seg)) {
      const ws = words(run);
      for (let i = 0; i < ws.length; i++) {
        const w = ws[i];
        if (!w) continue;
        if (HYPHEN_QU.test(w.text))
          return b.span("DstrctNm", w.start, w.end, "cn.district") ? w : null;
        if (!DISTRICT_WORD.test(w.text) || i === 0) continue;
        let j = i;
        while (j > 0 && i - j < 3) {
          const prev = ws[j - 1];
          if (!prev || !/^[\p{L}\p{M}'’-]+$/u.test(prev.text) || SUFFIX_WORD.test(prev.text)) break;
          j--;
        }
        const first = ws[j];
        if (j === i || !first) continue;
        const piece = trimRange(b.text, first.start, w.end);
        if (piece && b.spanPiece("DstrctNm", piece, "cn.district")) return piece;
      }
    }
  }
  return null;
}

function place(b: Builder, p: Piece, rule: string): void {
  const kind = placeKind(p);
  if (kind === "province") b.span("CtrySubDvsn", p.start, p.end, `${rule}.province`);
  else if (placeLike(p)) b.span("TwnNm", p.start, p.end, `${rule}.city`);
}

function latin(
  b: Builder,
  lines: readonly PreparedLine[],
  pc: { value: Piece; seg: Segment } | null,
) {
  const segs = lines.flatMap((l) => l.segments);
  poBox(b, segs, "cn.po-box");
  room(b, segs, "cn.room");
  floor(b, segs, "cn.floor");
  const d = district(b, segs);
  street(b, segs, "cn.street");
  building(b, segs, "cn.building");

  // Province and municipality pieces anywhere.
  for (const seg of segs) {
    for (const run of b.freeRuns(seg)) {
      const kind = placeKind(run);
      if (kind === "province") b.span("CtrySubDvsn", run.start, run.end, "cn.province");
    }
  }
  // The city: directly before the postcode (`Shanghai 200120`), else the piece after the district.
  if (pc && b.free(pc.value.start, pc.value.end) === false) {
    const before = lastWordRun(b.text, pc.seg, pc.value.start);
    if (before && b.free(before.start, before.end)) place(b, before, "cn.postal");
    if (!b.has("TwnNm") && !before) {
      const i = segs.indexOf(pc.seg);
      const prev = segs[i - 1];
      const run = prev && prev.line === pc.seg.line ? b.whole(prev) : null;
      if (run) place(b, run, "cn.postal");
    }
  }
  if (!b.has("TwnNm") && d) {
    const seg = segs.find((s) => s.start <= d.start && d.end <= s.end);
    const after = seg ? trimRange(b.text, d.end, seg.end) : null;
    const next = seg ? segs[segs.indexOf(seg) + 1] : undefined;
    const candidate = after ?? (next ? b.whole(next) : null);
    if (
      candidate &&
      b.free(candidate.start, candidate.end) &&
      placeKind(candidate) !== "province"
    ) {
      if (placeLike(candidate))
        b.span("TwnNm", candidate.start, candidate.end, "cn.after-district");
    }
  }
  if (!b.has("TwnNm")) {
    for (const seg of segs) {
      const run = b.whole(seg);
      if (run && placeKind(run) === "municipality") {
        b.span("TwnNm", run.start, run.end, "cn.municipality");
        break;
      }
    }
  }
}

function han(b: Builder, line: PreparedLine): void {
  const first = line.text.search(CJK_CHAR);
  let at = line.start + Math.max(0, first);
  const rest = () => b.text.slice(at, line.end);
  const muni = MUNICIPALITIES_HAN.find((m) => rest().startsWith(m));
  if (muni) {
    if (b.span("TwnNm", at, at + muni.length, "cn.han-municipality")) at += muni.length;
  } else {
    const prov = PROVINCES_HAN.find((p) => rest().startsWith(p));
    if (prov && b.span("CtrySubDvsn", at, at + prov.length, "cn.han-province")) at += prov.length;
    const city = HAN_CITY.exec(rest());
    if (city && b.span("TwnNm", at, at + city[0].length, "cn.han-city")) at += city[0].length;
  }
  const dist = HAN_DISTRICT.exec(rest());
  if (dist) b.span("DstrctNm", at, at + dist[0].length, "cn.han-district");
}

export const cnParser = defineParser("CN", (b, lines) => {
  const segs = lines.flatMap((l) => l.segments);
  const pc = uniqueToken(b, matches(b, segs, POSTCODE, 1));
  if (pc) b.span("PstCd", pc.value.start, pc.value.end, "cn.postcode");
  for (const l of lines.filter((l) => CJK_CHAR.test(l.text))) han(b, l);
  latin(
    b,
    lines.filter((l) => !CJK_CHAR.test(l.text)),
    pc && !CJK_CHAR.test(pc.seg.text) ? pc : null,
  );
});
