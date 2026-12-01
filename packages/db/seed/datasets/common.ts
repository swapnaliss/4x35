/**
 * Shared by the dataset seeds (M2-11): where a source comes from, its sha256 and version id, a small
 * zip reader and the idempotent load frame. Run with Node's type stripping
 * (`node packages/db/seed/datasets/cli.ts`, `make seed-datasets`); no new dependency.
 *
 * Pin policy (BL-01 7130372815): GeoNames regenerates allCountries.zip every day and Japan Post
 * updates monthly, so a fresh download rarely matches the M0-08 pin in `data/sources.json`. The seed
 * never fails on that: it logs the difference, and the version identity is the actual sha256
 * recorded in `dataset_versions` (the reviewed record of what was loaded). It never rewrites
 * `data/sources.json` (M2-24 builds its committed extracts against those pins).
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createInflateRaw } from "node:zlib";
import {
  type Database,
  type DatasetLoader,
  type DatasetVersionInsert,
  datasetLoader,
  withTx,
} from "@4x35/db";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
export const DOWNLOAD_TIMEOUT_MS = 120_000;
/** Rows per INSERT (sent as one JSON parameter). */
export const BATCH = 5000;

export type Log = (line: string) => void;

export interface SourceSpec {
  readonly id: "geonames-postal" | "japanpost-roman";
  readonly url: string;
  readonly file: string;
  /** The M0-08 pin. */
  readonly sha256: string;
  readonly retrieved: string;
}

export async function readSource(id: SourceSpec["id"]): Promise<SourceSpec> {
  const all = JSON.parse(await readFile(join(ROOT, "data/sources.json"), "utf8")) as unknown;
  if (!Array.isArray(all)) throw new Error("data/sources.json: expected an array");
  const s = all.find((x: { id?: unknown }) => x.id === id) as Partial<SourceSpec> | undefined;
  if (!s?.url || !s.file || !s.sha256 || !s.retrieved) {
    throw new Error(`data/sources.json: ${id} needs url, file, sha256 and retrieved`);
  }
  return { id, url: s.url, file: s.file, sha256: s.sha256, retrieved: s.retrieved };
}

export const sha256Of = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

const today = (): string => new Date().toISOString().slice(0, 10);

/** The file to load, its sha256 and retrieval date, and where it came from. */
export interface Obtained {
  readonly bytes: Buffer;
  readonly sha256: string;
  readonly retrieved: string;
  readonly sourceUrl: string;
  readonly origin: string;
}

/**
 * `data/raw/<file>` when present (unless `fresh`), else a download from the publisher URL (into
 * `data/raw/`, or into `tmpDir` when `fresh`, so a cached pinned file is never overwritten).
 */
export async function obtain(
  spec: SourceSpec,
  opts: { fresh: boolean; tmpDir: string },
  log: Log,
): Promise<Obtained> {
  const cached = join(ROOT, "data/raw", spec.file);
  let bytes: Buffer;
  let retrieved: string;
  let origin: string;
  if (!opts.fresh && existsSync(cached)) {
    bytes = await readFile(cached);
    const sha = sha256Of(bytes);
    retrieved =
      sha === spec.sha256 ? spec.retrieved : (await stat(cached)).mtime.toISOString().slice(0, 10);
    origin = `data/raw/${spec.file}`;
  } else {
    const dir = opts.fresh ? opts.tmpDir : join(ROOT, "data/raw");
    await mkdir(dir, { recursive: true });
    log(`${spec.id}: downloading ${spec.url}`);
    const res = await fetch(spec.url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`${spec.id}: download failed with HTTP ${res.status}`);
    bytes = Buffer.from(await res.arrayBuffer());
    const dest = join(dir, spec.file);
    await writeFile(`${dest}.part`, bytes);
    await rename(`${dest}.part`, dest);
    retrieved = today();
    origin = `download (${bytes.length} bytes)`;
  }
  const sha256 = sha256Of(bytes);
  if (sha256 !== spec.sha256) {
    log(
      `${spec.id}: sha256 ${sha256} is not the M0-08 pin ${spec.sha256} (the publisher regenerates the file); recorded in dataset_versions`,
    );
  }
  return { bytes, sha256, retrieved, sourceUrl: spec.url, origin };
}

