// country-alias@1 (M2-10 AC 6): versioned with the transform table, and every alias has a unit test.
import { describe, expect, it } from "vitest";
import { proposeField } from "../provenance.js";
import { ISO_3166_ALPHA2 } from "../rules/country-codes.js";
import {
  aliasKey,
  alpha3Of,
  COUNTRY_ALIASES,
  countryAlias,
  countryAliasTable,
  resolveCountry,
} from "./country-alias.js";
import { getTransform, TRANSFORM_TABLE_VERSION } from "./table.js";

/**
 * The expected target of every alias, written out independently of the table (the oracle). A
 * change to the alias list must change this list too.
 */
const EXPECTED: ReadonlyArray<readonly [string, string]> = [
  ["UK", "GB"],
  ["U.K.", "GB"],
  ["GREAT BRITAIN", "GB"],
  ["BRITAIN", "GB"],
  ["ENGLAND", "GB"],
  ["SCOTLAND", "GB"],
  ["WALES", "GB"],
  ["NORTHERN IRELAND", "GB"],
  ["U.S.A.", "US"],
  ["U.S.", "US"],
  ["UNITED STATES OF AMERICA", "US"],
  ["P.R. CHINA", "CN"],
  ["PR CHINA", "CN"],
  ["P.R.C.", "CN"],
  ["PRC", "CN"],
  ["PEOPLE'S REPUBLIC OF CHINA", "CN"],
  ["HONGKONG", "HK"],
  ["HONG KONG SAR", "HK"],
  ["HONG KONG S.A.R.", "HK"],
  ["UAE", "AE"],
  ["U.A.E.", "AE"],
  ["SINGAPORE", "SG"],
  ["REPUBLIC OF SINGAPORE", "SG"],
  ["REPUBLIC OF KOREA", "KR"],
  ["KOREA, REPUBLIC OF", "KR"],
  ["FINLAND", "FI"],
  ["THE NETHERLANDS", "NL"],
  ["HOLLAND", "NL"],
  ["CZECH REPUBLIC", "CZ"],
  ["CZECHIA", "CZ"],
  ["BULGARIA", "BG"],
  ["HUNGARY", "HU"],
  ["MOLDOVA", "MD"],
  ["NORTH MACEDONIA", "MK"],
  ["SERBIA", "RS"],
  ["RUSSIA", "RU"],
  ["DOMINICAN REPUBLIC", "DO"],
  ["PANAMA", "PA"],
  ["GRENADA", "GD"],
  ["VIETNAM", "VN"],
  ["LAOS", "LA"],
  ["TANZANIA", "TZ"],
  ["IVORY COAST", "CI"],
  ["ESWATINI", "SZ"],
  ["CABO VERDE", "CV"],
  ["BRUNEI", "BN"],
  ["DEUTSCHLAND", "DE"],
  ["ALLEMAGNE", "DE"],
  ["GERMANIA", "DE"],
  ["ALEMANIA", "DE"],
  ["FRANKREICH", "FR"],
  ["FRANCIA", "FR"],
  ["ESPAÑA", "ES"],
  ["ESPANA", "ES"],
  ["SPANIEN", "ES"],
  ["ESPAGNE", "ES"],
  ["ITALIA", "IT"],
  ["ITALIEN", "IT"],
  ["ITALIE", "IT"],
  ["NEDERLAND", "NL"],
  ["PAYS-BAS", "NL"],
  ["NIEDERLANDE", "NL"],
  ["BELGIQUE", "BE"],
  ["BELGIË", "BE"],
  ["BELGIEN", "BE"],
  ["SCHWEIZ", "CH"],
  ["SUISSE", "CH"],
  ["SVIZZERA", "CH"],
  ["ÖSTERREICH", "AT"],
  ["SVERIGE", "SE"],
  ["NORGE", "NO"],
  ["DANMARK", "DK"],
  ["SUOMI", "FI"],
  ["POLSKA", "PL"],
  ["ÉIRE", "IE"],
  ["BRASIL", "BR"],
  ["MÉXICO", "MX"],
  ["TÜRKIYE", "TR"],
  ["NIPPON", "JP"],
  ["日本", "JP"],
  ["中国", "CN"],
  ["中华人民共和国", "CN"],
  ["香港", "HK"],
  ["台灣", "TW"],
  ["台湾", "TW"],
  ["대한민국", "KR"],
  ["भारत", "IN"],
  ["РОССИЯ", "RU"],
  ["УКРАЇНА", "UA"],
  ["УКРАИНА", "UA"],
  ["БЪЛГАРИЯ", "BG"],
  ["СРБИЈА", "RS"],
  ["ΕΛΛΆΔΑ", "GR"],
  ["الإمارات العربية المتحدة", "AE"],
  ["مصر", "EG"],
  ["المملكة العربية السعودية", "SA"],
];

