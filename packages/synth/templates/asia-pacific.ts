// Asia-Pacific templates (M2-24): JP IN CN SG HK KR PH TW MY AU. Written from the chromium-i18n
// `fmt` lines and `lists/` only; no parser code was read (see templates/index.ts).
import { JAPAN_POST } from "../lists/japan-post.js";
import {
  BUILDINGS_EN,
  HK_PLACES,
  PO_BOX,
  STREETS,
  STREETS_HI,
  STREETS_KO,
  TW_CITIES,
} from "../lists/streets.js";
import type { Rng } from "../src/rng.js";
import {
  buildingNumber,
  type CountryTemplate,
  type Draft,
  type DrawContext,
  type Elements,
  geoPick,
  join,
  lines,
  pc,
  poBoxNumber,
  poLine,
  townLines,
} from "./index.js";

const streetsOf = (cc: string) => {
  const s = STREETS[cc];
  if (!s) throw new Error(`no street list for ${cc}`);
  return s;
};

/** PO box or street + number, shared by the English-style templates. */
function streetOrBox(
  cc: string,
  rng: Rng,
  poBox: boolean,
  d: Draft,
  names?: readonly string[],
): void {
  const labels = PO_BOX[cc];
  if (poBox && labels) {
    d.elements.PstBx = poBoxNumber(rng);
    d.poLabel = rng.pick(labels);
    return;
  }
  d.elements.StrtNm = rng.pick(names ?? streetsOf(cc).names);
  d.elements.BldgNb = buildingNumber(rng);
}

const JP: CountryTemplate = {
  country: "JP",
  scripts: ["ja"],
  abbrevs: [],
  draw({ rng, script }: DrawContext): Draft {
    const [code, pref, city, town, prefR, cityR, townR] = rng.pick(JAPAN_POST);
    const elements: Elements = {
      PstCd: `${code.slice(0, 3)}-${code.slice(3)}`,
      BldgNb: `${rng.range(1, 9)}-${rng.range(1, 30)}-${rng.range(1, 20)}`,
    };
    if (script === "ja") {
      Object.assign(elements, { CtrySubDvsn: pref, TwnNm: city, TwnLctnNm: town });
    } else {
      Object.assign(elements, { CtrySubDvsn: prefR, TwnNm: cityR, TwnLctnNm: townR });
    }
    const d: Draft = { elements, sources: { PstCd: "japan-post", TwnNm: "japan-post" } };
    if (script === "ja") d.script = "ja";
    return d;
  },
  layout(el: Elements, d: Draft, sameLine: boolean): string[] {
    if (d.script === "ja") {
      const p = el.PstCd === undefined ? undefined : `〒${el.PstCd}`;
      const addr = join("", el.CtrySubDvsn, el.TwnNm, el.TwnLctnNm, el.BldgNb);
      return sameLine ? lines(join(" ", p, addr)) : lines(p, addr);
    }
    const area = join(", ", el.TwnNm, el.CtrySubDvsn);
    return lines(
      join(" ", el.BldgNb, el.TwnLctnNm),
      ...(sameLine ? [join(" ", area, el.PstCd)] : [area, el.PstCd]),
    );
  },
};

const IN: CountryTemplate = {
  country: "IN",
  scripts: ["hi"],
  abbrevs: streetsOf("IN").abbrevs,
  draw({ rng, poBox, script }: DrawContext): Draft {
    const g = geoPick("IN", rng);
    const d: Draft = { elements: {}, sources: { PstCd: g.postcodeSource, TwnNm: "geonames" } };
    if (script === "hi") d.script = "hi";
    if (!poBox && rng.chance(0.25)) d.elements.BldgNm = rng.pick(BUILDINGS_EN);
    streetOrBox("IN", rng, poBox, d, script === "hi" ? STREETS_HI : undefined);
    Object.assign(d.elements, { PstCd: g.postcode, TwnNm: g.place });
    if (g.admin1 !== "" && rng.chance(0.6)) d.elements.CtrySubDvsn = g.admin1;
    return d;
  },
  layout(el, d, sameLine) {
    return lines(
      el.BldgNm,
      poLine(el, d) ?? join(", ", el.BldgNb, el.StrtNm),
      ...townLines(el, d, sameLine, false),
      el.CtrySubDvsn,
    );
  },
};

