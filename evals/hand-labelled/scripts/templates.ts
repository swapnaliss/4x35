/**
 * Candidate templates for the hand-labelled set (M3-06).
 *
 * Written in a separate author pass from the M2-24 synthetic generator and never derived from it
 * (ADR 0020: scoring on the parser's own templates is circular). AC 4's test asserts that no
 * `pattern` below appears in `packages/synth/templates/*.ts`.
 *
 * A pattern is the 4 × 35 input: lines separated by `|`, placeholders in braces. The drafting script
 * fills placeholders from a real place (`places.ts`) and fictional words and numbers
 * (`fictional-names.ts`), and drops any rendering with a line over 35 characters.
 *
 * Placeholders: `name` party name · `street` / `streetAbbr` / `STREET` fictional street · `no`, `no2`
 * numbers · `unit` (e.g. 4B) · `pobox` · `bldg` / `bldg2` / `BLDG` fictional building · `floor`
 * (number) · `ord` (ordinal floor, 3rd) · `pc` postcode · `town` / `TOWN` · `region` · `rc` region
 * code · `area` / `AREA` / `areaAbbr` locality · `district` / `DISTRICT` · `chome` (JP 1-2-3) ·
 * `lr` `lt` `ld` `la` local-script region, town, district, area.
 */

/** PMPG-style error types the candidates are modelled on (ticket M3-06 scope 2), plus a few common extras. */
export const ERROR_TYPES = [
  "town-in-street-line",
  "postcode-glued-to-town",
  "country-name-not-code",
  "missing-country",
  "district-vs-town",
  "building-name",
  "mixed-script",
  "abbreviation",
  "all-caps",
  "po-box",
  "single-line",
  "region-in-address",
  "postcode-prefix",
  "landmark",
] as const;
export type ErrorType = (typeof ERROR_TYPES)[number];

export interface Template {
  readonly id: string;
  readonly cc: string;
  readonly errors: readonly ErrorType[];
  readonly pattern: string;
}

const t = (id: string, errors: readonly ErrorType[], pattern: string): Template =>
  Object.freeze({ id, cc: id.slice(2, 4).toUpperCase(), errors: Object.freeze(errors), pattern });