/** A mixed-case, extra-whitespace spelling of an alias (what a payment file might hold). */
function messy(alias: string): string {
  const lower = alias.toLowerCase();
  const mixed = [...lower].map((c, i) => (i === 0 ? c.toUpperCase() : c)).join("");
  return `  ${mixed.replace(/ /g, "   ")}\t`;
}

describe("country-alias@1 is part of transform-table@2", () => {
  it("is registered at version 1 under the table version", () => {
    expect(TRANSFORM_TABLE_VERSION).toBe("transform-table@2");
    expect(getTransform("country-alias", 1)?.apply("P.R. CHINA")).toBe("CN");
    expect(getTransform("country-alias", 2)).toBeUndefined();
  });

  it("the alias list is exactly the expected list (closed)", () => {
    expect(Object.entries(COUNTRY_ALIASES)).toEqual(EXPECTED.map(([a, c]) => [a, c]));
  });
});

describe("every alias (AC 6)", () => {
  it.each(EXPECTED)("%s -> %s", (alias, code) => {
    expect(countryAlias(alias)).toBe(code);
    expect(countryAlias(messy(alias))).toBe(code);
    // The table resolves it as written, as an alias or as an equal chromium-i18n name.
    expect(resolveCountry(alias)?.alpha2).toBe(code);
    // The Proposal constructor accepts the code with country-alias provenance over the alias span.
    const input = `Example Road 1\n${alias}`;
    const r = proposeField(input, "Ctry", code, {
      kind: "transform",
      transform: { id: "country-alias", version: 1 },
      source: { start: 15, end: input.length },
    });
    expect(r.ok).toBe(true);
  });
});

describe("codes and names", () => {
  it("alpha-3 codes cover every officially assigned alpha-2 code, one to one", () => {
    const a3 = [...ISO_3166_ALPHA2].map((c) => alpha3Of(c));
    expect(a3.every((c) => c !== undefined && /^[A-Z]{3}$/.test(c))).toBe(true);
    expect(new Set(a3).size).toBe(ISO_3166_ALPHA2.size);
    expect(ISO_3166_ALPHA2.size).toBe(249);
  });
  it.each([
    ["DEU", "DE"],
    ["deu", "DE"],
    ["PRT", "PT"],
    ["GBR", "GB"],
    ["USA", "US"],
    ["CHN", "CN"],
    ["ARE", "AE"],
    ["HKG", "HK"],
    ["KOR", "KR"],
    ["ZAF", "ZA"],
  ])("alpha-3 %s -> %s", (a3, code) => {
    expect(countryAlias(a3)).toBe(code);
  });
  it.each([
    ["de", "DE"],
    ["PT", "PT"],
    ["germany", "DE"],
    ["REP. OF SINGAPORE", "SG"],
    ["Russian Federation", "RU"],
    ["South Korea", "KR"],
  ])("code or chromium-i18n name %s -> %s", (written, code) => {
    expect(countryAlias(written)).toBe(code);
  });
  it("names the snapshot gives to two codes resolve only through an explicit alias", () => {
    expect(countryAlias("CHANNEL ISLANDS")).toBe("CHANNEL ISLANDS");
    expect(countryAlias("Finland")).toBe("FI");
  });
  it("any other text maps to itself, so the replay never invents a country", () => {
    for (const t of ["Berlin", "KOREA", "CONGO", "", "  ", "XK", "ZZ", "AC"]) {
      expect(countryAlias(t)).toBe(t);
    }
  });
  it("every key maps to one ISO code; the key form is stable", () => {
    for (const [key, r] of countryAliasTable()) {
      expect(ISO_3166_ALPHA2.has(r.alpha2)).toBe(true);
      expect(aliasKey(key)).toBe(key);
    }
  });
});
