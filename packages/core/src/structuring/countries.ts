/**
 * The country list in core (pure data, no I/O): every officially assigned ISO 3166-1 alpha-2 code
 * (249), its alpha-3 code, and the English name the chromium-i18n snapshot gives it
 * (`packages/core/data/chromium-i18n/countries.json`, CC-BY 4.0, see NOTICE). M2-10 replaced M1-07's
 * 30-country list; spellings beyond codes and names go through the `country-alias` transform.
 */
import { ISO_3166_ALPHA2 } from "../rules/country-codes.js";
import { alpha3Of, resolveCountry } from "../transforms/country-alias.js";
import { chromiumRecord } from "./chromium.js";

export interface CountryEntry {
  /** ISO 3166-1 alpha-2, upper case. */
  readonly alpha2: string;
  /** ISO 3166-1 alpha-3, upper case. */
  readonly alpha3: string;
  /** English name as the chromium-i18n snapshot spells it (empty when it has none). */
  readonly name: string;
}

export const COUNTRY_LIST_ID = "core.countries@m2-10";

export const COUNTRIES: readonly CountryEntry[] = Object.freeze(
  [...ISO_3166_ALPHA2].sort().map((alpha2) =>
    Object.freeze({
      alpha2,
      alpha3: alpha3Of(alpha2) ?? "",
      name: chromiumRecord(alpha2)?.name ?? "",
    }),
  ),
);

const BY_ALPHA2 = new Map(COUNTRIES.map((c) => [c.alpha2, c]));
const BY_ALPHA3 = new Map(COUNTRIES.map((c) => [c.alpha3, c]));

/** The entry for an alpha-2 code (any case), or undefined. */
export function countryByAlpha2(code: string): CountryEntry | undefined {
  return BY_ALPHA2.get(code.toUpperCase());
}

/** The entry for an alpha-3 code (any case), or undefined. */
export function countryByAlpha3(code: string): CountryEntry | undefined {
  return BY_ALPHA3.get(code.toUpperCase());
}

/** The entry for a chromium-i18n name or a closed alias (any case, whitespace collapsed). */
export function countryByName(name: string): CountryEntry | undefined {
  const r = resolveCountry(name);
  return r && (r.kind === "name" || r.kind === "alias") ? BY_ALPHA2.get(r.alpha2) : undefined;
}