export const TEMPLATES: readonly Template[] = Object.freeze([
  // Germany
  t("t-de-01", ["town-in-street-line", "missing-country"], "{street} {no} {town}|{pc}"),
  t(
    "t-de-02",
    ["postcode-glued-to-town", "country-name-not-code"],
    "{street} {no}|{pc}{town}|{cnl}",
  ),
  t("t-de-03", ["abbreviation", "postcode-prefix"], "{streetAbbr} {no}|D-{pc} {town}|DE"),
  t("t-de-04", ["all-caps", "country-name-not-code"], "{STREET} {no}|{pc} {TOWN}|{CN}"),
  t("t-de-05", ["building-name"], "{bldg}, {floor}. OG|{street} {no}|{pc} {town}|Germany"),
  t("t-de-06", ["po-box"], "Postfach {pobox}|{pc} {town}|DE"),
  t("t-de-07", ["region-in-address", "missing-country"], "{street} {no}|{pc} {town}|{region}"),
  t("t-de-08", ["single-line"], "{streetAbbr} {no}, {pc} {town}, DE"),
  // United Kingdom
  t("t-gb-01", ["country-name-not-code"], "{no} {street}|{town} {pc}|UK"),
  t(
    "t-gb-02",
    ["building-name", "abbreviation", "missing-country", "all-caps"],
    "Unit {unit}, {bldg}|{no} {streetAbbr}|{TOWN}|{pc}",
  ),
  t(
    "t-gb-03",
    ["town-in-street-line", "country-name-not-code"],
    "{no} {street}, {town}|{pc}|United Kingdom",
  ),
  t("t-gb-04", ["building-name"], "{bldg}|{no} {street}|{town}|{pc} GB"),
  t("t-gb-05", ["postcode-glued-to-town", "missing-country"], "{no} {street}|{TOWN}{pc}"),
  t("t-gb-06", ["po-box", "region-in-address"], "PO Box {pobox}|{town}|{pc}|{region}"),
  t("t-gb-07", ["single-line", "abbreviation"], "{no} {streetAbbr}, {town}, {pc}, UK"),
  // United States
  t("t-us-01", ["country-name-not-code"], "{no} {street}|{town}, {rc} {pc}|USA"),
  t(
    "t-us-02",
    ["abbreviation", "missing-country"],
    "{no} {streetAbbr} Ste {unit}|{town} {rc} {pc}",
  ),
  t(
    "t-us-03",
    ["town-in-street-line", "country-name-not-code"],
    "{no} {street} {town}|{rc} {pc}|United States",
  ),
  t("t-us-04", ["all-caps", "building-name"], "{BLDG}|{no} {STREET}|{TOWN}, {rc} {pc}|US"),
  t("t-us-05", ["po-box", "postcode-glued-to-town"], "PO Box {pobox}|{town}, {rc}{pc}|US"),
  t(
    "t-us-06",
    ["single-line", "missing-country", "abbreviation"],
    "{no} {streetAbbr}, {town} {rc} {pc}",
  ),
  t("t-us-07", ["region-in-address"], "{no} {street}|{town}|{region}|{pc} USA"),
  // France
  t("t-fr-01", ["all-caps"], "{no} {street}|{pc} {TOWN}|France"),
  t("t-fr-02", ["postcode-glued-to-town", "abbreviation"], "{no}, {streetAbbr}|{pc}{TOWN}|FR"),
  t("t-fr-03", ["town-in-street-line", "missing-country"], "{no} {street} {town}|{pc}"),
  t(
    "t-fr-04",
    ["building-name", "all-caps"],
    "{bldg}, {floor}e étage|{no} {street}|{pc} {town} CEDEX|FRANCE",
  ),
  t("t-fr-05", ["po-box", "country-name-not-code"], "BP {pobox}|{pc} {town}|FRA"),
  t("t-fr-06", ["country-name-not-code"], "{no} bis {street}|{town} {pc}|France"),
  t("t-fr-07", ["single-line"], "{no} {street}, {pc} {town}, FR"),
  // Netherlands
  t("t-nl-01", ["all-caps", "country-name-not-code"], "{street} {no}|{pc} {TOWN}|Nederland"),
  t("t-nl-02", ["postcode-glued-to-town"], "{street} {unit}|{pc}{town}|NL"),
  t("t-nl-03", ["town-in-street-line", "missing-country"], "{street} {no} {town}|{pc}"),
  t(
    "t-nl-04",
    ["abbreviation", "country-name-not-code"],
    "{streetAbbr} {no}-{no2}|{pc} {town}|The Netherlands",
  ),
  t("t-nl-05", ["po-box"], "Postbus {pobox}|{pc} {town}|NL"),
  t("t-nl-06", ["single-line"], "{street} {no}, {pc} {town}, NL"),
  t(
    "t-nl-07",
    ["building-name", "country-name-not-code"],
    "{bldg}|{street} {no}|{pc} {town}|Holland",
  ),
  // Spain
  t("t-es-01", ["country-name-not-code"], "{street}, {no}, {floor}º {letter}|{pc} {town}|España"),
  t("t-es-02", ["abbreviation", "postcode-glued-to-town"], "{streetAbbr} {no}|{pc}{TOWN}|ES"),
  t("t-es-03", ["town-in-street-line", "country-name-not-code"], "{street} {no} {town}|{pc}|Spain"),
  t("t-es-04", ["region-in-address", "missing-country"], "{street} {no}|{pc} {town} ({region})"),
  t("t-es-05", ["po-box", "country-name-not-code"], "Apartado {pobox}|{pc} {town}|ESP"),
  t("t-es-06", ["single-line", "abbreviation"], "{streetAbbr} {no}, {pc} {town}, ES"),
  t("t-es-07", ["building-name", "all-caps"], "{bldg}|{street} {no}|{pc} {town}|ESPAÑA"),
  // Italy
  t("t-it-01", ["country-name-not-code"], "{street} {no}|{pc} {town} ({rc})|Italia"),
  t("t-it-02", ["abbreviation", "postcode-glued-to-town"], "{streetAbbr} {no}|{pc}{TOWN} {rc}|IT"),
  t("t-it-03", ["town-in-street-line", "missing-country"], "{street} {no} {town}|{pc} {rc}"),
  t("t-it-04", ["country-name-not-code"], "{street}, {no}|{pc} {town}|Italy"),
  t("t-it-05", ["po-box"], "Casella Postale {pobox}|{pc} {town} {rc}|IT"),
  t(
    "t-it-06",
    ["single-line", "abbreviation", "missing-country"],
    "{streetAbbr} {no}, {pc} {town} {rc}",
  ),
  t(
    "t-it-07",
    ["building-name", "all-caps"],
    "{bldg}, {floor}° piano|{street} {no}|{pc} {town}|ITALIA",
  ),
  // Brazil
  t(
    "t-br-01",
    ["country-name-not-code", "region-in-address"],
    "{street}, {no}, sala {unit}|{town} - {rc}|{pc}|Brasil",
  ),
  t("t-br-02", ["abbreviation"], "{streetAbbr} {no}|{pc} {town}/{rc}|BR"),
  t("t-br-03", ["town-in-street-line", "missing-country"], "{street} {no} {town}|{rc} {pc}"),
  t("t-br-04", ["all-caps", "country-name-not-code"], "{street}, {no}|CEP {pc}|{TOWN} {rc}|BRAZIL"),
  t("t-br-05", ["po-box", "postcode-glued-to-town"], "Caixa Postal {pobox}|{pc}{town}-{rc}|Brasil"),
  t(
    "t-br-06",
    ["single-line", "missing-country", "abbreviation"],
    "{streetAbbr} {no}, {town} {pc}",
  ),
  t(
    "t-br-07",
    ["building-name", "country-name-not-code"],
    "{bldg}, {floor}º andar|{street}, {no}|{town} {rc} {pc}|BRA",
  ),
  // India
  t("t-in-01", ["building-name"], "{bldg}, {ord} Floor|{no}, {street}|{area}, {town} {pc}|India"),
  t(
    "t-in-02",
    ["building-name", "missing-country", "region-in-address"],
    "{unit}, {bldg}|{area}|{town}-{pc}|{region}",
  ),
  t("t-in-03", ["town-in-street-line"], "{no} {street} {area}|{town} {pc}|IN"),
  t("t-in-04", ["all-caps", "building-name"], "{BLDG}|{STREET}, {AREA}|{TOWN}|{pc} INDIA"),
  t(
    "t-in-05",
    ["postcode-glued-to-town", "abbreviation", "missing-country"],
    "{bldg} {ord} Flr|{streetAbbr}, {area}|{town}{pc}",
  ),
  t(
    "t-in-06",
    ["region-in-address", "country-name-not-code"],
    "Plot {no}, {area}|{town}, {region} {pc}|Bharat",
  ),
  t(
    "t-in-07",
    ["landmark", "building-name"],
    "{unit} {bldg}|Near {bldg2}, {area}|{town} - {pc}|India",
  ),
  // China
  t("t-cn-01", ["country-name-not-code"], "{no} {street}|{town}, {region}|{pc}|China"),
  t("t-cn-02", ["mixed-script", "missing-country"], "{lr} {town}|{street} {no}号|{pc}"),
  t(
    "t-cn-03",
    ["building-name", "abbreviation", "country-name-not-code"],
    "Room {unit}, {bldg}|{no} {streetAbbr}|{TOWN} {pc}|PRC",
  ),
  t("t-cn-04", ["town-in-street-line"], "{no} {street} {town}|{region} {pc}|CN"),
  t(
    "t-cn-05",
    ["mixed-script", "building-name"],
    "{ord} Floor, {bldg}|{no} {street}|{town} {region}|{pc} 中国",
  ),
  t(
    "t-cn-06",
    ["single-line", "country-name-not-code", "abbreviation"],
    "{no} {streetAbbr}, {town} {pc} CHN",
  ),
  t(
    "t-cn-07",
    ["postcode-glued-to-town", "country-name-not-code"],
    "{bldg} {unit}|{street} {no}|{town}{pc}|People's Rep. of China",
  ),
  // Singapore (the street is a real Singapore street from GeoNames; the number is fictional)
  t(
    "t-sg-01",
    ["building-name", "missing-country"],
    "{no} {area}|#{floor2}-{unit2} {bldg}|Singapore {pc}",
  ),
  t(
    "t-sg-02",
    ["abbreviation", "postcode-prefix", "missing-country"],
    "Blk {no} {areaAbbr}|#{floor2}-{unit2}|S{pc}",
  ),
  t("t-sg-03", ["town-in-street-line", "building-name"], "{bldg}|{no} {area} Singapore|{pc}"),
  t("t-sg-04", ["all-caps"], "{no} {AREA} #{floor2}-{unit2}|SINGAPORE {pc}|SG"),
  t(
    "t-sg-05",
    ["postcode-glued-to-town", "country-name-not-code"],
    "{no} {area}|Singapore{pc}|Republic of Singapore",
  ),
  t("t-sg-06", ["single-line", "missing-country"], "{no} {area}, Singapore {pc}"),
  t("t-sg-07", ["building-name"], "{bldg}, {no} {area}|SG {pc}"),
  // Hong Kong (no postcodes; the town is a District Council district)
  t(
    "t-hk-01",
    ["building-name", "missing-country", "region-in-address"],
    "Flat {unit}, {floor}/F|{bldg}|{no} {street}|{town}, {region}",
  ),
  t("t-hk-02", ["abbreviation", "all-caps"], "{floor}/F {bldg}|{no} {streetAbbr}|{TOWN}|Hong Kong"),
  t(
    "t-hk-03",
    ["mixed-script", "town-in-street-line"],
    "Rm {unit} {bldg}|{no} {street} {town}|{lr}",
  ),
  t("t-hk-04", ["building-name", "region-in-address"], "{bldg}, {no} {street}|{town}|{region} HK"),
  t(
    "t-hk-05",
    ["building-name", "country-name-not-code"],
    "Unit {unit}, {floor}F, {bldg}|{no} {street}|{town}|HONG KONG SAR",
  ),
  t("t-hk-06", ["single-line"], "{no} {street}, {town}, HK"),
  t("t-hk-07", ["building-name"], "{bldg} {floor}/F|{street} {no}|{town} 999077|Hong Kong"),
  // United Arab Emirates (no postcodes)
  t(
    "t-ae-01",
    ["building-name", "country-name-not-code"],
    "Office {unit2}, {bldg}|{street}, {area}|{town}|UAE",
  ),
  t(
    "t-ae-02",
    ["po-box", "all-caps", "country-name-not-code"],
    "PO Box {pobox}|{area}|{TOWN}|United Arab Emirates",
  ),
  t("t-ae-03", ["mixed-script", "missing-country", "building-name"], "{bldg}, {area}|{town} {lr}"),
  t("t-ae-04", ["town-in-street-line"], "Unit {unit}, {street}|{area} {town}|AE"),
  t(
    "t-ae-05",
    ["po-box", "abbreviation", "country-name-not-code"],
    "{ord} Floor, {bldg}|{streetAbbr}, {area}|P.O.Box {pobox} {town}|U.A.E.",
  ),
  t("t-ae-06", ["single-line"], "Shop {no}, {area}, {town}, UAE"),
  t("t-ae-07", ["country-name-not-code"], "Villa {no}, {street}|{area}|{town} - UAE"),
  // Japan (chome-ban-go; district = ward, town = city or Tokyo)
  t(
    "t-jp-01",
    ["district-vs-town", "country-name-not-code"],
    "{chome} {area}|{district}, {town}|{pc}|Japan",
  ),
  t(
    "t-jp-02",
    ["mixed-script", "missing-country", "building-name"],
    "{lr}{lt}{ld}{la}{chome}|{bldg} {floor}F|〒{pc}",
  ),
  t(
    "t-jp-03",
    ["building-name", "all-caps", "town-in-street-line"],
    "{bldg} {floor}F|{chome} {area} {district}|{TOWN} {pc}|JAPAN",
  ),
  t("t-jp-04", ["all-caps", "district-vs-town"], "{AREA} {chome}|{DISTRICT}|{TOWN} {pc}|JP"),
  t(
    "t-jp-05",
    ["district-vs-town", "region-in-address", "missing-country"],
    "{chome}, {area}, {district}|{town}, {region} {pc}",
  ),
  t("t-jp-06", ["mixed-script", "postcode-prefix"], "〒{pc}|{lr}{lt}{ld}|{la}{chome}|Japan"),
  t(
    "t-jp-07",
    ["building-name", "country-name-not-code"],
    "{bldg} {unit}|{chome} {area}|{district} {town} {pc}|Nippon",
  ),
  // Australia
  t("t-au-01", ["country-name-not-code"], "{unit}/{no} {street}|{town} {rc} {pc}|Australia"),
  t(
    "t-au-02",
    ["abbreviation", "all-caps", "missing-country"],
    "{no} {streetAbbr}|{TOWN} {rc} {pc}",
  ),
  t("t-au-03", ["po-box", "postcode-glued-to-town"], "PO Box {pobox}|{town} {rc}{pc}|AU"),
  // Canada
  t("t-ca-01", ["country-name-not-code"], "{no} {street} Suite {no2}|{town}, {rc} {pc}|Canada"),
  t("t-ca-02", ["abbreviation", "missing-country"], "{no} {streetAbbr}|{town} {rc}|{pc}"),
  t("t-ca-03", ["town-in-street-line"], "{no} {street} {town}|{rc} {pc}|CA"),
  // Switzerland
  t(
    "t-ch-01",
    ["postcode-prefix", "country-name-not-code"],
    "{street} {no}|CH-{pc} {town}|Switzerland",
  ),
  t(
    "t-ch-02",
    ["abbreviation", "postcode-glued-to-town", "missing-country"],
    "{streetAbbr} {no}|{pc}{town} {rc}",
  ),
  t("t-ch-03", ["po-box", "country-name-not-code"], "Postfach {pobox}|{pc} {town}|Schweiz"),
  // Austria
  t(
    "t-at-01",
    ["postcode-prefix", "country-name-not-code"],
    "{street} {no}/{no2}|A-{pc} {town}|Österreich",
  ),
  t("t-at-02", ["abbreviation", "postcode-glued-to-town"], "{streetAbbr} {no}|{pc}{town}|AT"),
  t("t-at-03", ["town-in-street-line", "missing-country"], "{street} {no} {town}|{pc}"),
  // Belgium
  t(
    "t-be-01",
    ["postcode-prefix", "country-name-not-code"],
    "{street} {no}|B-{pc} {town}|Belgique",
  ),
  t(
    "t-be-02",
    ["abbreviation", "postcode-glued-to-town", "all-caps"],
    "{streetAbbr} {no} bte {no2}|{pc}{TOWN}|BE",
  ),
  t("t-be-03", ["town-in-street-line", "missing-country"], "{street} {no} {town}|{pc}"),
  // Poland
  t(
    "t-pl-01",
    ["abbreviation", "country-name-not-code"],
    "{streetAbbr} {no}/{no2}|{pc} {town}|Polska",
  ),
  t("t-pl-02", ["postcode-glued-to-town"], "{street} {no}|{pc}{town}|PL"),
  t(
    "t-pl-03",
    ["town-in-street-line", "missing-country", "abbreviation"],
    "{streetAbbr} {no} {town}|{pc}",
  ),
]);

