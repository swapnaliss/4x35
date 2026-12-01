/**
 * The bundled rule packs (M3-02, ADR 0019): `dist/packs/<id>/<version>.json`, copied from
 * `packages/rulepacks/packs/` at build time by `scripts/bundle-packs.ts`. The server reads only this
 * directory, so it needs no network and no database.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  listPacks,
  loadPack,
  PackError,
  type PackRef,
  type ResolvedPack,
  refString,
} from "@4x35/rulepacks";
import { ToolError } from "./tools/errors.js";

/** `dist/packs` next to the running bundle (`dist/server.js`), or `<package>/dist/packs` from `src/`. */
export function defaultPacksDir(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(join(dir, "packs")) && existsSync(join(dir, "server.js"))) {
      return join(dir, "packs");
    }
    if (existsSync(join(dir, "package.json"))) return join(dir, "dist", "packs");
    const up = dirname(dir);
    if (up === dir) throw new Error("4x35-mcp: bundled packs directory not found");
    dir = up;
  }
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/;

/** Semver precedence for release versions; a pre-release sorts before its release. */
export function compareVersions(a: string, b: string): number {
  const pa = SEMVER.exec(a);
  const pb = SEMVER.exec(b);
  if (!pa || !pb) return a < b ? -1 : a > b ? 1 : 0;
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return d;
  }
  const ra = pa[4];
  const rb = pb[4];
  if (ra === rb) return 0;
  if (ra === undefined) return 1;
  if (rb === undefined) return -1;
  return ra < rb ? -1 : 1;
}

export interface PackStore {
  readonly dir: string;
  /** Every bundled pack ref, sorted by `<id>@<version>`. */
  readonly refs: () => PackRef[];
  /** `<id>` (the highest bundled version) or `<id>@<version>`; throws `ToolError` `pack.not_found`. */
  readonly resolve: (packId: string) => ResolvedPack;
}

/** Resolved packs are cached per ref: the files are read-only for the life of the process. */
export function packStore(dir: string = defaultPacksDir()): PackStore {
  const cache = new Map<string, ResolvedPack>();
  const refs = () => listPacks(dir);
  const resolve = (packId: string): ResolvedPack => {
    const at = packId.lastIndexOf("@");
    const id = at > 0 ? packId.slice(0, at) : packId;
    let version = at > 0 ? packId.slice(at + 1) : undefined;
    if (version === undefined) {
      const versions = refs()
        .filter((r) => r.id === id)
        .map((r) => r.version)
        .sort(compareVersions);
      version = versions[versions.length - 1];
    }
    if (version === undefined) {
      throw new ToolError("pack.not_found", `No bundled pack has the id "${id}".`);
    }
    const key = refString({ id, version });
    const hit = cache.get(key);
    if (hit) return hit;
    try {
      const pack = loadPack({ id, version }, dir);
      cache.set(key, pack);
      return pack;
    } catch (e) {
      if (e instanceof PackError && e.code === "pack.not_found") {
        throw new ToolError("pack.not_found", `No bundled pack is ${key}.`);
      }
      throw e;
    }
  };
  return { dir, refs, resolve };
}
