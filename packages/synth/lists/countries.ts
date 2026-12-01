// The 30 demo countries (M2-24 scope 3) with the facts the generator needs. Written for this ticket.
// `names` are the texts a row may use for Ctry (English, local, and the ISO code is always allowed).

export interface CountryFacts {
  readonly code: string;
  /** Rows at 500: 20 for the storyboard ten, 15 for the rest. */
  readonly weight: 2 | 1;
  readonly currency: string;
  /** Minor units of the currency (0 for JPY and KRW). */
  readonly decimals: 0 | 2;
  /** Texts that name the country (case-insensitive). The first is the English name. */
  readonly names: readonly string[];
  /** IBAN length and BBAN shape (`n` digit, `a` capital letter, `c` digit or capital), or null. */
  readonly iban: { readonly length: number; readonly bban: string } | null;
  /** Digits of a domestic account number where the country has no IBAN. */
  readonly accountDigits: number;
}

export const COUNTRIES: readonly CountryFacts[] = [
  {
    code: "JP",
    weight: 2,
    currency: "JPY",
    decimals: 0,
    names: ["Japan", "Nippon", "日本"],
    iban: null,
    accountDigits: 7,
  },
  {
    code: "IN",
    weight: 2,
    currency: "INR",
    decimals: 2,
    names: ["India", "Bharat", "भारत"],
    iban: null,
    accountDigits: 14,
  },
  {
    code: "DE",
    weight: 2,
    currency: "EUR",
    decimals: 2,
    names: ["Germany", "Deutschland"],
    iban: { length: 22, bban: "nnnnnnnnnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "CN",
    weight: 2,
    currency: "CNY",
    decimals: 2,
    names: ["China", "PR China", "中国"],
    iban: null,
    accountDigits: 19,
  },
  {
    code: "SG",
    weight: 2,
    currency: "SGD",
    decimals: 2,
    names: ["Singapore"],
    iban: null,
    accountDigits: 11,
  },
  {
    code: "HK",
    weight: 2,
    currency: "HKD",
    decimals: 2,
    names: ["Hong Kong", "Hong Kong SAR", "香港"],
    iban: null,
    accountDigits: 12,
  },
  {
    code: "AE",
    weight: 2,
    currency: "AED",
    decimals: 2,
    names: ["United Arab Emirates", "UAE", "الإمارات"],
    iban: { length: 23, bban: "nnnnnnnnnnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "BR",
    weight: 2,
    currency: "BRL",
    decimals: 2,
    names: ["Brazil", "Brasil"],
    iban: { length: 29, bban: "nnnnnnnnnnnnnnnnnnnnnnnac" },
    accountDigits: 0,
  },
  {
    code: "GB",
    weight: 2,
    currency: "GBP",
    decimals: 2,
    names: ["United Kingdom", "UK", "Great Britain"],
    iban: { length: 22, bban: "aaaannnnnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "US",
    weight: 2,
    currency: "USD",
    decimals: 2,
    names: ["United States", "USA", "United States of America"],
    iban: null,
    accountDigits: 12,
  },
  {
    code: "FR",
    weight: 1,
    currency: "EUR",
    decimals: 2,
    names: ["France"],
    iban: { length: 27, bban: "nnnnnnnnnnnnnnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "NL",
    weight: 1,
    currency: "EUR",
    decimals: 2,
    names: ["Netherlands", "Nederland", "The Netherlands"],
    iban: { length: 18, bban: "aaaannnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "ES",
    weight: 1,
    currency: "EUR",
    decimals: 2,
    names: ["Spain", "España"],
    iban: { length: 24, bban: "nnnnnnnnnnnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "IT",
    weight: 1,
    currency: "EUR",
    decimals: 2,
    names: ["Italy", "Italia"],
    iban: { length: 27, bban: "annnnnnnnnnnnnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "SE",
    weight: 1,
    currency: "SEK",
    decimals: 2,
    names: ["Sweden", "Sverige"],
    iban: { length: 24, bban: "nnnnnnnnnnnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "DK",
    weight: 1,
    currency: "DKK",
    decimals: 2,
    names: ["Denmark", "Danmark"],
    iban: { length: 18, bban: "nnnnnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "NO",
    weight: 1,
    currency: "NOK",
    decimals: 2,
    names: ["Norway", "Norge"],
    iban: { length: 15, bban: "nnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "FI",
    weight: 1,
    currency: "EUR",
    decimals: 2,
    names: ["Finland", "Suomi"],
    iban: { length: 18, bban: "nnnnnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "CH",
    weight: 1,
    currency: "CHF",
    decimals: 2,
    names: ["Switzerland", "Schweiz", "Suisse"],
    iban: { length: 21, bban: "nnnnnnnnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "BE",
    weight: 1,
    currency: "EUR",
    decimals: 2,
    names: ["Belgium", "Belgique", "België"],
    iban: { length: 16, bban: "nnnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "AT",
    weight: 1,
    currency: "EUR",
    decimals: 2,
    names: ["Austria", "Österreich"],
    iban: { length: 20, bban: "nnnnnnnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "PL",
    weight: 1,
    currency: "PLN",
    decimals: 2,
    names: ["Poland", "Polska"],
    iban: { length: 28, bban: "nnnnnnnnnnnnnnnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "IE",
    weight: 1,
    currency: "EUR",
    decimals: 2,
    names: ["Ireland", "Éire"],
    iban: { length: 22, bban: "aaaannnnnnnnnnnnnn" },
    accountDigits: 0,
  },
  {
    code: "KR",
    weight: 1,
    currency: "KRW",
    decimals: 0,
    names: ["South Korea", "Korea", "Republic of Korea"],
    iban: null,
    accountDigits: 13,
  },
  {
    code: "PH",
    weight: 1,
    currency: "PHP",
    decimals: 2,
    names: ["Philippines"],
    iban: null,
    accountDigits: 12,
  },
  {
    code: "TW",
    weight: 1,
    currency: "TWD",
    decimals: 2,
    names: ["Taiwan"],
    iban: null,
    accountDigits: 14,
  },
  {
    code: "MY",
    weight: 1,
    currency: "MYR",
    decimals: 2,
    names: ["Malaysia"],
    iban: null,
    accountDigits: 12,
  },
  {
    code: "AU",
    weight: 1,
    currency: "AUD",
    decimals: 2,
    names: ["Australia"],
    iban: null,
    accountDigits: 15,
  },
  {
    code: "CA",
    weight: 1,
    currency: "CAD",
    decimals: 2,
    names: ["Canada"],
    iban: null,
    accountDigits: 12,
  },
  {
    code: "MX",
    weight: 1,
    currency: "MXN",
    decimals: 2,
    names: ["Mexico", "México"],
    iban: null,
    accountDigits: 18,
  },
];

export const COUNTRY_BY_CODE: ReadonlyMap<string, CountryFacts> = new Map(
  COUNTRIES.map((c) => [c.code, c]),
);

/** The country a Ctry text names (an alpha-2 code or any listed name, case-insensitive). */
export function countryOfText(text: string): string | undefined {
  const t = text.trim().toLocaleUpperCase("en");
  for (const c of COUNTRIES) {
    if (t === c.code || c.names.some((n) => n.toLocaleUpperCase("en") === t)) return c.code;
  }
  return undefined;
}