/** Street name forms per country: `[full, abbreviated]`, `R` is the fictional root word. */
export const STREET_FORMS: Readonly<Record<string, readonly (readonly [string, string])[]>> =
  Object.freeze({
    DE: [
      ["{R}straße", "{R}str."],
      ["{R}weg", "{R}weg"],
    ],
    AT: [["{R}gasse", "{R}g."]],
    CH: [["{R}strasse", "{R}str."]],
    GB: [
      ["{R} Road", "{R} Rd"],
      ["{R} Lane", "{R} Ln"],
    ],
    US: [
      ["{R} Avenue", "{R} Ave"],
      ["{R} Street", "{R} St"],
    ],
    CA: [["{R} Street", "{R} St"]],
    AU: [["{R} Street", "{R} St"]],
    FR: [
      ["rue {R}", "r. {R}"],
      ["avenue {R}", "av. {R}"],
    ],
    BE: [["rue {R}", "r. {R}"]],
    NL: [
      ["{R}straat", "{R}str."],
      ["{R}laan", "{R}ln."],
    ],
    ES: [["Calle {R}", "C/ {R}"]],
    IT: [["Via {R}", "V. {R}"]],
    BR: [["Rua {R}", "R. {R}"]],
    PL: [["ulica {R}", "ul. {R}"]],
    IN: [
      ["{R} Road", "{R} Rd"],
      ["{R} Marg", "{R} Mg"],
    ],
    CN: [["{R} Road", "{R} Rd"]],
    HK: [["{R} Road", "{R} Rd"]],
    AE: [["{R} Street", "{R} St"]],
    SG: [["{R} Road", "{R} Rd"]],
    JP: [["{R} Dori", "{R} Dori"]],
  });

/** Building-name forms (fictional root). */
export const BUILDING_FORMS: readonly string[] = Object.freeze([
  "{R} House",
  "{R} Tower",
  "{R} Plaza",
  "{R} Centre",
  "{R} Court",
]);

/** Country names a sender writes instead of the code: `[English, local]`. */
export const COUNTRY_WORDS: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
  DE: ["Germany", "Deutschland"],
  GB: ["United Kingdom", "UK"],
  US: ["United States", "USA"],
  FR: ["France", "France"],
  NL: ["Netherlands", "Nederland"],
  ES: ["Spain", "España"],
  IT: ["Italy", "Italia"],
  BR: ["Brazil", "Brasil"],
  IN: ["India", "Bharat"],
  CN: ["China", "中国"],
  SG: ["Singapore", "Singapore"],
  HK: ["Hong Kong", "香港"],
  AE: ["United Arab Emirates", "UAE"],
  JP: ["Japan", "日本"],
  AU: ["Australia", "Australia"],
  CA: ["Canada", "Canada"],
  CH: ["Switzerland", "Schweiz"],
  AT: ["Austria", "Österreich"],
  BE: ["Belgium", "Belgique"],
  PL: ["Poland", "Polska"],
});
