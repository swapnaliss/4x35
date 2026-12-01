/** Drizzle schema, migrations and the workspace-scoped repository layer. */
export const WORKSPACE = "@4x35/db";

export {
  createDb,
  createPool,
  type Database,
  DEFAULT_POOL_MAX,
  DEFAULT_STATEMENT_TIMEOUT_MS,
  databaseUrl,
  type PoolOptions,
  type Schema,
  type Tx,
  withTx,
} from "./client.js";
export * from "./mappers/index.js";
export { journal, MIGRATIONS_FOLDER, runMigrations } from "./migrate.js";
export * from "./repo/index.js";
export {
  DATASET_LOOKUP_TIMEOUT_MS,
  type DatasetChunkKeys,
  type DatasetChunkRows,
  type DatasetLoader,
  type DatasetRepository,
  type DatasetVersionInsert,
  type DatasetVersionRow,
  datasetLoader,
  datasetRepository,
  type GeonamesInsert,
  type JpPostInsert,
} from "./repos/datasets.js";
export { seed } from "./seed.js";
export { decodeLines, detectEncoding, parseCsvLine } from "./seed/datasets.js";
