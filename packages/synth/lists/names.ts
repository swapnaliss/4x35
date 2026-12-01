// Synthetic name lists (M2-24 S4), written for this ticket. Family names and company stems are
// invented words; given names are common first names. No list entry is a real person or company,
// and no combination is taken from any real record.

/** Latin-script given names. */
export const GIVEN_LATIN = [
  "Anna",
  "Ben",
  "Clara",
  "David",
  "Elena",
  "Felix",
  "Greta",
  "Hugo",
  "Ines",
  "Jonas",
  "Karin",
  "Liam",
  "Maya",
  "Nils",
  "Olivia",
  "Pablo",
  "Rosa",
  "Samir",
  "Tara",
  "Viktor",
  "Wen",
  "Yara",
  "Arjun",
  "Priya",
  "Lucas",
  "Sofia",
  "Mateo",
  "Lea",
  "Emil",
  "Nadia",
  "Omar",
  "Leila",
] as const;

/** Latin-script family names (invented). */
export const FAMILY_LATIN = [
  "Varnholt",
  "Quillon",
  "Brannoway",
  "Celdrin",
  "Dunvale",
  "Esterholm",
  "Farrowby",
  "Gildane",
  "Harrowind",
  "Ilsworth",
  "Jessamund",
  "Korvanek",
  "Lindqvarn",
  "Morravel",
  "Nettlefold",
  "Orvantis",
  "Pellucar",
  "Quarrendon",
  "Rostavik",
  "Selvarin",
  "Tamberlo",
  "Ulvenstad",
  "Vasquelle",
  "Wendmoor",
  "Yslander",
  "Zorrentin",
  "Ambravel",
  "Bexmoorth",
] as const;

/** Cyrillic given and family names (family names invented). */
export const GIVEN_CYRILLIC = [
  "Олена",
  "Іван",
  "Марія",
  "Дмитро",
  "Анна",
  "Сергій",
  "Ірина",
  "Петро",
] as const;
export const FAMILY_CYRILLIC = [
  "Коваленцев",
  "Бережанко",
  "Тимошенцо",
  "Ладоренко",
  "Мирославчук",
  "Зорянов",
] as const;

/** Japanese family and given names (kanji); the combinations are synthetic. */
export const FAMILY_JA = ["山森", "川野辺", "高梨原", "森ノ宮", "桜庭野", "北園"] as const;
export const GIVEN_JA = ["花子", "太郎", "結衣", "健一", "美咲", "翔太"] as const;

/** Devanagari given and family names; the combinations are synthetic. */
export const GIVEN_HI = ["आरव", "प्रिया", "रोहन", "अनन्या", "विक्रम", "मीरा"] as const;
export const FAMILY_HI = ["वर्मांकर", "शिलेदार", "पटवर्धिन", "मल्हारकर", "देवगिरिया"] as const;

/** Arabic given and family names; the combinations are synthetic. */
export const GIVEN_AR = ["ليلى", "عمر", "سارة", "يوسف", "مريم", "خالد"] as const;
export const FAMILY_AR = ["الورداني", "السمراوي", "القطناني", "البحيراوي", "الريحاني"] as const;

/** Korean given and family names (Hangul); the combinations are synthetic. */
export const FAMILY_KO = ["한솔", "서윤", "도담", "누리"] as const;
export const GIVEN_KO = ["지민", "서연", "하준", "민서", "도윤"] as const;

/** Invented company stems. */
export const COMPANY_STEMS = [
  "Kestrelwick",
  "Brambleford",
  "Tessaline",
  "Orvanta",
  "Halvorine",
  "Quintaro",
  "Velmora",
  "Larkspen",
  "Corvinel",
  "Ardenvale",
  "Mirostel",
  "Fennwright",
  "Solvarin",
  "Thistlecombe",
  "Umbravia",
  "Wrenhollow",
  "Calderine",
  "Pemberlux",
  "Ostravel",
  "Glimmerholt",
] as const;

/** Industry words of company names. */
export const COMPANY_WORDS = [
  "Analytics",
  "Design",
  "Logistics",
  "Consulting",
  "Studio",
  "Engineering",
  "Translations",
  "Media",
  "Software",
  "Research",
  "Services",
  "Trading",
] as const;

/** Legal-form tokens per country (as written after the name). */
export const LEGAL_FORMS: Readonly<Record<string, readonly string[]>> = {
  JP: ["K.K.", "G.K."],
  IN: ["Pvt Ltd", "LLP"],
  DE: ["GmbH", "UG"],
  CN: ["Co., Ltd."],
  SG: ["Pte Ltd"],
  HK: ["Ltd", "Limited"],
  AE: ["LLC", "FZE"],
  BR: ["Ltda", "S.A."],
  GB: ["Ltd", "LLP"],
  US: ["LLC", "Inc."],
  FR: ["SARL", "SAS"],
  NL: ["B.V."],
  ES: ["S.L."],
  IT: ["S.r.l."],
  SE: ["AB"],
  DK: ["ApS"],
  NO: ["AS"],
  FI: ["Oy"],
  CH: ["GmbH", "AG"],
  BE: ["BV", "SRL"],
  AT: ["GmbH"],
  PL: ["Sp. z o.o."],
  IE: ["Ltd", "DAC"],
  KR: ["Co., Ltd."],
  PH: ["Inc.", "Corp."],
  TW: ["Co., Ltd."],
  MY: ["Sdn Bhd"],
  AU: ["Pty Ltd"],
  CA: ["Inc.", "Ltd"],
  MX: ["S.A. de C.V.", "S. de R.L."],
};

/** Every name list by script, for the S4 check. */
export const PERSON_LISTS = {
  latin: { given: GIVEN_LATIN, family: FAMILY_LATIN },
  ru: { given: GIVEN_CYRILLIC, family: FAMILY_CYRILLIC },
  ja: { given: GIVEN_JA, family: FAMILY_JA },
  hi: { given: GIVEN_HI, family: FAMILY_HI },
  ar: { given: GIVEN_AR, family: FAMILY_AR },
  ko: { given: GIVEN_KO, family: FAMILY_KO },
} as const;
export type NameScript = keyof typeof PERSON_LISTS;

/** The payroll company that pays every contractor (the debtor of the payment files). */
export const PAYER = {
  name: "Velmora Payroll Services GmbH",
  street: "Ardenweg",
  number: "14",
  postcode: "60318",
  town: "Frankfurt am Main",
  country: "DE",
  bic: "VLMRDEF1XXX",
} as const;
