/**
 * Brazil (`parser.br`). Sources: UPU address guide for Brazil; chromium-i18n BR (`fmt`
 * `%O%n%N%n%A%n%D%n%C-%S%n%Z`, `require` ASCZ, `upper` CS, `zip` `\d{5}-?\d{3}`, states in
 * `sub_keys`). Mapping (design.md, BR table):
 * - CEP `\d{5}-?\d{3}`, the only one -> PstCd: with the dash as written (`span`), without it through
 *   `postcode-format.br@1` (`transform`; the dash is inserted only by that table entry); a dotted
 *   CEP (`01.310-100`) is not a CEP shape and stays empty;
 * - `CIDADE - UF`, `CIDADE/UF`, `CIDADE UF`, or `CIDADE, UF` (UF in `sub_keys`) -> TwnNm + CtrySubDvsn;
 * - `Rua|Av.|Avenida|Alameda|Travessa|Praça|Estrada|Rodovia|Largo … , 123` -> StrtNm + BldgNb
 *   (`s/n` gives no BldgNb);
 * - bairro -> DstrctNm: `- Bela Vista` after the number, `Bairro X`, or the one-piece line / piece
 *   between the street and the city (`%A%n%D%n%C-%S`);
 * - `Apto` / `Sala` / `Conj.` -> Room, `5º andar` -> Flr; building names by the shared recogniser.
 */
import { getTransform } from "../../../transforms/table.js";
import { chromiumRecord } from "../../chromium.js";
import {
  type Builder,
  building,
  defineParser,
  floor,
  group,
  matches,
  type Piece,
  type PreparedLine,
  room,
  type Segment,
  uniqueToken,
} from "./common.js";

const UF = new Set((chromiumRecord("BR")?.sub_keys ?? "").split("~").filter(Boolean));
const CEP_FORMAT = getTransform("postcode-format.br", 1);

