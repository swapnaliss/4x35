/**
 * Country templates (M2-24). Each template draws the gold elements for one country and lays them
 * out as clean lines; `src/render.ts` then applies the noise ops. The templates were written from
 * the chromium-i18n `fmt` data and the lists in `lists/` only: no parser code (M2-12, M2-13) was
 * read or imported, so the eval set does not share the parsers' assumptions (ADR 0020).
 */
import { GEONAMES } from "../lists/geonames.js";
import type { Rng } from "../src/rng.js";

export const ELEMENTS = [
  "StrtNm",
  "BldgNb",
  "BldgNm",
  "Flr",
  "Room",
  "PstBx",
  "PstCd",
  "TwnNm",
  "TwnLctnNm",
  "CtrySubDvsn",
  "Ctry",
] as const;
export type Element = (typeof ELEMENTS)[number];
export type Elements = Partial<Record<Element, string>>;

export type Script = "ja" | "hi" | "ru" | "ar" | "ko";
export type PostcodeSource = "geonames" | "japan-post" | "synthetic";
export type TownSource = "geonames" | "japan-post" | "list";

export interface Sources {
  PstCd?: PostcodeSource;
  TwnNm?: TownSource;
}

/** What a template draws for one row: gold elements plus layout details that are not gold. */
export interface Draft {
  elements: Elements;
  sources: Sources;
  /** The script of the address text, when it is not Latin. */
  script?: Script;
  /** The PO box label written before PstBx ("PO Box", "Postfach"), when the row has one. */
  poLabel?: string;
  /** A literal prefix written before PstCd ("SE-", "CEP "), when the template uses one. */
  pcPrefix?: string;
}

export interface DrawContext {
  rng: Rng;
  /** True when the row should carry a PO box instead of a street (the template may decline). */
  poBox: boolean;
  /** The script the row was drawn in, if any (one of the template's `scripts`). */
  script?: Script;
}

export interface CountryTemplate {
  readonly country: string;
  /** Scripts other than Latin a row of this country may use for its address (or name, for ru). */
  readonly scripts: readonly Script[];
  /** Street-type abbreviations ([full, abbreviation]) the `abbrev` op may apply to StrtNm. */
  readonly abbrevs: readonly (readonly [string, string])[];
  /** Draw the gold elements. */
  draw(ctx: DrawContext): Draft;
  /**
   * Lay the elements out as lines, without the country line. `el` holds the surface forms (the
   * omitted elements are missing). `sameLine` puts the town and postcode on one line.
   */
  layout(el: Elements, d: Draft, sameLine: boolean): string[];
}

/** Join the non-empty parts with `sep`. */
export function join(sep: string, ...parts: (string | undefined)[]): string {
  return parts.filter((p): p is string => p !== undefined && p !== "").join(sep);
}

/** The non-empty lines, in order. */
export function lines(...ls: (string | undefined)[]): string[] {
  return ls.filter((l): l is string => l !== undefined && l.trim() !== "");
}

/** The PO box line, or undefined. */
export function poLine(el: Elements, d: Draft): string | undefined {
  return el.PstBx === undefined ? undefined : `${d.poLabel ?? "PO Box"} ${el.PstBx}`;
}

/** The postcode with the draft's literal prefix, or undefined. */
export function pc(el: Elements, d: Draft): string | undefined {
  return el.PstCd === undefined ? undefined : `${d.pcPrefix ?? ""}${el.PstCd}`;
}

/** Town and postcode on one line (`pcFirst` order) or two lines. */
export function townLines(
  el: Elements,
  d: Draft,
  sameLine: boolean,
  pcFirst: boolean,
): (string | undefined)[] {
  const p = pc(el, d);
  if (sameLine) return [pcFirst ? join(" ", p, el.TwnNm) : join(" ", el.TwnNm, p)];
  return pcFirst ? [p, el.TwnNm] : [el.TwnNm, p];
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const draw = (rng: Rng, set: string): string => set[rng.int(set.length)] ?? "";

/** Completions of truncated GeoNames codes (BL-01 7130373522), drawn to fit the chromium pattern. */
const COMPLETE: Readonly<Record<string, (rng: Rng) => string>> = {
  GB: (r) => ` ${r.int(10)}${draw(r, "ABDEFGHJLNPQRSTUWXYZ")}${draw(r, "ABDEFGHJLNPQRSTUWXYZ")}`,
  CA: (r) => ` ${r.int(10)}${draw(r, "ABCEGHJKLMNPRSTVWXYZ")}${r.int(10)}`,
  NL: (r) => ` ${draw(r, "ABCDEFGHIJKLMNOPQRTUVWXYZ")}${draw(r, LETTERS)}`,
  IE: (r) => ` ${Array.from({ length: 4 }, () => draw(r, "0123456789ACDEFHKNPRTVWXY")).join("")}`,
};

export interface GeoPick {
  readonly postcode: string;
  readonly postcodeSource: PostcodeSource;
  readonly place: string;
  readonly admin1: string;
  readonly admin1Code: string;
}

/** A town/postcode pair from the GeoNames extract; truncated codes are completed (synthetic). */
export function geoPick(country: string, rng: Rng): GeoPick {
  const rows = GEONAMES[country];
  if (!rows || rows.length === 0) throw new Error(`no GeoNames extract for ${country}`);
  const [postcode, place, admin1, admin1Code] = rng.pick(rows);
  const complete = COMPLETE[country];
  return complete
    ? { postcode: postcode + complete(rng), postcodeSource: "synthetic", place, admin1, admin1Code }
    : { postcode, postcodeSource: "geonames", place, admin1, admin1Code };
}

/** A building number: digits, sometimes with a letter. */
export function buildingNumber(rng: Rng, max = 180, letter = 0.15): string {
  const n = String(rng.range(1, max));
  return rng.chance(letter) ? `${n}${draw(rng, "ABCD")}` : n;
}

/** A PO box number. */
export function poBoxNumber(rng: Rng): string {
  return String(rng.range(100, 9899));
}
