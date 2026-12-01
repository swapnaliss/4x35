// Synthetic street, building and place lists (M2-24), written for this ticket. Street names are
// generic (trees, flowers, landscape words) and are not taken from any address record.

const EN = [
  "Maple",
  "Juniper",
  "Heron",
  "Willow",
  "Larch",
  "Quarry",
  "Orchard",
  "Meadow",
  "Kestrel",
  "Bramble",
  "Fernhill",
  "Ashgrove",
];
const EN_TYPES = ["Street", "Road", "Avenue", "Lane", "Drive", "Close"];
const english = EN.flatMap((s, i) => [
  `${s} ${EN_TYPES[i % EN_TYPES.length]}`,
  `${s} ${EN_TYPES[(i + 3) % EN_TYPES.length]}`,
]);
const EN_ABBREV: readonly (readonly [string, string])[] = [
  ["Street", "St"],
  ["Road", "Rd"],
  ["Avenue", "Ave"],
  ["Lane", "Ln"],
  ["Drive", "Dr"],
];

export interface StreetList {
  readonly names: readonly string[];
  /** [full word, abbreviation] pairs a template may apply to the street name. */
  readonly abbrevs: readonly (readonly [string, string])[];
}

const GERMAN: StreetList = {
  names: [
    "Lindenweg",
    "Birkenstraße",
    "Ahornallee",
    "Am Mühlbach",
    "Eichenstraße",
    "Wiesengrund",
    "Ulmenstraße",
    "Kastanienweg",
    "Holunderstraße",
    "Am Weidenhang",
  ],
  abbrevs: [["straße", "str."]],
};
const FRENCH: StreetList = {
  names: [
    "Rue des Tilleuls",
    "Avenue du Verger",
    "Rue des Glycines",
    "Boulevard des Saules",
    "Chemin des Prés",
    "Rue du Moulin Bas",
    "Avenue des Érables",
    "Allée des Hêtres",
  ],
  abbrevs: [
    ["Avenue", "Av."],
    ["Boulevard", "Bd"],
  ],
};
const DUTCH: StreetList = {
  names: [
    "Lindelaan",
    "Berkenstraat",
    "Wilgenweg",
    "Esdoornlaan",
    "Populierstraat",
    "Vlierhof",
    "Meidoornstraat",
  ],
  abbrevs: [["straat", "str."]],
};

export const STREETS: Readonly<Record<string, StreetList>> = {
  DE: GERMAN,
  AT: GERMAN,
  CH: {
    names: [...GERMAN.names.slice(0, 5), ...FRENCH.names.slice(0, 3)],
    abbrevs: [...GERMAN.abbrevs, ...FRENCH.abbrevs],
  },
  FR: FRENCH,
  BE: {
    names: [...FRENCH.names.slice(0, 4), ...DUTCH.names.slice(0, 4)],
    abbrevs: [...FRENCH.abbrevs, ...DUTCH.abbrevs],
  },
  NL: DUTCH,
  GB: { names: english, abbrevs: EN_ABBREV },
  IE: { names: english, abbrevs: EN_ABBREV },
  US: { names: english, abbrevs: EN_ABBREV },
  CA: { names: english, abbrevs: EN_ABBREV },
  AU: { names: english, abbrevs: EN_ABBREV },
  IN: { names: english.slice(0, 12), abbrevs: EN_ABBREV },
  MY: {
    names: ["Jalan Cempaka", "Jalan Melur", "Jalan Kenanga", "Jalan Seroja", "Lorong Mawar"],
    abbrevs: [["Jalan", "Jln"]],
  },
  PH: {
    names: [
      "Sampaguita Street",
      "Narra Avenue",
      "Acacia Road",
      "Molave Street",
      "Ilang-Ilang Lane",
    ],
    abbrevs: EN_ABBREV,
  },
  HK: {
    names: ["Orchid Road", "Camellia Street", "Banyan Avenue", "Lotus Lane", "Magnolia Road"],
    abbrevs: EN_ABBREV,
  },
  ES: {
    names: [
      "Calle del Olmo",
      "Calle de los Almendros",
      "Avenida de los Pinos",
      "Calle del Romero",
      "Paseo de las Acacias",
    ],
    abbrevs: [
      ["Calle", "C/"],
      ["Avenida", "Avda."],
    ],
  },
  MX: {
    names: [
      "Calle Jacarandas",
      "Avenida de los Fresnos",
      "Calle Bugambilias",
      "Calle Ahuehuete",
      "Avenida Las Palmas",
    ],
    abbrevs: [
      ["Calle", "C."],
      ["Avenida", "Av."],
    ],
  },
  IT: {
    names: [
      "Via dei Tigli",
      "Via delle Querce",
      "Viale dei Pini",
      "Via del Mandorlo",
      "Piazza degli Olmi",
    ],
    abbrevs: [
      ["Piazza", "P.za"],
      ["Viale", "V.le"],
    ],
  },
  SE: {
    names: ["Björkvägen", "Lönngatan", "Granstigen", "Hasselvägen", "Rönnbärsgatan"],
    abbrevs: [],
  },
  DK: { names: ["Bøgevej", "Egeskovvej", "Lindegade", "Hasselvænget", "Birkealle"], abbrevs: [] },
  NO: { names: ["Furuveien", "Bjørkegata", "Granlia", "Lindeveien", "Rognveien"], abbrevs: [] },
  FI: { names: ["Koivukatu", "Rantatie", "Pihlajapolku", "Kuusitie", "Vaahterakatu"], abbrevs: [] },
  PL: { names: ["Lipowa", "Brzozowa", "Klonowa", "Jesionowa", "Akacjowa"], abbrevs: [] },
  BR: {
    names: [
      "Rua das Palmeiras",
      "Avenida dos Ipês",
      "Rua das Acácias",
      "Rua dos Jasmins",
      "Avenida das Mangueiras",
    ],
    abbrevs: [
      ["Avenida", "Av."],
      ["Rua", "R."],
    ],
  },
  CN: {
    names: ["Hehua Road", "Songlin Street", "Meiyuan Road", "Zhuyuan Avenue", "Lanting Road"],
    abbrevs: EN_ABBREV,
  },
  TW: {
    names: ["Zhuxi Road", "Meilin Street", "Songyuan Road", "Taoyuan Avenue", "Lanhua Road"],
    abbrevs: EN_ABBREV,
  },
  AE: {
    names: [
      "Al Yasmeen Street",
      "Al Nakheel Road",
      "Al Ward Street",
      "Al Salam Road",
      "Al Fanar Street",
    ],
    abbrevs: EN_ABBREV,
  },
};

