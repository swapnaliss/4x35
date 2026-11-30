/**
 * The committed chromium-i18n snapshot (`packages/core/data/chromium-i18n/countries.json`, written by
 * `scripts/fetch-chromium-i18n.ts`): Google libaddressinput Address Data Service, CC-BY 4.0 (NOTICE).
 * Pure data; the JSON is part of the build, so core does no I/O.
 *
 * `ZZ` is the defaults record: libaddressinput fills a field a country omits (`fmt`, `require`,
 * `upper`) from it, and so does `countryFormat`.
 */
import snapshot from "../../data/chromium-i18n/countries.json" with { type: "json" };

export interface ChromiumCountry {
  readonly key?: string;
  readonly name?: string;
  readonly fmt?: string;
  readonly lfmt?: string;
  readonly require?: string;
  readonly upper?: string;
  readonly zip?: string;
  readonly zipex?: string;
  readonly sub_keys?: string;
  readonly sub_names?: string;
  readonly sub_lnames?: string;
  readonly sub_isoids?: string;
}

interface Snapshot {
  readonly source: string;
  readonly licence: string;
  readonly retrieved: string;
  readonly countries: Readonly<Record<string, ChromiumCountry>>;
}

const SNAP = snapshot as unknown as Snapshot;

/** `chromium-i18n@<retrieval date>`: the dataset reference a format or shape rule cites. */
export const CHROMIUM_I18N_ID = `chromium-i18n@${SNAP.retrieved}`;
export const CHROMIUM_I18N_RETRIEVED = SNAP.retrieved;

/** The raw record of a country (alpha-2, upper case), or undefined. `ZZ` is the defaults record. */
export function chromiumRecord(alpha2: string): ChromiumCountry | undefined {
  return Object.hasOwn(SNAP.countries, alpha2) ? SNAP.countries[alpha2] : undefined;
}

/** Every country key in the snapshot except `ZZ`, sorted. */
export const CHROMIUM_KEYS: readonly string[] = Object.freeze(
  Object.keys(SNAP.countries)
    .filter((k) => k !== "ZZ")
    .sort(),
);

const DEFAULTS: ChromiumCountry = SNAP.countries.ZZ ?? {};

/** A country's address format with the ZZ defaults applied (libaddressinput's fallback). */
export interface CountryFormat {
  readonly country: string;
  readonly fmt: string;
  readonly require: string;
  readonly upper: string;
  readonly zip: RegExp | null;
  readonly subKeys: readonly string[];
  readonly subNames: readonly string[];
  /** Where each value came from: the country's own record or the ZZ defaults. */
  readonly from: { readonly fmt: string; readonly require: string; readonly upper: string };
}

const split = (s: string | undefined): string[] => (s ? s.split("~") : []);

const FORMATS = new Map<string, CountryFormat>();

/** The format of a country, or null when the snapshot has no record for it. */
export function countryFormat(alpha2: string): CountryFormat | null {
  const cached = FORMATS.get(alpha2);
  if (cached) return cached;
  const rec = alpha2 === "ZZ" ? undefined : chromiumRecord(alpha2);
  if (!rec) return null;
  const pickField = (f: "fmt" | "require" | "upper") =>
    rec[f] !== undefined
      ? { value: rec[f] as string, from: alpha2 }
      : { value: DEFAULTS[f] ?? "", from: "ZZ" };
  const fmt = pickField("fmt");
  const require = pickField("require");
  const upper = pickField("upper");
  const format: CountryFormat = Object.freeze({
    country: alpha2,
    fmt: fmt.value,
    require: require.value,
    upper: upper.value,
    zip: rec.zip ? new RegExp(`^(?:${rec.zip})$`, "i") : null,
    subKeys: Object.freeze(split(rec.sub_keys)),
    subNames: Object.freeze(split(rec.sub_names)),
    from: Object.freeze({ fmt: fmt.from, require: require.from, upper: upper.from }),
  });
  FORMATS.set(alpha2, format);
  return format;
}

/** The chromium `zip` pattern source of a country, or undefined. */
export function zipPattern(alpha2: string): string | undefined {
  return chromiumRecord(alpha2)?.zip;
}