const CN: CountryTemplate = {
  country: "CN",
  scripts: [],
  abbrevs: streetsOf("CN").abbrevs,
  draw({ rng }) {
    const g = geoPick("CN", rng);
    const d: Draft = { elements: {}, sources: { PstCd: g.postcodeSource, TwnNm: "geonames" } };
    streetOrBox("CN", rng, false, d);
    Object.assign(d.elements, { PstCd: g.postcode, TwnNm: g.place, CtrySubDvsn: g.admin1 });
    return d;
  },
  layout(el, d, sameLine) {
    const area = join(", ", el.TwnNm, el.CtrySubDvsn);
    const no = el.BldgNb === undefined ? undefined : `No. ${el.BldgNb}`;
    return lines(
      join(" ", no, el.StrtNm),
      ...(sameLine ? [join(" ", area, pc(el, d))] : [area, pc(el, d)]),
    );
  },
};

const SG: CountryTemplate = {
  country: "SG",
  scripts: [],
  abbrevs: [],
  draw({ rng, poBox }) {
    // GeoNames SG lists streets, not towns: the street is the dataset value, the town is "Singapore".
    const g = geoPick("SG", rng);
    const elements: Elements = {};
    const d: Draft = { elements, sources: { PstCd: g.postcodeSource, TwnNm: "list" } };
    if (poBox) {
      elements.PstBx = poBoxNumber(rng);
      d.poLabel = "PO Box";
    } else {
      elements.BldgNb = buildingNumber(rng, 400, 0);
      elements.StrtNm = g.place;
      if (rng.chance(0.5)) {
        elements.Flr = String(rng.range(2, 30)).padStart(2, "0");
        elements.Room = String(rng.range(1, 120)).padStart(2, "0");
      }
    }
    elements.TwnNm = "Singapore";
    elements.PstCd = g.postcode;
    return d;
  },
  layout(el, d, sameLine) {
    const unit =
      el.Flr !== undefined && el.Room !== undefined
        ? `#${el.Flr}-${el.Room}`
        : el.Flr !== undefined
          ? `Level ${el.Flr}`
          : el.Room !== undefined
            ? `Unit ${el.Room}`
            : undefined;
    return lines(
      poLine(el, d) ?? join(" ", el.BldgNb, el.StrtNm),
      unit,
      ...townLines(el, d, sameLine, false),
    );
  },
};

const HK: CountryTemplate = {
  country: "HK",
  scripts: [],
  abbrevs: streetsOf("HK").abbrevs,
  draw({ rng, poBox }) {
    const [district, region] = rng.pick(HK_PLACES);
    const d: Draft = { elements: {}, sources: { TwnNm: "list" } };
    if (!poBox) {
      d.elements.Room = `${rng.range(1, 30)}${rng.pick(["A", "B", "C", "D"])}`;
      d.elements.Flr = String(rng.range(2, 40));
      d.elements.BldgNm = rng.pick(BUILDINGS_EN);
    }
    streetOrBox("HK", rng, poBox, d);
    Object.assign(d.elements, { TwnNm: district, CtrySubDvsn: region });
    return d;
  },
  layout(el, d, sameLine) {
    const flat = join(
      ", ",
      el.Room === undefined ? undefined : `Flat ${el.Room}`,
      el.Flr === undefined ? undefined : `${el.Flr}/F`,
      el.BldgNm,
    );
    const area = sameLine ? [join(", ", el.TwnNm, el.CtrySubDvsn)] : [el.TwnNm, el.CtrySubDvsn];
    return lines(flat, poLine(el, d) ?? join(" ", el.BldgNb, el.StrtNm), ...area);
  },
};

