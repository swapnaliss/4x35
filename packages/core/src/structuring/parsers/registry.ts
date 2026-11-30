/**
 * The parser registry: the two group lists, in a fixed order. M2-12 and M2-13 add parsers to their
 * group's `index.ts` only, so they can work in parallel without touching this file.
 */
import { ASIA_MIDEAST_BRAZIL_PARSERS } from "./asia-mideast-brazil/index.js";
import { EUROPE_US_PARSERS } from "./europe-us/index.js";
import type { Parser } from "./types.js";

export const PARSERS: readonly Parser[] = Object.freeze([
  ...ASIA_MIDEAST_BRAZIL_PARSERS,
  ...EUROPE_US_PARSERS,
]);

/** The parsers that handle a country, in registry order. */
export function parsersFor(country: string, parsers: readonly Parser[] = PARSERS): Parser[] {
  return parsers.filter((p) => p.countries.includes(country));
}
