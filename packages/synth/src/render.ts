/**
 * The renderer (M2-24): turns a drafted gold address into at most 4 lines of at most 35 code points,
 * applying noise ops and recording each one in `renderOps`. Nothing is ever cut: a draw that does
 * not fit is redrawn with fewer ops (up to 32 attempts), and the gold follows the ops that were kept
 * (an omitted element and a missing country are absent from the gold too).
 */
import { COUNTRY_BY_CODE } from "../lists/countries.js";
import {
  type CountryTemplate,
  type Draft,
  ELEMENTS,
  type Element,
  type Elements,
  type Script,
  type Sources,
} from "../templates/index.js";
import type { Rng } from "./rng.js";

export const MAX_LINES = 4;
export const MAX_LINE_LENGTH = 35;
const ATTEMPTS = 32;

/** Elements a row may omit (the correct result is then empty). StrtNm and TwnNm are never omitted. */
export const OMITTABLE: readonly Element[] = [
  "PstCd",
  "BldgNb",
  "CtrySubDvsn",
  "TwnLctnNm",
  "Flr",
  "Room",
];

export type RenderOp =
  | { op: "omit"; element: Element }
  | { op: "po-box" }
  | { op: "abbrev"; from: string; to: string }
  | { op: "script"; script: Script }
  | { op: "country"; text: string }
  | { op: "town-postcode-same-line" }
  | { op: "care-of"; text: string }
  | { op: "name-in-lines" }
  | { op: "account-in-lines" }
  | { op: "upper" };

export interface RenderInput {
  readonly id: string;
  readonly country: string;
  readonly draft: Draft;
  /** The script of the row's name, when it is not Latin (a `ru` name on a Latin address). */
  readonly nameScript?: Script;
  readonly name: string;
  readonly account: string;
  /** A synthetic person for a C/O line. */
  readonly careOf: string;
}

export interface Rendered {
  readonly lines: string[];
  readonly renderOps: RenderOp[];
  readonly elements: Elements;
  readonly sources: Sources;
}

export class RenderError extends Error {
  constructor(readonly id: string) {
    super(`row ${id} does not fit ${MAX_LINES} x ${MAX_LINE_LENGTH} after ${ATTEMPTS} attempts`);
  }
}

const length = (s: string): number => [...s].length;
const NON_LATIN = /[^\p{Script=Latin}\p{Script=Common}]/u;

/** The Ctry texts a row may use: the ISO code, Latin names, and a local-script name for that script. */
function countryTexts(country: string, script: Script | undefined): string[] {
  const names = COUNTRY_BY_CODE.get(country)?.names ?? [];
  const local =
    script === "ja" || script === "hi" || script === "ar"
      ? names.filter((n) => NON_LATIN.test(n))
      : [];
  return [country, ...names.filter((n) => !NON_LATIN.test(n)), ...local];
}

/** The text of `value` in the rendered lines (the same rules as `surfaceForm`, without calling it). */
function applyStreet(value: string, ops: readonly RenderOp[]): string {
  const a = ops.find((o) => o.op === "abbrev");
  return a && a.op === "abbrev" ? value.replace(a.from, a.to) : value;
}

/** One draw of ops; `level` 0 is full noise, 1 is no optional noise, 2 also drops the country. */
function drawOps(rng: Rng, input: RenderInput, tpl: CountryTemplate, level: number): RenderOp[] {
  const { draft } = input;
  const el = draft.elements;
  const ops: RenderOp[] = [];
  if (level === 0 && rng.chance(0.12)) {
    const present = OMITTABLE.filter((e) => el[e] !== undefined);
    if (present.length > 0) ops.push({ op: "omit", element: rng.pick(present) });
  }
  if (el.PstBx !== undefined) ops.push({ op: "po-box" });
  if (level === 0 && el.StrtNm !== undefined) {
    const street = el.StrtNm;
    const usable = tpl.abbrevs.filter(([from]) => street.includes(from));
    if (usable.length > 0 && rng.chance(0.35)) {
      const [from, to] = rng.pick(usable);
      ops.push({ op: "abbrev", from, to });
    }
  }
  const script = draft.script ?? input.nameScript;
  if (script) ops.push({ op: "script", script });
  if (level < 2 && rng.chance(level === 0 ? 0.75 : 1)) {
    ops.push({ op: "country", text: rng.pick(countryTexts(input.country, draft.script)) });
  }
  if (rng.chance(level === 0 ? 0.7 : 0.5)) ops.push({ op: "town-postcode-same-line" });
  if (level === 0) {
    if (rng.chance(0.06)) ops.push({ op: "care-of", text: `C/O ${input.careOf}` });
    if (rng.chance(0.08)) ops.push({ op: "name-in-lines" });
    if (rng.chance(0.05)) ops.push({ op: "account-in-lines" });
    if (rng.chance(0.3)) ops.push({ op: "upper" });
  }
  return ops;
}

