/**
 * Real places for the hand-labelled candidates (M3-06). Place data, not personal data.
 *
 * - `geonames`: postcode and town copied from the GeoNames postal-code file (`data/sources.json` id
 *   `geonames-postal`, CC-BY 4.0, credited in NOTICE). Postcodes are kept exactly as GeoNames
 *   publishes them, so GB, NL and CA carry the partial codes (outward code, 4-digit area, FSA) that
 *   GeoNames holds. `scripts/verify-places.ts` checks every row against the file.
 * - JP rows also carry the kanji and romaji names of the Japan Post postcode file
 *   (`japanpost-utf_ken_all`, `japanpost-roman`; free redistribution). Romaji is written in the
 *   usual short Hepburn form ("Chuo-ku"), as a sender would type it.
 * - Regions written in a local script or as a code (CN provinces, JP prefectures, AE emirates, HK
 *   areas, BR/US/CA/AU/IT/CH region codes) come from the chromium-i18n records in `data/chromium-i18n`
 *   (CC-BY 4.0) or, for US/CA/AU/CH/IT, from the GeoNames admin codes of the same row.
 * - HK and AE publish no postcodes; HK districts are the public District Council names, the area is
 *   chromium-i18n's.
 *
 * Street names and numbers, building names, floors and party names are never from these sources:
 * they are fictional (`fictional-names.ts`, and numbers drawn by the drafting script).
 */

export interface Place {
  /** ISO 3166-1 alpha-2 of the place. */
  readonly cc: string;
  /** Postcode as published (empty when the country has none). */
  readonly pc: string;
  /** Town (romanised for JP/CN). */
  readonly town: string;
  /** First-level region name, as GeoNames or chromium-i18n writes it. */
  readonly region: string;
  /** Short region code where the country uses one in addresses (state, province, canton). */
  readonly regionCode?: string;
  /** Sub-town locality: JP town area, IN locality, HK district, AE community, CA/AU suburb. */
  readonly area?: string;
  /** JP ward or city-district (`Chuo-ku`), CN district. */
  readonly district?: string;
  /** The same place in local script (JP kanji, CN hanzi, AE Arabic, HK Chinese). */
  readonly local?: {
    readonly region?: string;
    readonly town?: string;
    readonly district?: string;
    readonly area?: string;
  };
  readonly source: "geonames" | "geonames+japan-post" | "chromium-i18n+public";
}

const g = (
  cc: string,
  pc: string,
  town: string,
  region: string,
  extra: Partial<Omit<Place, "cc" | "pc" | "town" | "region" | "source">> = {},
): Place => Object.freeze({ cc, pc, town, region, ...extra, source: "geonames" as const });

const jp = (
  pc: string,
  pref: string,
  town: string,
  district: string,
  area: string,
  local: { region: string; town: string; district: string; area: string },
): Place =>
  Object.freeze({
    cc: "JP",
    pc,
    town,
    region: pref,
    district,
    area,
    local,
    source: "geonames+japan-post" as const,
  });

