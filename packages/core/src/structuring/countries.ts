/**
 * The country list bundled in core for the M1-07 country-only stage (pure data, no I/O).
 *
 * Source: the 30 countries of the committed chromium-i18n snapshot (`data/chromium-i18n/<CC>.json`,
 * fields `key` and `name`; Google libaddressinput Address Data Service, CC-BY 4.0, retrieved
 * 2026-11-24, see NOTICE), plus each country's ISO 3166-1 alpha-3 code (ISO 3166-1, a code list of
 * facts). The names are kept exactly as the snapshot spells them (upper case) and matched without
 * regard to case. M2-10 replaces this list with the chromium-i18n snapshot plus a closed alias list
 * (`country-alias` transform).
 */
export interface CountryEntry {
  /** ISO 3166-1 alpha-2, upper case. */
  readonly alpha2: string;
  /** ISO 3166-1 alpha-3, upper case. */
  readonly alpha3: string;
  /** English name as the chromium-i18n snapshot spells it. */
  readonly name: string;
}

export const COUNTRY_LIST_ID = "core.countries@m1";

export const COUNTRIES: readonly CountryEntry[] = Object.freeze(
  (
    [
      ["AE", "ARE", "UNITED ARAB EMIRATES"],
      ["AT", "AUT", "AUSTRIA"],
      ["AU", "AUS", "AUSTRALIA"],
      ["BE", "BEL", "BELGIUM"],
      ["BR", "BRA", "BRAZIL"],
      ["CA", "CAN", "CANADA"],
      ["CH", "CHE", "SWITZERLAND"],
      ["CN", "CHN", "CHINA"],
      ["DE", "DEU", "GERMANY"],
      ["DK", "DNK", "DENMARK"],
      ["ES", "ESP", "SPAIN"],
      ["FI", "FIN", "FINLAND"],
      ["FR", "FRA", "FRANCE"],
      ["GB", "GBR", "UNITED KINGDOM"],
      ["HK", "HKG", "HONG KONG"],
      ["IE", "IRL", "IRELAND"],
      ["IN", "IND", "INDIA"],
      ["IT", "ITA", "ITALY"],
      ["JP", "JPN", "JAPAN"],
      ["KR", "KOR", "SOUTH KOREA"],
      ["MX", "MEX", "MEXICO"],
      ["MY", "MYS", "MALAYSIA"],
      ["NL", "NLD", "NETHERLANDS"],
      ["NO", "NOR", "NORWAY"],
      ["PH", "PHL", "PHILIPPINES"],
      ["PL", "POL", "POLAND"],
      ["SE", "SWE", "SWEDEN"],
      ["SG", "SGP", "REP. OF SINGAPORE"],
      ["TW", "TWN", "TAIWAN"],
      ["US", "USA", "UNITED STATES"],
    ] as const
  ).map(([alpha2, alpha3, name]) => Object.freeze({ alpha2, alpha3, name })),
);

const BY_ALPHA2 = new Map(COUNTRIES.map((c) => [c.alpha2, c]));
const BY_ALPHA3 = new Map(COUNTRIES.map((c) => [c.alpha3, c]));
const BY_NAME = new Map(COUNTRIES.map((c) => [c.name, c]));

/** The entry for an alpha-2 code (any case), or undefined. */
export function countryByAlpha2(code: string): CountryEntry | undefined {
  return BY_ALPHA2.get(code.toUpperCase());
}

/** The entry for an alpha-3 code (any case), or undefined. */
export function countryByAlpha3(code: string): CountryEntry | undefined {
  return BY_ALPHA3.get(code.toUpperCase());
}

/** The entry for an English name (any case, inner whitespace collapsed), or undefined. */
export function countryByName(name: string): CountryEntry | undefined {
  return BY_NAME.get(name.replace(/\s+/g, " ").trim().toUpperCase());
}
