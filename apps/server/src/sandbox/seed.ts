// The judge-sandbox seed (M3-09, `.kiro/specs/judge-sandboxes/`, ADR 0013): the synthetic demo set
// of M2-24 (`data/demo/`), written into a sandbox workspace through the product's own upload and
// mapping paths, so a judge can run the storyboard end to end.
//   contractors.csv               master list, mapping confirmed with the detected columns, pack
//                                 `cbpr-plus-generic@1.1.0`, form `structured`
//   payroll.pain.001.001.09.xml   payment file (its format fixes the mapping; core-minimal)
// Both are parsed and structured by the ordinary jobs, which the seed enqueues in the caller's
// transaction, and stop at `ready_for_review`. The files' sha256 are pinned: a changed file fails the
// seed instead of silently changing what every judge sees (same files, same pack versions).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { TargetForm } from "@4x35/core";
import type { Tx } from "@4x35/db";
import { previewTableInWorker } from "../ingest/parse-worker.js";
import { checkUpload, type IngestFormat, writeUpload } from "../ingest/upload.js";
import {
  columnKeys,
  detectColumns,
  findPack,
  storedMap,
  validateMap,
} from "../modules/ingest/mapping/index.js";
import { confirmMappingInTx } from "../modules/ingest/mapping/routes.js";

/** The repository root (`apps/server/{src,dist}/sandbox` → four levels up). */
const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
/** Where the demo set lives in a checkout and in the image (Dockerfile copies the two seed files). */
export const DEMO_DIR = join(REPO_ROOT, "data", "demo");

export interface SeedFile {
  readonly file: string;
  readonly format: IngestFormat;
  readonly sha256: string;
  readonly form: TargetForm;
  /** The pack a master list is mapped with; a payment file takes the format's own. */
  readonly pack?: { readonly id: string; readonly version: string };
  /** Records the file yields once parsed (the synthetic check compares them). */
  readonly records: number;
}

/** The seed: same files, same pack versions, every reset. */
export const SANDBOX_SEED: readonly SeedFile[] = [
  {
    file: "contractors.csv",
    format: "csv",
    sha256: "c8e1c782a6e099550563482566e291898ab827ec69bdd127448d4a3748e678ef",
    form: "structured",
    pack: { id: "cbpr-plus-generic", version: "1.1.0" },
    records: 500,
  },
  {
    file: "payroll.pain.001.001.09.xml",
    format: "pain001",
    sha256: "c88a4ea502f3db46b0b0a364869641bc3d82b99ac21d2d120d753a2c80aa63e5",
    form: "structured",
    records: 494,
  },
];

export class SeedError extends Error {
  override readonly name = "SeedError";
}

/** The bytes of one seed file, checked against its pinned sha256. */
export function seedBytes(f: SeedFile, dir: string = DEMO_DIR): Uint8Array {
  const bytes = new Uint8Array(readFileSync(join(dir, f.file)));
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== f.sha256) throw new SeedError(`sandbox seed: ${f.file} does not match its sha256`);
  return bytes;
}

/** A seed file read and checked before the transaction (the checks run in the parse worker). */
export interface PreparedSeedFile {
  readonly spec: SeedFile;
  readonly bytes: Uint8Array;
  readonly check: Awaited<ReturnType<typeof checkUpload>>;
  /** For a master list: the detected column assignments and their stored map. */
  readonly mapping?: {
    readonly columns: { column: number; role: Parameters<typeof storedMap>[0][number]["role"] }[];
    readonly columnMap: Record<string, string>;
  };
}

/** Reads and checks every seed file, and detects the master list's columns (outside any tx). */
export async function prepareSeed(dir: string = DEMO_DIR): Promise<PreparedSeedFile[]> {
  const out: PreparedSeedFile[] = [];
  for (const spec of SANDBOX_SEED) {
    const bytes = seedBytes(spec, dir);
    const check = await checkUpload({ bytes, format: spec.format });
    if (!check.verdict.ok) throw new SeedError(`sandbox seed: ${spec.file} failed its check`);
    if (spec.format !== "csv" && spec.format !== "xlsx") {
      out.push({ spec, bytes, check });
      continue;
    }
    const preview = await previewTableInWorker(bytes, spec.format);
    if (!preview.ok) throw new SeedError(`sandbox seed: ${spec.file} has no preview`);
    const columns = detectColumns(preview.headers, preview.rows).map((s) => ({
      column: s.column,
      role: s.role,
    }));
    const valid = validateMap(columns, preview.headers.length);
    if (!valid.ok) throw new SeedError(`sandbox seed: ${spec.file} mapping (${valid.reason})`);
    const columnMap = storedMap(columns, columnKeys(preview.headers), undefined);
    out.push({ spec, bytes, check, mapping: { columns, columnMap } });
  }
  return out;
}

/**
 * Writes the seed into `workspaceId` in `tx`: each upload with its audit event, the master list's
 * mapping confirmed, and every parse job enqueued (they run after commit). Returns the batch ids.
 */
export async function writeSeed(
  tx: Tx,
  workspaceId: string,
  ownerId: string,
  prepared: readonly PreparedSeedFile[],
): Promise<string[]> {
  const ids: string[] = [];
  for (const p of prepared) {
    const input = {
      workspaceId,
      userId: ownerId,
      bytes: p.bytes,
      form: p.spec.form,
      fileName: p.spec.file,
      format: p.spec.format,
      mapping: p.mapping ? ("review" as const) : ("auto" as const),
    };
    const up = await writeUpload(tx, input, p.check);
    if (!up.created || up.rejected) throw new SeedError(`sandbox seed: ${p.spec.file} not created`);
    if (p.mapping && p.spec.pack) {
      const pack = findPack(p.spec.pack.id, p.spec.pack.version);
      if (!pack) throw new SeedError(`sandbox seed: pack ${p.spec.pack.id} is not on disk`);
      const done = await confirmMappingInTx(tx, {
        workspaceId,
        batchId: up.batch.id,
        actor: { kind: "session", id: ownerId },
        pack,
        form: p.spec.form,
        columns: p.mapping.columns,
        columnMap: p.mapping.columnMap,
      });
      if (done.kind !== "ok") throw new SeedError(`sandbox seed: mapping not confirmed`);
    }
    ids.push(up.batch.id);
  }
  return ids;
}