export const PLACES: readonly Place[] = Object.freeze([
  // --- Parser countries ---
  g("DE", "10115", "Berlin", "Land Berlin"),
  g("DE", "80331", "München", "Bavaria"),
  g("DE", "20095", "Hamburg", "Hamburg"),
  g("DE", "50667", "Köln", "Nordrhein-Westfalen"),
  g("DE", "04103", "Leipzig", "Saxony"),
  g("DE", "90402", "Nürnberg", "Bavaria"),
  g("DE", "28195", "Bremen", "Bremen"),
  g("DE", "60311", "Frankfurt am Main", "Hessen"),

  g("GB", "BS1", "Bristol", "England"),
  g("GB", "EH1", "Edinburgh", "Scotland"),
  g("GB", "CF10", "Cardiff", "Wales"),
  g("GB", "B1", "Birmingham", "England"),
  g("GB", "M1", "Manchester", "England"),
  g("GB", "LS1", "Leeds", "England"),
  g("GB", "G1", "Glasgow", "Scotland"),
  g("GB", "OX1", "Oxford", "England"),

  g("US", "60601", "Chicago", "Illinois", { regionCode: "IL" }),
  g("US", "02108", "Boston", "Massachusetts", { regionCode: "MA" }),
  g("US", "43215", "Columbus", "Ohio", { regionCode: "OH" }),
  g("US", "97201", "Portland", "Oregon", { regionCode: "OR" }),
  g("US", "78701", "Austin", "Texas", { regionCode: "TX" }),
  g("US", "98101", "Seattle", "Washington", { regionCode: "WA" }),
  g("US", "80221", "Denver", "Colorado", { regionCode: "CO" }),
  g("US", "30319", "Atlanta", "Georgia", { regionCode: "GA" }),

  g("FR", "75008", "Paris", "Île-de-France"),
  g("FR", "69002", "Lyon", "Auvergne-Rhône-Alpes"),
  g("FR", "13001", "Marseille", "Provence-Alpes-Côte d'Azur"),
  g("FR", "31000", "Toulouse", "Occitanie"),
  g("FR", "44000", "Nantes", "Pays de la Loire"),
  g("FR", "33000", "Bordeaux", "Nouvelle-Aquitaine"),
  g("FR", "59000", "Lille", "Hauts-de-France"),
  g("FR", "67000", "Strasbourg", "Grand Est"),

  g("NL", "1011", "Amsterdam", "North Holland"),
  g("NL", "3011", "Rotterdam", "South Holland"),
  g("NL", "3511", "Utrecht", "Utrecht"),
  g("NL", "5611", "Eindhoven", "North Brabant"),
  g("NL", "9711", "Groningen", "Groningen"),
  g("NL", "2311", "Leiden", "South Holland"),
  g("NL", "2011", "Haarlem", "North Holland"),
  g("NL", "2511", "'s-Gravenhage", "South Holland"),

  g("ES", "28001", "Madrid", "Madrid"),
  g("ES", "08001", "Barcelona", "Cataluna"),
  g("ES", "46001", "Valencia", "Comunidad Valenciana"),
  g("ES", "41001", "Sevilla", "Andalucia"),
  g("ES", "48001", "Bilbao", "Pais Vasco"),
  g("ES", "50001", "Zaragoza", "Aragon"),
  g("ES", "18001", "Granada", "Andalucia"),
  g("ES", "29001", "Malaga", "Andalucia"),

  g("IT", "00184", "Roma", "Lazio", { regionCode: "RM" }),
  g("IT", "20121", "Milano", "Lombardia", { regionCode: "MI" }),
  g("IT", "10121", "Torino", "Piemonte", { regionCode: "TO" }),
  g("IT", "80100", "Napoli", "Campania", { regionCode: "NA" }),
  g("IT", "50100", "Firenze", "Toscana", { regionCode: "FI" }),
  g("IT", "40100", "Bologna", "Emilia-Romagna", { regionCode: "BO" }),
  g("IT", "16100", "Genova", "Liguria", { regionCode: "GE" }),
  g("IT", "30100", "Venezia", "Veneto", { regionCode: "VE" }),

  g("BR", "01000-000", "São Paulo", "Sao Paulo", { regionCode: "SP" }),
  g("BR", "20000-000", "Rio de Janeiro", "Rio de Janeiro", { regionCode: "RJ" }),
  g("BR", "80000-000", "Curitiba", "Parana", { regionCode: "PR" }),
  g("BR", "30000-000", "Belo Horizonte", "Minas Gerais", { regionCode: "MG" }),
  g("BR", "90000-000", "Porto Alegre", "Rio Grande do Sul", { regionCode: "RS" }),
  g("BR", "50000-000", "Recife", "Pernambuco", { regionCode: "PE" }),
  g("BR", "40000-000", "Salvador", "Bahia", { regionCode: "BA" }),
  g("BR", "60000-000", "Fortaleza", "Ceara", { regionCode: "CE" }),

  g("IN", "560034", "Bengaluru", "Karnataka", { area: "Koramangala" }),
  g("IN", "400050", "Mumbai", "Maharashtra", { area: "Bandra West" }),
  g("IN", "110001", "New Delhi", "Delhi", { area: "Connaught Place" }),
  g("IN", "500081", "Hyderabad", "Telangana", { area: "Madhapur" }),
  g("IN", "411004", "Pune", "Maharashtra", { area: "Deccan Gymkhana" }),
  g("IN", "700016", "Kolkata", "West Bengal", { area: "Park Street" }),
  g("IN", "302001", "Jaipur", "Rajasthan", { area: "Chandpole Bazar" }),

  g("CN", "100000", "Beijing", "Beijing", { local: { region: "北京市" } }),
  g("CN", "200000", "Shanghai", "Shanghai", { local: { region: "上海市" } }),
  g("CN", "510000", "Guangzhou", "Guangdong", { local: { region: "广东省" } }),
  g("CN", "518000", "Shenzhen", "Guangdong", { local: { region: "广东省" } }),
  g("CN", "310000", "Hangzhou", "Zhejiang", { local: { region: "浙江省" } }),
  g("CN", "610000", "Chengdu", "Sichuan", { local: { region: "四川省" } }),
  g("CN", "210000", "Nanjing", "Jiangsu", { local: { region: "江苏省" } }),
  g("CN", "430000", "Wuhan", "Hubei", { local: { region: "湖北省" } }),

  g("SG", "018989", "Singapore", "", { area: "Marina Boulevard" }),
  g("SG", "048616", "Singapore", "", { area: "Raffles Place" }),
  g("SG", "238859", "Singapore", "", { area: "Orchard Road" }),
  g("SG", "569933", "Singapore", "", { area: "Ang Mo Kio Avenue 3" }),
  g("SG", "609601", "Singapore", "", { area: "Jurong East Street 21" }),
  g("SG", "207376", "Singapore", "", { area: "Upper Weld Road" }),
  g("SG", "347486", "Singapore", "", { area: "Jalan Kolam Ayer" }),
  g("SG", "419149", "Singapore", "", { area: "Jalan Kembangan" }),

  jp("100-0005", "Tokyo", "Tokyo", "Chiyoda-ku", "Marunouchi", {
    region: "東京都",
    town: "",
    district: "千代田区",
    area: "丸の内",
  }),
  jp("150-0002", "Tokyo", "Tokyo", "Shibuya-ku", "Shibuya", {
    region: "東京都",
    town: "",
    district: "渋谷区",
    area: "渋谷",
  }),
  jp("530-0001", "Osaka", "Osaka-shi", "Kita-ku", "Umeda", {
    region: "大阪府",
    town: "大阪市",
    district: "北区",
    area: "梅田",
  }),
  jp("541-0041", "Osaka", "Osaka-shi", "Chuo-ku", "Kitahama", {
    region: "大阪府",
    town: "大阪市",
    district: "中央区",
    area: "北浜",
  }),
  jp("460-0008", "Aichi", "Nagoya-shi", "Naka-ku", "Sakae", {
    region: "愛知県",
    town: "名古屋市",
    district: "中区",
    area: "栄",
  }),
  jp("810-0001", "Fukuoka", "Fukuoka-shi", "Chuo-ku", "Tenjin", {
    region: "福岡県",
    town: "福岡市",
    district: "中央区",
    area: "天神",
  }),
  jp("220-0012", "Kanagawa", "Yokohama-shi", "Nishi-ku", "Minatomirai", {
    region: "神奈川県",
    town: "横浜市",
    district: "西区",
    area: "みなとみらい",
  }),
  jp("980-0811", "Miyagi", "Sendai-shi", "Aoba-ku", "Ichibancho", {
    region: "宮城県",
    town: "仙台市",
    district: "青葉区",
    area: "一番町",
  }),
  jp("650-0001", "Hyogo", "Kobe-shi", "Chuo-ku", "Kanocho", {
    region: "兵庫県",
    town: "神戸市",
    district: "中央区",
    area: "加納町",
  }),
  jp("730-0011", "Hiroshima", "Hiroshima-shi", "Naka-ku", "Motomachi", {
    region: "広島県",
    town: "広島市",
    district: "中区",
    area: "基町",
  }),

  Object.freeze({
    cc: "HK",
    pc: "",
    town: "Wan Chai",
    region: "Hong Kong Island",
    local: { region: "香港島" },
    source: "chromium-i18n+public" as const,
  }),
  Object.freeze({
    cc: "HK",
    pc: "",
    town: "Central and Western",
    region: "Hong Kong Island",
    local: { region: "香港島" },
    source: "chromium-i18n+public" as const,
  }),
  Object.freeze({
    cc: "HK",
    pc: "",
    town: "Kwun Tong",
    region: "Kowloon",
    local: { region: "九龍" },
    source: "chromium-i18n+public" as const,
  }),
  Object.freeze({
    cc: "HK",
    pc: "",
    town: "Yau Tsim Mong",
    region: "Kowloon",
    local: { region: "九龍" },
    source: "chromium-i18n+public" as const,
  }),
  Object.freeze({
    cc: "HK",
    pc: "",
    town: "Sha Tin",
    region: "New Territories",
    local: { region: "新界" },
    source: "chromium-i18n+public" as const,
  }),
  Object.freeze({
    cc: "HK",
    pc: "",
    town: "Tsuen Wan",
    region: "New Territories",
    local: { region: "新界" },
    source: "chromium-i18n+public" as const,
  }),

  // AE: communities from GeoNames (admin1 03 = Dubai); emirate names from chromium-i18n. No postcodes.
  g("AE", "", "Dubai", "Dubai", { area: "Al Barsha First", local: { region: "دبي" } }),
  g("AE", "", "Dubai", "Dubai", { area: "Al Karama", local: { region: "دبي" } }),
  g("AE", "", "Dubai", "Dubai", { area: "Al Nahda First", local: { region: "دبي" } }),
  g("AE", "", "Dubai", "Dubai", { area: "Al Qusais First", local: { region: "دبي" } }),
  g("AE", "", "Dubai", "Dubai", { area: "Al Rigga", local: { region: "دبي" } }),

  // --- Other countries (no 4x35 parser yet) ---
  g("AU", "2000", "Sydney", "New South Wales", { regionCode: "NSW" }),
  g("AU", "3000", "Melbourne", "Victoria", { regionCode: "VIC" }),
  g("AU", "4000", "Brisbane", "Queensland", { regionCode: "QLD" }),
  g("AU", "6000", "Perth", "Western Australia", { regionCode: "WA" }),
  g("CA", "M5A", "Toronto", "Ontario", { regionCode: "ON" }),
  g("CA", "H3B", "Montreal", "Quebec", { regionCode: "QC" }),
  g("CA", "V6B", "Vancouver", "British Columbia", { regionCode: "BC" }),
  g("CA", "T2P", "Calgary", "Alberta", { regionCode: "AB" }),
  g("CH", "8001", "Zürich", "Kanton Zürich", { regionCode: "ZH" }),
  g("CH", "3011", "Bern", "Canton de Berne", { regionCode: "BE" }),
  g("CH", "4051", "Basel", "Kanton Basel-Stadt", { regionCode: "BS" }),
  g("CH", "1003", "Lausanne", "Canton de Vaud", { regionCode: "VD" }),
  g("AT", "1010", "Wien", "Wien"),
  g("AT", "5020", "Salzburg", "Salzburg"),
  g("AT", "4020", "Linz", "Oberösterreich"),
  g("BE", "1000", "Bruxelles", "Bruxelles-Capitale"),
  g("BE", "2000", "Antwerpen", "Flanders"),
  g("BE", "9000", "Gent", "Flanders"),
  g("PL", "31-001", "Kraków", "Lesser Poland"),
  g("PL", "61-001", "Poznań", "Greater Poland"),
]);

/** The 14 countries with a 4x35 parser (M2-12, M2-13). */
export const PARSER_COUNTRIES = Object.freeze([
  "JP",
  "IN",
  "CN",
  "SG",
  "HK",
  "AE",
  "BR",
  "DE",
  "GB",
  "US",
  "FR",
  "NL",
  "ES",
  "IT",
] as const);

/** Countries outside the parser set that the candidates cover (AC 1 asks for at least 5). */
export const OTHER_COUNTRIES = Object.freeze(["AU", "CA", "CH", "AT", "BE", "PL"] as const);

export function placesOf(cc: string): readonly Place[] {
  return PLACES.filter((p) => p.cc === cc);
}