/** A committed extract (tests and `--from-fixtures`): plain text, cited as an extract of the URL. */
export async function obtainFixture(spec: SourceSpec, path: string): Promise<Obtained> {
  const bytes = await readFile(join(ROOT, path));
  return {
    bytes,
    sha256: sha256Of(bytes),
    retrieved: spec.retrieved,
    sourceUrl: `${path} (extract of ${spec.url})`,
    origin: path,
  };
}

/** Upper bound on an inflated entry (allCountries.txt is 144 MB): a zip-bomb guard. */
const MAX_ENTRY_BYTES = 1024 * 1024 * 1024;

/**
 * The bytes of the single data entry of a zip archive (`.txt` / `.csv`), streamed through
 * `inflateRaw`. Reads the central directory, so a data descriptor in the local header is fine.
 */
export function zipEntry(zip: Buffer, suffix: RegExp): AsyncIterable<Uint8Array> {
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65_535); i -= 1) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("zip: end of central directory not found");
  const entries = zip.readUInt16LE(eocd + 10);
  let at = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < entries; n += 1) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error("zip: bad central directory entry");
    const method = zip.readUInt16LE(at + 10);
    const compressed = zip.readUInt32LE(at + 20);
    const size = zip.readUInt32LE(at + 24);
    const nameLen = zip.readUInt16LE(at + 28);
    const extraLen = zip.readUInt16LE(at + 30);
    const commentLen = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLen);
    at += 46 + nameLen + extraLen + commentLen;
    if (!suffix.test(name)) continue;
    if (size > MAX_ENTRY_BYTES) throw new Error(`zip: ${name} is larger than the guard`);
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error("zip: bad local header");
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + compressed);
    if (method === 0) return Readable.from([data]);
    if (method !== 8) throw new Error(`zip: ${name} uses unsupported method ${method}`);
    return Readable.from([data]).pipe(createInflateRaw());
  }
  throw new Error(`zip: no entry matching ${suffix}`);
}

export interface LoadResult {
  readonly dataset: SourceSpec["id"];
  readonly status: "loaded" | "unchanged";
  readonly versionId: string;
  readonly rows: number;
  readonly skipped: number;
  readonly excluded: number;
  readonly ms: number;
}

export const versionIdOf = (dataset: string, retrieved: string, sha256: string): string =>
  `${dataset}@${retrieved}.${sha256.slice(0, 12)}`;

/**
 * The idempotent frame: a no-op when the (dataset, sha256) version is loaded; otherwise one
 * transaction that empties the table, registers the version, inserts the rows and records the count.
 */
export async function loadVersion(
  db: Database,
  dataset: SourceSpec["id"],
  source: Obtained,
  insertRows: (
    loader: DatasetLoader,
    versionId: string,
  ) => Promise<{ rows: number; skipped: number; excluded: number }>,
): Promise<LoadResult> {
  const t0 = performance.now();
  const existing = await datasetLoader(db).findVersion(dataset, source.sha256);
  if (existing) {
    return {
      dataset,
      status: "unchanged",
      versionId: existing.id,
      rows: existing.rowCount,
      skipped: 0,
      excluded: 0,
      ms: performance.now() - t0,
    };
  }
  const version: DatasetVersionInsert = {
    id: versionIdOf(dataset, source.retrieved, source.sha256),
    dataset,
    sourceUrl: source.sourceUrl,
    retrieved: source.retrieved,
    sha256: source.sha256,
  };
  const counts = await withTx(db, async (tx) => {
    const loader = datasetLoader(tx);
    await loader.begin(version);
    const c = await insertRows(loader, version.id);
    await loader.finish(version.id, c.rows);
    return c;
  });
  return {
    dataset,
    status: "loaded",
    versionId: version.id,
    ...counts,
    ms: performance.now() - t0,
  };
}
