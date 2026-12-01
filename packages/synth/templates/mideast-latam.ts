// Middle East and Latin America templates (M2-24): AE BR MX. Written from the chromium-i18n `fmt`
// lines and `lists/` only; no parser code was read (see templates/index.ts).
import { AE_EMIRATES, BUILDINGS_EN, PO_BOX, STREETS, STREETS_AR } from "../lists/streets.js";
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

const streetsOf = (cc: string) => {
  const s = STREETS[cc];
  if (!s) throw new Error(`no street list for ${cc}`);
  return s;
};

const AE: CountryTemplate = {
  country: "AE",
  scripts: ["ar"],
  abbrevs: streetsOf("AE").abbrevs,
  draw({ rng, poBox, script }) {
    // GeoNames AE postcodes are placeholders (BL-01 7130373522) and chromium has no AE postcode:
    // the row has no PstCd. The community name is the town.
    const g = geoPick("AE", rng);
    const elements: Elements = {};
    const d: Draft = { elements, sources: { TwnNm: "geonames" } };
    if (script === "ar") d.script = "ar";
    if (poBox) {
      elements.PstBx = poBoxNumber(rng);
      d.poLabel = rng.pick(PO_BOX.AE ?? ["PO Box"]);
    } else {
      if (rng.chance(0.5)) {
        elements.Room = String(rng.range(101, 2400));
        elements.BldgNm = rng.pick(BUILDINGS_EN);
      }
      elements.StrtNm = rng.pick(script === "ar" ? STREETS_AR : streetsOf("AE").names);
    }
    elements.TwnNm = g.place;
    const emirate = AE_EMIRATES[g.admin1Code];
    if (emirate) elements.CtrySubDvsn = emirate;
    return d;
  },
  layout(el, d) {
    const office = join(", ", el.Room === undefined ? undefined : `Office ${el.Room}`, el.BldgNm);
    return lines(office, poLine(el, d) ?? el.StrtNm, join(", ", el.TwnNm, el.CtrySubDvsn));
  },
};

const BR: CountryTemplate = {
  country: "BR",
  scripts: [],
  abbrevs: streetsOf("BR").abbrevs,
  draw({ rng, poBox }) {
    const g = geoPick("BR", rng);
    const elements: Elements = {};
    const d: Draft = { elements, sources: { PstCd: g.postcodeSource, TwnNm: "geonames" } };
    if (poBox) {
      elements.PstBx = poBoxNumber(rng);
      d.poLabel = "Caixa Postal";
    } else {
      elements.StrtNm = rng.pick(streetsOf("BR").names);
      elements.BldgNb = buildingNumber(rng, 2400, 0);
    }
    Object.assign(elements, { PstCd: g.postcode, TwnNm: g.place, CtrySubDvsn: g.admin1 });
    if (rng.chance(0.4)) d.pcPrefix = "CEP ";
    return d;
  },
  layout(el, d, sameLine) {
    const street = poLine(el, d) ?? join(", ", el.StrtNm, el.BldgNb);
    return sameLine
      ? lines(street, join(" ", pc(el, d), el.TwnNm), el.CtrySubDvsn)
      : lines(street, join(" - ", el.TwnNm, el.CtrySubDvsn), pc(el, d));
  },
};

const MX: CountryTemplate = {
  country: "MX",
  scripts: [],
  abbrevs: streetsOf("MX").abbrevs,
  draw({ rng, poBox }) {
    const g = geoPick("MX", rng);
    const elements: Elements = {};
    const d: Draft = { elements, sources: { PstCd: g.postcodeSource, TwnNm: "geonames" } };
    if (poBox) {
      elements.PstBx = poBoxNumber(rng);
      d.poLabel = "Apartado";
    } else {
      elements.StrtNm = rng.pick(streetsOf("MX").names);
      elements.BldgNb = buildingNumber(rng, 900, 0);
    }
    Object.assign(elements, { PstCd: g.postcode, TwnNm: g.place, CtrySubDvsn: g.admin1 });
    return d;
  },
  layout(el, d, sameLine) {
    const street = poLine(el, d) ?? join(" ", el.StrtNm, el.BldgNb);
    return sameLine
      ? lines(street, join(", ", join(" ", pc(el, d), el.TwnNm), el.CtrySubDvsn))
      : lines(street, join(", ", el.TwnNm, el.CtrySubDvsn), pc(el, d));
  },
};

export const MIDEAST_LATAM: readonly CountryTemplate[] = [AE, BR, MX];
