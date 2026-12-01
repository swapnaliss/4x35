// Europe templates (M2-24): DE FR NL ES IT SE DK NO FI CH BE AT PL IE GB. Written from the
// chromium-i18n `fmt` lines and `lists/` only; no parser code was read (see templates/index.ts).
import { PO_BOX, STREETS } from "../lists/streets.js";
import {
  buildingNumber,
  type CountryTemplate,
  type Draft,
  type DrawContext,
  type Elements,
  geoPick,
  join,
  lines,
  poBoxNumber,
  poLine,
  type Script,
  townLines,
} from "./index.js";

interface EuropeStyle {
  readonly country: string;
  /** Number before the street (GB, IE, FR) or after it (most of Europe). */
  readonly numberFirst: boolean;
  /** Literal prefixes some rows put before the postcode ("D-", "SE-"); empty = never. */
  readonly pcPrefixes?: readonly string[];
  /** Separator between street and number ("Calle del Olmo, 12"). */
  readonly numberSep?: string;
  /** A literal written before the street name ("ul." in PL). */
  readonly streetLabel?: string;
  /** Postcode line after the town line (GB, IE) instead of "postcode town". */
  readonly townThenPostcode?: boolean;
  /** Chance of a building-name line (GB, IE). */
  readonly buildingName?: number;
  readonly scripts?: readonly Script[];
}

const BUILDING_NAMES = ["Kestrel House", "Larkspur Court", "Heron Point", "Willow Lodge"];

function europe(style: EuropeStyle): CountryTemplate {
  const streets = STREETS[style.country];
  if (!streets) throw new Error(`no street list for ${style.country}`);
  return {
    country: style.country,
    scripts: style.scripts ?? [],
    abbrevs: streets.abbrevs,
    draw({ rng, poBox }: DrawContext): Draft {
      const g = geoPick(style.country, rng);
      const elements: Elements = {};
      const d: Draft = {
        elements,
        sources: { PstCd: g.postcodeSource, TwnNm: "geonames" },
      };
      const labels = PO_BOX[style.country];
      if (poBox && labels) {
        elements.PstBx = poBoxNumber(rng);
        d.poLabel = rng.pick(labels);
      } else {
        if (style.buildingName && rng.chance(style.buildingName)) {
          elements.BldgNm = rng.pick(BUILDING_NAMES);
        }
        elements.StrtNm = rng.pick(streets.names);
        elements.BldgNb = buildingNumber(rng);
      }
      elements.PstCd = g.postcode;
      elements.TwnNm = g.place;
      if (style.pcPrefixes && rng.chance(0.3)) d.pcPrefix = rng.pick(style.pcPrefixes);
      return d;
    },
    layout(el: Elements, d: Draft, sameLine: boolean): string[] {
      const street = join(
        " ",
        style.streetLabel && el.StrtNm ? style.streetLabel : undefined,
        el.StrtNm,
      );
      const streetLine =
        poLine(el, d) ??
        (style.numberFirst
          ? join(" ", el.BldgNb, street)
          : join(style.numberSep ?? " ", street, el.BldgNb));
      const town = style.townThenPostcode
        ? townLines(el, d, sameLine, false)
        : townLines(el, d, sameLine, true);
      return lines(el.BldgNm, streetLine, ...town);
    },
  };
}

export const EUROPE: readonly CountryTemplate[] = [
  europe({ country: "DE", numberFirst: false, pcPrefixes: ["D-"], scripts: ["ru"] }),
  europe({ country: "FR", numberFirst: true }),
  europe({ country: "NL", numberFirst: false }),
  europe({ country: "ES", numberFirst: false, numberSep: ", " }),
  europe({ country: "IT", numberFirst: false, numberSep: ", " }),
  europe({ country: "SE", numberFirst: false, pcPrefixes: ["SE-"] }),
  europe({ country: "DK", numberFirst: false, pcPrefixes: ["DK-"] }),
  europe({ country: "NO", numberFirst: false, pcPrefixes: ["N-"] }),
  europe({ country: "FI", numberFirst: false, pcPrefixes: ["FI-"], scripts: ["ru"] }),
  europe({ country: "CH", numberFirst: false, pcPrefixes: ["CH-"] }),
  europe({ country: "BE", numberFirst: false, pcPrefixes: ["B-"] }),
  europe({ country: "AT", numberFirst: false, pcPrefixes: ["A-"], scripts: ["ru"] }),
  europe({ country: "PL", numberFirst: false, streetLabel: "ul.", scripts: ["ru"] }),
  europe({ country: "IE", numberFirst: true, townThenPostcode: true, buildingName: 0.2 }),
  europe({ country: "GB", numberFirst: true, townThenPostcode: true, buildingName: 0.25 }),
];
