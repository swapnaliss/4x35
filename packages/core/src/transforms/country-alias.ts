/**
 * `country-alias@1` (ADR 0008): a country written as an ISO 3166-1 alpha-2 code (any case), an
 * alpha-3 code, its chromium-i18n `name`, or one of a closed, committed list of aliases -> the
 * alpha-2 code. Any other text maps to itself, so the Proposal constructor's replay never turns a
 * non-alias into a country.
 *
 * Matching ignores case and runs of whitespace (the key is the NFC text, upper-cased, with
 * whitespace collapsed and trimmed). The table is closed: it changes only with a new version of
 * this entry and of the transform table, and every alias has a unit test (AC 6).
 *
 * Sources: ISO 3166-1 (alpha-2 and alpha-3 codes, facts); chromium-i18n `name` (CC-BY 4.0, NOTICE),
 * except names the snapshot gives to two codes (FINLAND for AX and FI, CHANNEL ISLANDS for GG and
 * JE), which only an explicit alias below resolves; the aliases are ours.
 */
import { ISO_3166_ALPHA2 } from "../rules/country-codes.js";
import { chromiumRecord } from "../structuring/chromium.js";

/** ISO 3166-1 alpha-2 -> alpha-3, for the 249 officially assigned codes. */
const ALPHA3_BY_ALPHA2: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    (
      "AD AND AE ARE AF AFG AG ATG AI AIA AL ALB AM ARM AO AGO AQ ATA AR ARG AS ASM AT AUT AU AUS " +
      "AW ABW AX ALA AZ AZE BA BIH BB BRB BD BGD BE BEL BF BFA BG BGR BH BHR BI BDI BJ BEN BL BLM " +
      "BM BMU BN BRN BO BOL BQ BES BR BRA BS BHS BT BTN BV BVT BW BWA BY BLR BZ BLZ CA CAN CC CCK " +
      "CD COD CF CAF CG COG CH CHE CI CIV CK COK CL CHL CM CMR CN CHN CO COL CR CRI CU CUB CV CPV " +
      "CW CUW CX CXR CY CYP CZ CZE DE DEU DJ DJI DK DNK DM DMA DO DOM DZ DZA EC ECU EE EST EG EGY " +
      "EH ESH ER ERI ES ESP ET ETH FI FIN FJ FJI FK FLK FM FSM FO FRO FR FRA GA GAB GB GBR GD GRD " +
      "GE GEO GF GUF GG GGY GH GHA GI GIB GL GRL GM GMB GN GIN GP GLP GQ GNQ GR GRC GS SGS GT GTM " +
      "GU GUM GW GNB GY GUY HK HKG HM HMD HN HND HR HRV HT HTI HU HUN ID IDN IE IRL IL ISR IM IMN " +
      "IN IND IO IOT IQ IRQ IR IRN IS ISL IT ITA JE JEY JM JAM JO JOR JP JPN KE KEN KG KGZ KH KHM " +
      "KI KIR KM COM KN KNA KP PRK KR KOR KW KWT KY CYM KZ KAZ LA LAO LB LBN LC LCA LI LIE LK LKA " +
      "LR LBR LS LSO LT LTU LU LUX LV LVA LY LBY MA MAR MC MCO MD MDA ME MNE MF MAF MG MDG MH MHL " +
      "MK MKD ML MLI MM MMR MN MNG MO MAC MP MNP MQ MTQ MR MRT MS MSR MT MLT MU MUS MV MDV MW MWI " +
      "MX MEX MY MYS MZ MOZ NA NAM NC NCL NE NER NF NFK NG NGA NI NIC NL NLD NO NOR NP NPL NR NRU " +
      "NU NIU NZ NZL OM OMN PA PAN PE PER PF PYF PG PNG PH PHL PK PAK PL POL PM SPM PN PCN PR PRI " +
      "PS PSE PT PRT PW PLW PY PRY QA QAT RE REU RO ROU RS SRB RU RUS RW RWA SA SAU SB SLB SC SYC " +
      "SD SDN SE SWE SG SGP SH SHN SI SVN SJ SJM SK SVK SL SLE SM SMR SN SEN SO SOM SR SUR SS SSD " +
      "ST STP SV SLV SX SXM SY SYR SZ SWZ TC TCA TD TCD TF ATF TG TGO TH THA TJ TJK TK TKL TL TLS " +
      "TM TKM TN TUN TO TON TR TUR TT TTO TV TUV TW TWN TZ TZA UA UKR UG UGA UM UMI US USA UY URY " +
      "UZ UZB VA VAT VC VCT VE VEN VG VGB VI VIR VN VNM VU VUT WF WLF WS WSM YE YEM YT MYT ZA ZAF " +
      "ZM ZMB ZW ZWE"
    )
      .split(" ")
      .reduce<[string, string][]>((pairs, code, i, all) => {
        if (i % 2 === 0) pairs.push([code, all[i + 1] ?? ""]);
        return pairs;
      }, []),
  ),
);

/**
 * The closed alias list: spellings that are neither an ISO code nor the chromium-i18n name. Keys are
 * written as matched (upper case, single spaces). Version 1.
 */
