// The dataset repository (M2-11; architecture §7, CLAUDE.md): global, read-only reference data
// (GeoNames postal codes, Japan Post KEN_ALL_ROME). It sits outside the workspace-scoped `repo/`
// layer on purpose: these tables carry no workspace and no customer content, and the product only
// ever reads them. `datasetRepository` is the read side the structuring job uses; `datasetLoader`
// is the write side, used only by the seed (`packages/db/seed/datasets/`), which runs as the owner
// role (the app role may only SELECT, migration 0008).
import type { GeonamesPlace, JpPostRecord } from "@4x35/core";
import { and, eq, ne, sql } from "drizzle-orm";
import type { Executor } from "../repo/types.js";
import { type DatasetId, datasetVersions, geonamesPostal, jpPost } from "../schema/datasets.js";

export interface DatasetVersionRow {
  readonly id: string;
  readonly dataset: string;
  readonly sourceUrl: string;
  /** `YYYY-MM-DD`. */
  readonly retrieved: string;
  readonly sha256: string;
  readonly rowCount: number;
  readonly loadedAt: Date;
}

/** The keys of one chunk: every record's GeoNames (country, postcode key) and Japan Post postcode. */
export interface DatasetChunkKeys {
  readonly geonames: readonly { readonly country: string; readonly postcodeKey: string }[];
  readonly jpPost: readonly string[];
}

export interface DatasetChunkRows {
  /** The loaded versions; a dataset without one is off. */
  readonly versions: readonly DatasetVersionRow[];
  readonly geonames: readonly (GeonamesPlace & { readonly postcodeKey: string })[];
  readonly jpPost: readonly JpPostRecord[];
}

/** Default bound on the one lookup query per chunk (architecture §9; ticket M2-11 scope 5). */
export const DATASET_LOOKUP_TIMEOUT_MS = 5000;

export interface DatasetRepository {
  /** Every loaded dataset version. */
  versions(): Promise<DatasetVersionRow[]>;
  /**
   * One SQL statement for a whole chunk: the loaded versions plus every row matching the keys. It
   * runs in a savepoint with a local statement timeout, so a timeout or a missing table rolls back
   * to the savepoint and rejects, leaving the caller's transaction usable.
   */
  lookupChunk(keys: DatasetChunkKeys, timeoutMs?: number): Promise<DatasetChunkRows>;
}

interface VersionJson {
  id: string;
  dataset: string;
  source_url: string;
  retrieved: string;
  sha256: string;
  row_count: number;
  loaded_at: string;
}

interface GeonamesJson {
  dataset_version: string;
  country: string;
  postcode: string;
  postcode_key: string;
  place: string;
  admin1_name: string | null;
  admin1_code: string | null;
  admin2_name: string | null;
  admin2_code: string | null;
  admin3_name: string | null;
  admin3_code: string | null;
}

interface JpPostJson {
  dataset_version: string;
  postcode: string;
  prefecture_kanji: string;
  city_kanji: string;
  town_kanji: string;
  prefecture_roman: string;
  city_roman: string;
  town_roman: string;
}

const toVersion = (v: VersionJson): DatasetVersionRow => ({
  id: v.id,
  dataset: v.dataset,
  sourceUrl: v.source_url,
  retrieved: v.retrieved,
  sha256: v.sha256,
  rowCount: v.row_count,
  loadedAt: new Date(v.loaded_at),
});

export function datasetRepository(db: Executor): DatasetRepository {
  return {
    versions: async () =>
      db.select().from(datasetVersions).orderBy(datasetVersions.dataset, datasetVersions.id),

    lookupChunk: async (keys, timeoutMs = DATASET_LOOKUP_TIMEOUT_MS) => {
      if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
        throw new RangeError("dataset lookup timeout must be a positive integer (ms)");
      }
      const gn = JSON.stringify(
        keys.geonames.map((k) => ({ country: k.country, postcode_key: k.postcodeKey })),
      );
      const jp = JSON.stringify(keys.jpPost.map((postcode) => ({ postcode })));
      return db.transaction(async (sp) => {
        const prev = await sp.execute<{ prev: string }>(
          sql`select current_setting('statement_timeout') as prev, set_config('statement_timeout', ${String(timeoutMs)}, true)`,
        );
        const result = await sp.execute<{
          versions: VersionJson[];
          geonames: GeonamesJson[];
          jp: JpPostJson[];
        }>(sql`
          select
            (select coalesce(json_agg(v order by v.dataset, v.id), '[]'::json) from (
              select id, dataset, source_url, retrieved::text as retrieved, sha256, row_count,
                     loaded_at from dataset_versions) v) as versions,
            (select coalesce(json_agg(g), '[]'::json) from (
              select g.dataset_version, g.country, g.postcode, g.postcode_key, g.place,
                     g.admin1_name, g.admin1_code, g.admin2_name, g.admin2_code,
                     g.admin3_name, g.admin3_code
              from geonames_postal g
              join (select distinct country, postcode_key
                    from json_to_recordset(${gn}::json) as k(country text, postcode_key text)) k
                on g.country = k.country and g.postcode_key = k.postcode_key) g) as geonames,
            (select coalesce(json_agg(j), '[]'::json) from (
              select j.dataset_version, j.postcode, j.prefecture_kanji, j.city_kanji, j.town_kanji,
                     j.prefecture_roman, j.city_roman, j.town_roman
              from jp_post j
              join (select distinct postcode
                    from json_to_recordset(${jp}::json) as k(postcode text)) k
                on j.postcode = k.postcode) j) as jp`);
        await sp.execute(
          sql`select set_config('statement_timeout', ${prev.rows[0]?.prev ?? "0"}, true)`,
        );
        const row = result.rows[0];
        return {
          versions: (row?.versions ?? []).map(toVersion),
          geonames: (row?.geonames ?? []).map((g) => ({
            datasetVersion: g.dataset_version,
            country: g.country,
            postcode: g.postcode,
            postcodeKey: g.postcode_key,
            place: g.place,
            admin1Name: g.admin1_name,
            admin1Code: g.admin1_code,
            admin2Name: g.admin2_name,
            admin2Code: g.admin2_code,
            admin3Name: g.admin3_name,
            admin3Code: g.admin3_code,
          })),
          jpPost: (row?.jp ?? []).map((j) => ({
            datasetVersion: j.dataset_version,
            postcode: j.postcode,
            prefectureKanji: j.prefecture_kanji,
            cityKanji: j.city_kanji,
            townKanji: j.town_kanji,
            prefectureRoman: j.prefecture_roman,
            cityRoman: j.city_roman,
            townRoman: j.town_roman,
          })),
        };
      });
    },
  };
}

