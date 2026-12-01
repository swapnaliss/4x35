// North America templates (M2-24): US CA. Written from the chromium-i18n `fmt` lines and `lists/`
// only; no parser code was read (see templates/index.ts).
import { PO_BOX, STREETS } from "../lists/streets.js";
import {
  buildingNumber,
  type CountryTemplate,
  type Draft,
  type Elements,
  geoPick,
  join,
  lines,
  pc,
  poBoxNumber,
  poLine,
} from "./index.js";

function northAmerica(country: "US" | "CA"): CountryTemplate {
  const streets = STREETS[country];
  if (!streets) throw new Error(`no street list for ${country}`);
  return {
    country,
    scripts: [],
    abbrevs: streets.abbrevs,
    draw({ rng, poBox }) {
      const g = geoPick(country, rng);
      const elements: Elements = {};
      const d: Draft = { elements, sources: { PstCd: g.postcodeSource, TwnNm: "geonames" } };
      if (poBox) {
        elements.PstBx = poBoxNumber(rng);
        d.poLabel = rng.pick(PO_BOX[country] ?? ["PO Box"]);
      } else {
        elements.BldgNb = buildingNumber(rng, 9800, 0);
        elements.StrtNm = rng.pick(streets.names);
        if (rng.chance(0.2)) elements.Room = String(rng.range(100, 950));
      }
      // The state or province is the GeoNames admin1 code (NY, ON, ...).
      Object.assign(elements, { PstCd: g.postcode, TwnNm: g.place, CtrySubDvsn: g.admin1Code });
      return d;
    },
    layout(el, d, sameLine) {
      const suite = el.Room === undefined ? undefined : `Suite ${el.Room}`;
      const townState = join(", ", el.TwnNm, el.CtrySubDvsn);
      return lines(
        poLine(el, d) ?? join(" ", el.BldgNb, el.StrtNm),
        suite,
        ...(sameLine ? [join(" ", townState, pc(el, d))] : [townState, pc(el, d)]),
      );
    },
  };
}

export const NORTH_AMERICA: readonly CountryTemplate[] = [northAmerica("US"), northAmerica("CA")];
