/**
 * SYNTHETIC TEST LABELS. NOT THE OWNER'S GOLD SET.
 *
 * Written by the M3-06 worker only to exercise `import-labels.ts` and `check-gold.ts`. The owner has
 * not labelled these; they never go into `v1/gold.jsonl` and no accuracy number may rest on them.
 * Inputs are fictional (names and street words from `fictional-names.ts`) with real place names.
 */
import type { CandidateRow, GoldRecord } from "../../schema.js";

export const TEST_LABELLED_BY = "test-fixture (worker, not the owner)";
export const TEST_LABELLED_AT = "2026-12-01";

const base = { version: "v1" as const, labelledBy: TEST_LABELLED_BY, labelledAt: TEST_LABELLED_AT };

export const TEST_RECORDS: readonly GoldRecord[] = Object.freeze([
  {
    ...base,
    id: "c-9001",
    country: "DE",
    templateId: "t-de-02",
    errorTypes: ["country-name-not-code"],
    name: "Quorvane GmbH",
    lines: ["Quorvanestraße 12", "10115 Berlin", "Germany"],
    structured: {
      StrtNm: "Quorvanestraße",
      BldgNb: "12",
      PstCd: "10115",
      TwnNm: "Berlin",
      Ctry: "DE",
    },
    hybrid: {
      fields: {
        StrtNm: "Quorvanestraße",
        BldgNb: "12",
        PstCd: "10115",
        TwnNm: "Berlin",
        Ctry: "DE",
      },
      adrLine: [],
    },
    mustStayEmpty: [],
    datasetElements: [],
  },
  {
    ...base,
    id: "c-9002",
    country: "JP",
    templateId: "t-jp-01",
    errorTypes: ["district-vs-town", "country-name-not-code"],
    name: "Druvesta Co",
    lines: ["8-14-16 Marunouchi", "Chiyoda-ku, Tokyo", "100-0005", "Japan"],
    structured: {
      BldgNb: "8-14-16",
      PstCd: "100-0005",
      TwnNm: "Tokyo",
      TwnLctnNm: "Marunouchi",
      DstrctNm: "Chiyoda-ku",
      Ctry: "JP",
    },
    hybrid: {
      fields: { PstCd: "100-0005", TwnNm: "Tokyo", Ctry: "JP" },
      adrLine: ["8-14-16 Marunouchi", "Chiyoda-ku"],
    },
    mustStayEmpty: ["CtrySubDvsn"],
    datasetElements: [],
    note: "test fixture: ward as DstrctNm, Tokyo as TwnNm",
  },
  {
    ...base,
    id: "c-9003",
    country: "GB",
    templateId: "t-gb-05",
    errorTypes: ["postcode-glued-to-town", "missing-country"],
    name: "Tirravon Ulmstead Ltd",
    lines: ["34 Plentavo Lane", "MANCHESTERM1"],
    structured: { StrtNm: "Plentavo Lane", BldgNb: "34", PstCd: "M1", TwnNm: "MANCHESTER" },
    hybrid: {
      fields: { StrtNm: "Plentavo Lane", BldgNb: "34", PstCd: "M1", TwnNm: "MANCHESTER" },
      adrLine: [],
    },
    mustStayEmpty: ["Ctry"],
    datasetElements: [],
  },
  {
    ...base,
    id: "c-9004",
    country: "US",
    templateId: "t-us-01",
    errorTypes: ["country-name-not-code"],
    name: "Aldervex Hessaline Inc",
    lines: ["145 Tavishmoor Street", "Chicago, IL 60601", "USA"],
    structured: {
      StrtNm: "Tavishmoor Street",
      BldgNb: "145",
      PstCd: "60601",
      TwnNm: "Chicago",
      CtrySubDvsn: "IL",
      Ctry: "US",
    },
    hybrid: {
      fields: { PstCd: "60601", TwnNm: "Chicago", CtrySubDvsn: "Illinois", Ctry: "US" },
      adrLine: ["145 Tavishmoor Street"],
    },
    mustStayEmpty: [],
    datasetElements: ["CtrySubDvsn"],
  },
  {
    ...base,
    id: "c-9005",
    country: "IN",
    templateId: "t-in-01",
    errorTypes: ["building-name"],
    name: "Lumbrisk Pvt Ltd",
    lines: [
      "Lumbrisk Tower, 3rd Floor",
      "12, Kelmora Road",
      "Koramangala, Bengaluru 560034",
      "India",
    ],
    structured: {
      StrtNm: "Kelmora Road",
      BldgNb: "12",
      BldgNm: "Lumbrisk Tower",
      Flr: "3rd Floor",
      PstCd: "560034",
      TwnNm: "Bengaluru",
      TwnLctnNm: "Koramangala",
      Ctry: "IN",
    },
    hybrid: {
      fields: {
        StrtNm: "Kelmora Road",
        BldgNb: "12",
        PstCd: "560034",
        TwnNm: "Bengaluru",
        Ctry: "IN",
      },
      adrLine: ["Lumbrisk Tower, 3rd Floor", "Koramangala"],
    },
    mustStayEmpty: [],
    datasetElements: [],
  },
  {
    ...base,
    id: "c-9006",
    country: "CN",
    templateId: "t-cn-02",
    errorTypes: ["mixed-script", "missing-country"],
    name: "Ostravel Dorrimac Co",
    lines: ["广东省 Guangzhou", "Telvix Road 164号", "510000"],
    structured: {
      StrtNm: "Telvix Road",
      BldgNb: "164号",
      PstCd: "510000",
      TwnNm: "Guangzhou",
      CtrySubDvsn: "广东省",
    },
    hybrid: {
      fields: { PstCd: "510000", TwnNm: "Guangzhou", CtrySubDvsn: "广东省" },
      adrLine: ["Telvix Road 164号"],
    },
    mustStayEmpty: ["Ctry"],
    datasetElements: [],
  },
]);

/** The candidate rows the test records were labelled from. */
export const TEST_CANDIDATES: readonly CandidateRow[] = TEST_RECORDS.map((r) => ({
  id: r.id,
  country: r.country,
  template_id: r.templateId,
  error_types: r.errorTypes.join(";"),
  name: r.name,
  line1: r.lines[0] ?? "",
  line2: r.lines[1] ?? "",
  line3: r.lines[2] ?? "",
  line4: r.lines[3] ?? "",
}));

/**
 * Flags the checker must raise on TEST_RECORDS: c-9002 uses DstrctNm and TwnLctnNm (not in .03);
 * c-9005 uses BldgNm, Flr, TwnLctnNm; c-9003 and c-9006 have no country, so hybrid lacks Ctry.
 */
export const TEST_EXPECTED_FLAGS: readonly string[] = Object.freeze([
  "c-9002:v03.unavailable:structured",
  "c-9003:hybrid.ctry_missing:Ctry",
  "c-9005:v03.unavailable:structured",
  "c-9006:hybrid.ctry_missing:Ctry",
]);
