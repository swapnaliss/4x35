/**
 * The data-source registry (M3-12, ADR 0021, `.kiro/specs/privacy-attribution/`): every third-party
 * dataset or schema the product loads, seeds or bundles, with its licence and where it comes from.
 * The attributions page renders it (through `GET /api/v1/legal`), `NOTICE` carries one entry per id,
 * and P-ATTR-1 (`test/attribution.test.ts`) fails when a seed script or a bundled rule pack names a
 * dataset id that is not here.
 *
 * Adding a dataset: add its entry here, a `[id: <id>]` entry to `NOTICE`, and its id to
 * `data/sources.json` (seeded data) or as a pack source. Facts come from `data/sources.json`,
 * `schemas/xsd.lock.json` and `docs/evidence/` (never from memory).
 */

/** How a source is licensed. The page maps each to its own copy (`attributions.licence.*`). */
export const DATA_LICENCES = ["CC-BY-4.0", "japan-post-terms", "iso20022-unstated"] as const;
export type DataLicence = (typeof DATA_LICENCES)[number];

/** How the bytes reach the product. Only `committed` data is redistributed in the repository. */
export const DATA_DISTRIBUTIONS = ["committed", "fetched-at-seed", "fetched-at-build"] as const;
export type DataDistribution = (typeof DATA_DISTRIBUTIONS)[number];

/** What the product uses a source for (`attributions.usedBy.*`). */
export const DATA_USES = [
  "countryDetection",
  "postcodeLookup",
  "japanAddresses",
  "schemaValidation",
  "rulePacks",
] as const;
export type DataUse = (typeof DATA_USES)[number];

export interface DataSource {
  /** Stable id: the `id` in `data/sources.json` for seeded data. */
  readonly id: string;
  /** Other ids that name the same data (a rule pack's source id, for example). */
  readonly aliases: readonly string[];
  readonly name: string;
  readonly publisher: string;
  /** Where the data is published. */
  readonly url: string;
  readonly licence: DataLicence;
  /** Where the licence or terms are stated (for `iso20022-unstated`: the evidence of the finding). */
  readonly licenceUrl: string;
  readonly distribution: DataDistribution;
  /** Retrieval date of the pinned copy (ISO date). */
  readonly retrieved: string;
  readonly usedBy: readonly DataUse[];
}

export const DATA_SOURCES: readonly DataSource[] = Object.freeze([
  {
    id: "chromium-i18n",
    aliases: [],
    name: "chromium-i18n address metadata (libaddressinput Address Data Service)",
    publisher: "Google",
    url: "https://chromium-i18n.appspot.com/ssl-address/data",
    licence: "CC-BY-4.0",
    licenceUrl:
      "https://github.com/google/libaddressinput/blob/81eb9628382b07d371d8ea0b11badf7de3857fd5/README.md#license",
    distribution: "committed",
    retrieved: "2026-11-24",
    usedBy: ["countryDetection"],
  },
  {
    id: "geonames-postal",
    aliases: ["geonames-postal-codes"],
    name: "GeoNames postal codes (allCountries.zip)",
    publisher: "GeoNames",
    url: "https://www.geonames.org",
    licence: "CC-BY-4.0",
    licenceUrl: "https://download.geonames.org/export/zip/readme.txt",
    distribution: "fetched-at-seed",
    retrieved: "2026-11-24",
    usedBy: ["postcodeLookup", "rulePacks"],
  },
  {
    id: "japanpost-roman",
    aliases: [],
    name: "Japan Post postcode data, romanised (KEN_ALL_ROME.zip)",
    publisher: "Japan Post",
    url: "https://www.post.japanpost.jp/service/search/zipcode/download/roman/KEN_ALL_ROME.zip",
    licence: "japan-post-terms",
    licenceUrl: "https://www.post.japanpost.jp/service/search/zipcode/download/readme_ro.html",
    distribution: "fetched-at-seed",
    retrieved: "2026-11-24",
    usedBy: ["japanAddresses"],
  },
  {
    id: "japanpost-kana",
    aliases: [],
    name: "Japan Post postcode data, UTF-8 (utf_ken_all.zip)",
    publisher: "Japan Post",
    url: "https://www.post.japanpost.jp/service/search/zipcode/download/utf/zip/utf_ken_all.zip",
    licence: "japan-post-terms",
    licenceUrl: "https://www.post.japanpost.jp/service/search/zipcode/download/utf-readme.html",
    distribution: "fetched-at-seed",
    retrieved: "2026-11-24",
    usedBy: ["japanAddresses"],
  },
  {
    id: "iso20022-xsd",
    // The evidence ids of the three files (`docs/evidence/sources.json`), as a pack may cite them.
    aliases: ["iso-xsd-pain-001-001-03", "iso-xsd-pain-001-001-09", "iso-xsd-pain-001-001-12"],
    name: "ISO 20022 XML schemas: pain.001.001.03, pain.001.001.09, pain.001.001.12",
    publisher: "iso20022.org",
    url: "https://www.iso20022.org/iso-20022-message-definitions",
    licence: "iso20022-unstated",
    licenceUrl: "https://www.iso20022.org/terms-use",
    distribution: "fetched-at-build",
    retrieved: "2026-11-24",
    usedBy: ["schemaValidation"],
  },
] satisfies DataSource[]);

/** The registry entry an id or alias names, or undefined. */
export function findDataSource(id: string): DataSource | undefined {
  return DATA_SOURCES.find((s) => s.id === id || s.aliases.includes(id));
}