function build(input: RenderInput, tpl: CountryTemplate, ops: readonly RenderOp[]): string[] {
  const omitted = new Set(ops.flatMap((o) => (o.op === "omit" ? [o.element] : [])));
  const el: Elements = {};
  for (const e of ELEMENTS) {
    const v = input.draft.elements[e];
    if (v !== undefined && !omitted.has(e)) el[e] = e === "StrtNm" ? applyStreet(v, ops) : v;
  }
  const has = (k: RenderOp["op"]) => ops.some((o) => o.op === k);
  const body = tpl.layout(el, input.draft, has("town-postcode-same-line"));
  const careOf = ops.find((o) => o.op === "care-of");
  const country = ops.find((o) => o.op === "country");
  const out = [
    ...(has("name-in-lines") ? [input.name] : []),
    ...(careOf?.op === "care-of" ? [careOf.text] : []),
    ...body,
    ...(country?.op === "country" ? [country.text] : []),
    ...(has("account-in-lines") ? [`A/C ${input.account}`] : []),
  ];
  return has("upper") ? out.map((l) => l.toUpperCase()) : out;
}

const fits = (ls: readonly string[]): boolean =>
  ls.length >= 1 &&
  ls.length <= MAX_LINES &&
  ls.every((l) => length(l) <= MAX_LINE_LENGTH && l.trim() === l);

export function render(input: RenderInput, tpl: CountryTemplate, rng: Rng): Rendered {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const level = attempt < 16 ? 0 : attempt < 24 ? 1 : 2;
    const ops = drawOps(rng, input, tpl, level);
    const ls = build(input, tpl, ops);
    if (!fits(ls)) continue;
    const omitted = new Set(ops.flatMap((o) => (o.op === "omit" ? [o.element] : [])));
    const elements: Elements = {};
    for (const e of ELEMENTS) {
      const v = input.draft.elements[e];
      if (v !== undefined && !omitted.has(e)) elements[e] = v;
    }
    if (ops.some((o) => o.op === "country")) elements.Ctry = input.country;
    const sources: Sources = {};
    if (elements.PstCd !== undefined && input.draft.sources.PstCd)
      sources.PstCd = input.draft.sources.PstCd;
    if (elements.TwnNm !== undefined && input.draft.sources.TwnNm)
      sources.TwnNm = input.draft.sources.TwnNm;
    return { lines: ls, renderOps: ops, elements, sources };
  }
  throw new RenderError(input.id);
}

/**
 * The text an element's gold value takes in the lines (M2-24 S2): Ctry is the country op's text,
 * StrtNm takes the abbreviation, and `upper` upper-cases the result. Independent of `render`.
 */
export function surfaceForm(element: Element, value: string, ops: readonly RenderOp[]): string {
  let s = value;
  if (element === "Ctry") {
    const c = ops.find((o) => o.op === "country");
    s = c?.op === "country" ? c.text : value;
  } else if (element === "StrtNm") {
    const a = ops.find((o) => o.op === "abbrev");
    if (a?.op === "abbrev") s = s.replace(a.from, a.to);
  }
  return ops.some((o) => o.op === "upper") ? s.toUpperCase() : s;
}