const CEP = /(?<![\p{L}\p{M}\p{N}.])(?:CEP\s*:?\s*)?(\d{5}-?\d{3})(?![\p{L}\p{M}\p{N}.-])/dgiu;
const CITY_UF = /^([\p{L}\p{M}][\p{L}\p{M}\s.'’-]*?)\s*(?:[-–—/]\s*|\s)([A-Z]{2})$/du;
const PLACE = /^[\p{L}\p{M}][\p{L}\p{M}\s.'’-]*$/u;
const STREET_TYPE =
  "RUA|R\\.|AVENIDA|AV\\.?|ALAMEDA|AL\\.|TRAVESSA|TV\\.|TRAV\\.|PRAÇA|PRACA|PÇA\\.?|ESTRADA|ESTR\\.|RODOVIA|ROD\\.|LARGO|LGO\\.";
const STREET_NAME = new RegExp(
  `^((?:${STREET_TYPE})\\s+[^\\d,]*?[\\p{L}\\p{M}.])(?:(?:\\s*,\\s*|\\s+)(?:N[º°O.]\\.?\\s*|N\\s+)?(\\d{1,6}[A-Z]?|S\\/N))?(?:\\s*[-–]\\s*([\\p{L}\\p{M}][\\p{L}\\p{M}\\s.'’-]*))?$`,
  "iud",
);
const NUMBER =
  /^(?:N[º°O.]\.?\s*|N\s+)?(\d{1,6}[A-Z]?|S\/N)(?:\s*[-–]\s*([\p{L}\p{M}][\p{L}\p{M}\s.'’-]*))?$/diu;
const BAIRRO = /^BAIRRO\s*:?\s+([\p{L}\p{M}][\p{L}\p{M}\s.'’-]*)$/diu;
const BR_ROOM =
  /(?<![\p{L}\p{M}\p{N}])(?:APTO?\.?|APARTAMENTO|AP\.|SALA|CONJ\.?|CONJUNTO|CJ\.?)\s*(?:N[º°O.]\.?\s*)?(\d{1,6}[A-Z]?)(?![\p{L}\p{M}\p{N}])/dgiu;
const BR_FLOOR: readonly RegExp[] = [
  /(?<![\p{L}\p{M}\p{N}])(\d{1,3})\s?[º°O]?\s*ANDAR(?![\p{L}\p{M}\p{N}])/dgiu,
  /(?<![\p{L}\p{M}\p{N}])ANDAR\s*(\d{1,3})(?![\p{L}\p{M}\p{N}])/dgiu,
];

/** BldgNb, unless `s/n` (sem número): then the marker is claimed and no number is emitted. */
function number(b: Builder, p: Piece | null): void {
  if (!p) return;
  if (/^S\/N$/iu.test(p.text)) b.claim(p.start, p.end);
  else b.span("BldgNb", p.start, p.end, "br.number");
}

function streets(b: Builder, segs: readonly Segment[]): Segment | null {
  for (const [i, seg] of segs.entries()) {
    const run = b.freeRuns(seg)[0];
    if (!run) continue;
    const m = STREET_NAME.exec(run.text);
    if (!m) continue;
    if (!b.spanPiece("StrtNm", group(b.text, run, m, 1), "br.street")) return null;
    number(b, group(b.text, run, m, 2));
    b.spanPiece("DstrctNm", group(b.text, run, m, 3), "br.bairro-dash");
    let last = seg;
    const next = segs[i + 1];
    if (!m[2] && next && next.line === seg.line) {
      const nrun = b.whole(next);
      const n = nrun ? NUMBER.exec(nrun.text) : null;
      if (nrun && n) {
        number(b, group(b.text, nrun, n, 1));
        b.spanPiece("DstrctNm", group(b.text, nrun, n, 2), "br.bairro-dash");
        last = next;
      }
    }
    return last;
  }
  return null;
}

/** `CIDADE - UF` in one piece, or `CIDADE, UF` over two: the segment holding the city. */
function cityUf(b: Builder, segs: readonly Segment[]): Segment | null {
  for (const [i, seg] of segs.entries()) {
    for (const run of b.freeRuns(seg)) {
      const m = CITY_UF.exec(run.text);
      const uf = m ? group(b.text, run, m, 2) : null;
      const city = m ? group(b.text, run, m, 1) : null;
      if (uf && city && UF.has(uf.text)) {
        b.span("TwnNm", city.start, city.end, "br.city");
        b.span("CtrySubDvsn", uf.start, uf.end, "br.uf");
        return seg;
      }
      const prev = segs[i - 1];
      if (UF.has(run.text) && run.start === seg.start && prev && prev.line === seg.line) {
        const prun = b.whole(prev);
        if (prun && PLACE.test(prun.text)) {
          b.span("TwnNm", prun.start, prun.end, "br.city");
          b.span("CtrySubDvsn", run.start, run.end, "br.uf");
          return prev;
        }
      }
    }
  }
  return null;
}

function bairro(
  b: Builder,
  lines: readonly PreparedLine[],
  segs: readonly Segment[],
  streetSeg: Segment | null,
  citySeg: Segment | null,
): void {
  for (const seg of segs) {
    const run = b.whole(seg);
    const m = run ? BAIRRO.exec(run.text) : null;
    if (run && m && b.spanPiece("DstrctNm", group(b.text, run, m, 1), "br.bairro")) {
      b.claim(run.start, run.end);
      return;
    }
  }
  if (b.has("DstrctNm") || !streetSeg || !citySeg) return;
  // The piece between the street and the city: the next piece on the street's line, or a line of
  // its own between the street line and the city line.
  const between = segs.filter((s) => s.start > streetSeg.end && s.end < citySeg.start);
  if (between.length !== 1) return;
  const only = between[0];
  if (!only) return;
  const line = lines.find((l) => l.index === only.line);
  const ownLine = line && line.segments.length === 1 && only.line !== citySeg.line;
  const sameLine = only.line === citySeg.line && only.line === streetSeg.line;
  const run = b.whole(only);
  if (run && (ownLine || sameLine) && PLACE.test(run.text)) {
    b.span("DstrctNm", run.start, run.end, "br.bairro-position");
  }
}

export const brParser = defineParser("BR", (b, lines) => {
  const segs = lines.flatMap((l) => l.segments);
  const cep = uniqueToken(b, matches(b, segs, CEP, 1));
  if (cep && CEP_FORMAT) {
    const { start, end, text } = cep.value;
    const ok = text.includes("-")
      ? b.span("PstCd", start, end, "br.cep")
      : b.transform(
          "PstCd",
          { id: CEP_FORMAT.id, version: CEP_FORMAT.version },
          start,
          end,
          CEP_FORMAT.apply(text),
          "br.cep-format",
        );
    if (ok) b.claim(cep.whole.start, start);
  }
  room(b, segs, "br.room", BR_ROOM);
  floor(b, segs, "br.floor", BR_FLOOR);
  const streetSeg = streets(b, segs);
  const citySeg = cityUf(b, segs);
  bairro(b, lines, segs, streetSeg, citySeg);
  building(b, segs, "br.building");
});
