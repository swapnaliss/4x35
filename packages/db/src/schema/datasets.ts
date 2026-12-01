// Global read-only reference datasets (M2-11; ADR 0003, 0007, 0018; architecture §5, §7). No
// workspace: these rows are public reference data (GeoNames postal codes, CC-BY 4.0, and Japan
// Post KEN_ALL_ROME), loaded by `make seed-datasets` and read only through the dataset repository
// (`packages/db/src/repos/datasets.ts`). The restricted app role may SELECT them, nothing else
// (migration 0008).
import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
} from "drizzle-orm/pg-core";
import { timestamptz } from "./columns.js";

/** The datasets a `dataset_versions` row can describe (ids as in `data/sources.json`). */
export const DATASET_IDS = ["geonames-postal", "japanpost-roman"] as const;
export type DatasetId = (typeof DATASET_IDS)[number];

/**
 * One loaded version of a dataset. `id` is `<dataset>@<retrieved>.<first 12 hex of sha256>`; the
 * seed is a no-op when the (dataset, sha256) row exists. Each dataset table holds one version.
 */
export const datasetVersions = pgTable(
  "dataset_versions",
  {
    id: text("id").primaryKey(),
    dataset: text("dataset").notNull(),
    sourceUrl: text("source_url").notNull(),
    retrieved: date("retrieved", { mode: "string" }).notNull(),
    sha256: text("sha256").notNull(),
    rowCount: integer("row_count").notNull(),
    loadedAt: timestamptz("loaded_at").notNull().defaultNow(),
  },
  (t) => [
    unique("dataset_versions_dataset_sha256_key").on(t.dataset, t.sha256),
    check(
      "dataset_versions_dataset_check",
      sql`${t.dataset} IN ('geonames-postal', 'japanpost-roman')`,
    ),
    check("dataset_versions_sha256_check", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check("dataset_versions_row_count_check", sql`${t.rowCount} >= 0`),
  ],
);

/**
 * GeoNames postal codes (allCountries.zip), values verbatim. `postcode_key` is core's
 * `postcodeKey(country, postcode)`: the lookup key the index serves.
 */
export const geonamesPostal = pgTable(
  "geonames_postal",
  {
    country: text("country").notNull(),
    postcode: text("postcode").notNull(),
    postcodeKey: text("postcode_key").notNull(),
    place: text("place").notNull(),
    admin1Name: text("admin1_name"),
    admin1Code: text("admin1_code"),
    admin2Name: text("admin2_name"),
    admin2Code: text("admin2_code"),
    admin3Name: text("admin3_name"),
    admin3Code: text("admin3_code"),
    datasetVersion: text("dataset_version").notNull(),
  },
  (t) => [
    index("geonames_postal_country_postcode_idx").on(t.country, t.postcodeKey),
    foreignKey({
      name: "geonames_postal_dataset_version_fkey",
      columns: [t.datasetVersion],
      foreignColumns: [datasetVersions.id],
    }),
  ],
);

/**
 * Japan Post KEN_ALL_ROME, one row per record after the seed merges a town split over consecutive
 * rows. Values verbatim (Shift_JIS decoded); placeholder towns are kept and never used as values.
 */
export const jpPost = pgTable(
  "jp_post",
  {
    postcode: text("postcode").notNull(),
    prefectureKanji: text("prefecture_kanji").notNull(),
    cityKanji: text("city_kanji").notNull(),
    townKanji: text("town_kanji").notNull(),
    prefectureRoman: text("prefecture_roman").notNull(),
    cityRoman: text("city_roman").notNull(),
    townRoman: text("town_roman").notNull(),
    datasetVersion: text("dataset_version").notNull(),
  },
  (t) => [
    index("jp_post_postcode_idx").on(t.postcode),
    check("jp_post_postcode_check", sql`${t.postcode} ~ '^[0-9]{7}$'`),
    foreignKey({
      name: "jp_post_dataset_version_fkey",
      columns: [t.datasetVersion],
      foreignColumns: [datasetVersions.id],
    }),
  ],
);