const KR: CountryTemplate = {
  country: "KR",
  // GeoNames KR place names are in Hangul, so every KR row is written in Hangul.
  scripts: ["ko"],
  abbrevs: [],
  draw({ rng }) {
    const g = geoPick("KR", rng);
    const d: Draft = {
      elements: {
        StrtNm: rng.pick(STREETS_KO),
        BldgNb: String(rng.range(1, 300)),
        PstCd: g.postcode,
        TwnNm: g.place,
        CtrySubDvsn: g.admin1,
      },
      sources: { PstCd: g.postcodeSource, TwnNm: "geonames" },
      script: "ko",
    };
    return d;
  },
  layout(el, d, sameLine) {
    const area = join(" ", el.CtrySubDvsn, el.TwnNm);
    const street = join(" ", el.StrtNm, el.BldgNb);
    return sameLine ? lines(join(" ", pc(el, d), area), street) : lines(area, street, pc(el, d));
  },
};

const PH: CountryTemplate = {
  country: "PH",
  scripts: [],
  abbrevs: streetsOf("PH").abbrevs,
  draw({ rng, poBox }) {
    const g = geoPick("PH", rng);
    const d: Draft = { elements: {}, sources: { PstCd: g.postcodeSource, TwnNm: "geonames" } };
    streetOrBox("PH", rng, poBox, d);
    Object.assign(d.elements, { PstCd: g.postcode, TwnNm: g.place });
    if (g.admin1 !== "") d.elements.CtrySubDvsn = g.admin1;
    return d;
  },
  layout(el, d, sameLine) {
    const tail = join(" ", pc(el, d), el.CtrySubDvsn);
    return lines(
      poLine(el, d) ?? join(" ", el.BldgNb, el.StrtNm),
      ...(sameLine ? [join(", ", el.TwnNm, tail)] : [el.TwnNm, tail]),
    );
  },
};

const TW: CountryTemplate = {
  country: "TW",
  scripts: [],
  abbrevs: streetsOf("TW").abbrevs,
  draw({ rng }) {
    // No GeoNames data for TW (BL-01 7130373522): the city is from a hand list and the postcode
    // is synthetic, drawn from the chromium pattern \d{3}.
    const d: Draft = {
      elements: {
        BldgNb: String(rng.range(1, 400)),
        StrtNm: rng.pick(streetsOf("TW").names),
        TwnNm: rng.pick(TW_CITIES),
        PstCd: String(rng.range(100, 983)),
      },
      sources: { PstCd: "synthetic", TwnNm: "list" },
    };
    return d;
  },
  layout(el, d, sameLine) {
    const no = el.BldgNb === undefined ? undefined : `No. ${el.BldgNb}`;
    return lines(join(", ", no, el.StrtNm), ...townLines(el, d, sameLine, false));
  },
};

const MY: CountryTemplate = {
  country: "MY",
  scripts: [],
  abbrevs: streetsOf("MY").abbrevs,
  draw({ rng, poBox }) {
    const g = geoPick("MY", rng);
    const d: Draft = { elements: {}, sources: { PstCd: g.postcodeSource, TwnNm: "geonames" } };
    streetOrBox("MY", rng, poBox, d);
    Object.assign(d.elements, { PstCd: g.postcode, TwnNm: g.place });
    if (g.admin1 !== "") d.elements.CtrySubDvsn = g.admin1;
    return d;
  },
  layout(el, d, sameLine) {
    return lines(
      poLine(el, d) ?? join(", ", el.BldgNb, el.StrtNm),
      ...townLines(el, d, sameLine, true),
      el.CtrySubDvsn,
    );
  },
};

const AU: CountryTemplate = {
  country: "AU",
  scripts: [],
  abbrevs: streetsOf("AU").abbrevs,
  draw({ rng, poBox }) {
    const g = geoPick("AU", rng);
    const d: Draft = { elements: {}, sources: { PstCd: g.postcodeSource, TwnNm: "geonames" } };
    streetOrBox("AU", rng, poBox, d);
    Object.assign(d.elements, { PstCd: g.postcode, TwnNm: g.place, CtrySubDvsn: g.admin1Code });
    return d;
  },
  layout(el, d, sameLine) {
    const statePc = join(" ", el.CtrySubDvsn, pc(el, d));
    return lines(
      poLine(el, d) ?? join(" ", el.BldgNb, el.StrtNm),
      ...(sameLine ? [join(" ", el.TwnNm, statePc)] : [el.TwnNm, statePc]),
    );
  },
};

export const ASIA_PACIFIC: readonly CountryTemplate[] = [JP, IN, CN, SG, HK, KR, PH, TW, MY, AU];