// ------------------------------------------------------------------------------------------------
// Seed-only writes

/** One GeoNames row as the seed inserts it (snake_case: it is sent as JSON to `json_to_recordset`). */
export interface GeonamesInsert {
  readonly country: string;
  readonly postcode: string;
  readonly postcode_key: string;
  readonly place: string;
  readonly admin1_name: string | null;
  readonly admin1_code: string | null;
  readonly admin2_name: string | null;
  readonly admin2_code: string | null;
  readonly admin3_name: string | null;
  readonly admin3_code: string | null;
}

export interface JpPostInsert {
  readonly postcode: string;
  readonly prefecture_kanji: string;
  readonly city_kanji: string;
  readonly town_kanji: string;
  readonly prefecture_roman: string;
  readonly city_roman: string;
  readonly town_roman: string;
}

export interface DatasetVersionInsert {
  readonly id: string;
  readonly dataset: DatasetId;
  readonly sourceUrl: string;
  readonly retrieved: string;
  readonly sha256: string;
}

export interface DatasetLoader {
  /** The loaded version with this sha256, if any (the seed is then a no-op). */
  findVersion(dataset: DatasetId, sha256: string): Promise<DatasetVersionRow | null>;
  /**
   * Empty the dataset's table and drop its older versions, then register `version` (row count 0).
   * Call inside the transaction that inserts the rows and calls `finish`.
   */
  begin(version: DatasetVersionInsert): Promise<void>;
  insertGeonames(versionId: string, rows: readonly GeonamesInsert[]): Promise<void>;
  insertJpPost(versionId: string, rows: readonly JpPostInsert[]): Promise<void>;
  /** Record the final row count. */
  finish(versionId: string, rowCount: number): Promise<void>;
  /** Rows per dataset table (seed output and tests). */
  counts(): Promise<{ geonamesPostal: number; jpPost: number; datasetVersions: number }>;
}

const TABLE_OF: Readonly<Record<DatasetId, string>> = {
  "geonames-postal": "geonames_postal",
  "japanpost-roman": "jp_post",
};

export function datasetLoader(db: Executor): DatasetLoader {
  return {
    findVersion: async (dataset, sha256) => {
      const rows = await db
        .select()
        .from(datasetVersions)
        .where(and(eq(datasetVersions.dataset, dataset), eq(datasetVersions.sha256, sha256)));
      return rows[0] ?? null;
    },

    begin: async (version) => {
      await db.execute(sql.raw(`truncate table ${TABLE_OF[version.dataset]}`));
      await db
        .delete(datasetVersions)
        .where(
          and(eq(datasetVersions.dataset, version.dataset), ne(datasetVersions.id, version.id)),
        );
      await db.insert(datasetVersions).values({ ...version, rowCount: 0 });
    },

    insertGeonames: async (versionId, rows) => {
      if (rows.length === 0) return;
      await db.execute(sql`
        insert into ${geonamesPostal} (country, postcode, postcode_key, place, admin1_name,
          admin1_code, admin2_name, admin2_code, admin3_name, admin3_code, dataset_version)
        select country, postcode, postcode_key, place, admin1_name, admin1_code, admin2_name,
               admin2_code, admin3_name, admin3_code, ${versionId}
        from json_to_recordset(${JSON.stringify(rows)}::json) as r(country text, postcode text,
          postcode_key text, place text, admin1_name text, admin1_code text, admin2_name text,
          admin2_code text, admin3_name text, admin3_code text)`);
    },

    insertJpPost: async (versionId, rows) => {
      if (rows.length === 0) return;
      await db.execute(sql`
        insert into ${jpPost} (postcode, prefecture_kanji, city_kanji, town_kanji,
          prefecture_roman, city_roman, town_roman, dataset_version)
        select postcode, prefecture_kanji, city_kanji, town_kanji, prefecture_roman, city_roman,
               town_roman, ${versionId}
        from json_to_recordset(${JSON.stringify(rows)}::json) as r(postcode text,
          prefecture_kanji text, city_kanji text, town_kanji text, prefecture_roman text,
          city_roman text, town_roman text)`);
    },

    finish: async (versionId, rowCount) => {
      await db.update(datasetVersions).set({ rowCount }).where(eq(datasetVersions.id, versionId));
    },

    counts: async () => {
      const r = await db.execute<{ g: string; j: string; v: string }>(sql`
        select (select count(*) from geonames_postal)::text as g,
               (select count(*) from jp_post)::text as j,
               (select count(*) from dataset_versions)::text as v`);
      const row = r.rows[0];
      return {
        geonamesPostal: Number(row?.g ?? 0),
        jpPost: Number(row?.j ?? 0),
        datasetVersions: Number(row?.v ?? 0),
      };
    },
  };
}