/** Street names in other scripts, for `script` rows. */
export const STREETS_HI = ["गुलमोहर मार्ग", "नीम मार्ग", "कमल पथ", "चमेली मार्ग", "अशोक पथ"] as const;
export const STREETS_AR = [
  "شارع الياسمين",
  "شارع النخيل",
  "شارع الورد",
  "شارع السلام",
  "شارع المنارة",
] as const;
export const STREETS_KO = ["한빛로", "푸른숲길", "은행나무로", "솔빛길", "햇살로"] as const;

/** Building names (some templates add a BldgNm line). */
export const BUILDINGS_EN = [
  "Kestrel House",
  "Larkspur Court",
  "Heron Point",
  "Willow Tower",
  "Orchard Plaza",
  "Juniper Centre",
] as const;

/** Hong Kong districts and their region (no GeoNames data; public place names). */
export const HK_PLACES: readonly (readonly [string, string])[] = [
  ["Wan Chai", "Hong Kong Island"],
  ["Causeway Bay", "Hong Kong Island"],
  ["Sai Wan", "Hong Kong Island"],
  ["Mong Kok", "Kowloon"],
  ["Kwun Tong", "Kowloon"],
  ["Tsim Sha Tsui", "Kowloon"],
  ["Sha Tin", "New Territories"],
  ["Tsuen Wan", "New Territories"],
];

/** Taiwan cities (no GeoNames data; public place names). Postcodes are synthetic. */
export const TW_CITIES = [
  "Taipei City",
  "New Taipei City",
  "Taichung City",
  "Tainan City",
  "Kaohsiung City",
  "Taoyuan City",
  "Hsinchu City",
] as const;

/** Emirate of a GeoNames AE admin1 code (only codes present in the extract). */
export const AE_EMIRATES: Readonly<Record<string, string>> = { "03": "Dubai" };

/** PO box labels per country (the number follows). */
export const PO_BOX: Readonly<Record<string, readonly string[]>> = {
  DE: ["Postfach"],
  AT: ["Postfach"],
  CH: ["Postfach", "Case postale"],
  FR: ["BP"],
  BE: ["BP", "Postbus"],
  NL: ["Postbus"],
  GB: ["PO Box"],
  IE: ["PO Box"],
  US: ["PO Box", "P.O. Box"],
  CA: ["PO Box"],
  AU: ["PO Box"],
  IN: ["PO Box"],
  SG: ["PO Box"],
  MY: ["PO Box"],
  PH: ["PO Box"],
  HK: ["PO Box"],
  AE: ["PO Box", "P.O. Box"],
  ES: ["Apartado"],
  MX: ["Apartado"],
  IT: ["Casella Postale"],
  SE: ["Box"],
  DK: ["Postboks"],
  NO: ["Postboks"],
  FI: ["PL"],
  PL: ["skr. poczt."],
  BR: ["Caixa Postal"],
};