export const COUNTRY_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  // English abbreviations and common forms
  UK: "GB",
  "U.K.": "GB",
  "GREAT BRITAIN": "GB",
  BRITAIN: "GB",
  ENGLAND: "GB",
  SCOTLAND: "GB",
  WALES: "GB",
  "NORTHERN IRELAND": "GB",
  "U.S.A.": "US",
  "U.S.": "US",
  "UNITED STATES OF AMERICA": "US",
  "P.R. CHINA": "CN",
  "PR CHINA": "CN",
  "P.R.C.": "CN",
  PRC: "CN",
  "PEOPLE'S REPUBLIC OF CHINA": "CN",
  HONGKONG: "HK",
  "HONG KONG SAR": "HK",
  "HONG KONG S.A.R.": "HK",
  UAE: "AE",
  "U.A.E.": "AE",
  SINGAPORE: "SG",
  "REPUBLIC OF SINGAPORE": "SG",
  "REPUBLIC OF KOREA": "KR",
  "KOREA, REPUBLIC OF": "KR",
  FINLAND: "FI",
  "THE NETHERLANDS": "NL",
  HOLLAND: "NL",
  "CZECH REPUBLIC": "CZ",
  CZECHIA: "CZ",
  BULGARIA: "BG",
  HUNGARY: "HU",
  MOLDOVA: "MD",
  "NORTH MACEDONIA": "MK",
  SERBIA: "RS",
  RUSSIA: "RU",
  "DOMINICAN REPUBLIC": "DO",
  PANAMA: "PA",
  GRENADA: "GD",
  VIETNAM: "VN",
  LAOS: "LA",
  TANZANIA: "TZ",
  "IVORY COAST": "CI",
  ESWATINI: "SZ",
  "CABO VERDE": "CV",
  BRUNEI: "BN",
  // Names in other languages and scripts
  DEUTSCHLAND: "DE",
  ALLEMAGNE: "DE",
  GERMANIA: "DE",
  ALEMANIA: "DE",
  FRANKREICH: "FR",
  FRANCIA: "FR",
  ESPAÑA: "ES",
  ESPANA: "ES",
  SPANIEN: "ES",
  ESPAGNE: "ES",
  ITALIA: "IT",
  ITALIEN: "IT",
  ITALIE: "IT",
  NEDERLAND: "NL",
  "PAYS-BAS": "NL",
  NIEDERLANDE: "NL",
  BELGIQUE: "BE",
  BELGIË: "BE",
  BELGIEN: "BE",
  SCHWEIZ: "CH",
  SUISSE: "CH",
  SVIZZERA: "CH",
  ÖSTERREICH: "AT",
  SVERIGE: "SE",
  NORGE: "NO",
  DANMARK: "DK",
  SUOMI: "FI",
  POLSKA: "PL",
  ÉIRE: "IE",
  BRASIL: "BR",
  MÉXICO: "MX",
  TÜRKIYE: "TR",
  NIPPON: "JP",
  日本: "JP",
  中国: "CN",
  中华人民共和国: "CN",
  香港: "HK",
  台灣: "TW",
  台湾: "TW",
  대한민국: "KR",
  भारत: "IN",
  РОССИЯ: "RU",
  УКРАЇНА: "UA",
  УКРАИНА: "UA",
  БЪЛГАРИЯ: "BG",
  СРБИЈА: "RS",
  ΕΛΛΆΔΑ: "GR",
  "الإمارات العربية المتحدة": "AE",
  مصر: "EG",
  "المملكة العربية السعودية": "SA",
});

/** The match key: NFC, upper case, whitespace collapsed and trimmed. */
export function aliasKey(text: string): string {
  return text.normalize("NFC").toUpperCase().replace(/\s+/gu, " ").trim();
}

export type AliasKind = "alpha2" | "alpha3" | "name" | "alias";

interface Resolved {
  readonly alpha2: string;
  readonly kind: AliasKind;
}

function build(): ReadonlyMap<string, Resolved> {
  const map = new Map<string, Resolved>();
  const nameCount = new Map<string, number>();
  for (const a2 of ISO_3166_ALPHA2) {
    const n = chromiumRecord(a2)?.name;
    if (n) nameCount.set(aliasKey(n), (nameCount.get(aliasKey(n)) ?? 0) + 1);
  }
  for (const a2 of [...ISO_3166_ALPHA2].sort()) {
    map.set(a2, { alpha2: a2, kind: "alpha2" });
    const a3 = ALPHA3_BY_ALPHA2[a2];
    if (a3) map.set(a3, { alpha2: a2, kind: "alpha3" });
  }
  for (const a2 of [...ISO_3166_ALPHA2].sort()) {
    const n = chromiumRecord(a2)?.name;
    if (!n) continue;
    const k = aliasKey(n);
    if (nameCount.get(k) === 1 && !map.has(k)) map.set(k, { alpha2: a2, kind: "name" });
  }
  for (const [alias, a2] of Object.entries(COUNTRY_ALIASES)) {
    const k = aliasKey(alias);
    if (!map.has(k)) map.set(k, { alpha2: a2, kind: "alias" });
  }
  return map;
}

const TABLE = build();

/** The alpha-3 code of an alpha-2 code, or undefined. */
export function alpha3Of(alpha2: string): string | undefined {
  return ALPHA3_BY_ALPHA2[alpha2];
}

/** What a written country resolves to, or undefined when it is not in the table. */
export function resolveCountry(text: string): Resolved | undefined {
  return TABLE.get(aliasKey(text));
}

/** The transform: the alpha-2 code for a known spelling; any other text unchanged. */
export function countryAlias(text: string): string {
  return resolveCountry(text)?.alpha2 ?? text;
}

/** Every key of the table with what it resolves to, in key order (for tests and docs). */
export function countryAliasTable(): ReadonlyArray<readonly [string, Resolved]> {
  return [...TABLE.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}
