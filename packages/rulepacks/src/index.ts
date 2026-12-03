/**
 * Rule pack loader: reads `packs/<id>/<version>.json`, validates it with the schema, resolves
 * `extends`, and rejects a pack that is not sound, each fault with its own error code.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type EvaluablePack, type ResolvedRule, VOCABULARY } from "@4x35/core";
import type { z } from "zod";
import { type Pack, type PackSource, packRefSchema, packSchema } from "../schema.js";

export const WORKSPACE = "@4x35/rulepacks";
export * from "../schema.js";

export const PACK_ERROR_CODES = [
  "pack.not_found",
  "pack.json_invalid",
  "pack.schema_invalid",
  "pack.identity_mismatch",
  "pack.unknown_check",
  "pack.params_invalid",
  "pack.sources_missing",
  "pack.rule_source_missing",
  "pack.rule_source_unresolved",
  "pack.effective_from_invalid",
  "pack.stated_date_status_missing",
  "pack.extends_cycle",
] as const;
export type PackErrorCode = (typeof PACK_ERROR_CODES)[number];

export class PackError extends Error {
  override readonly name = "PackError";
  constructor(
    readonly code: PackErrorCode,
    readonly pack: string,
    readonly detail: string,
  ) {
    super(`${code}: ${pack}: ${detail}`);
  }
}

export interface PackRef {
  readonly id: string;
  readonly version: string;
}

/** A pack after `extends` resolution: the pack's own metadata, its ancestors' rules and sources. */
export interface ResolvedPack extends EvaluablePack {
  readonly title: string;
  readonly extends?: string;
  readonly effective_from: Pack["effective_from"];
  readonly stated_dates: Pack["stated_dates"];
  /** Own sources first, then each ancestor's. */
  readonly sources: readonly PackSource[];
  /** `<id>@<version>` from this pack up to its root ancestor. */
  readonly chain: readonly string[];
}

export const refString = (r: PackRef) => `${r.id}@${r.version}`;

export function parseRef(ref: string): PackRef {
  if (!packRefSchema.safeParse(ref).success) {
    throw new PackError("pack.schema_invalid", ref, "not <id>@<semver>");
  }
  const at = ref.lastIndexOf("@");
  return { id: ref.slice(0, at), version: ref.slice(at + 1) };
}

/** Map a schema failure to the most specific code (AC 4: distinct errors). */
function codeFor(issue: z.core.$ZodIssue): PackErrorCode {
  const [top, , leaf] = issue.path;
  if (top === "effective_from") return "pack.effective_from_invalid";
  if (top === "stated_dates" && leaf === "status") return "pack.stated_date_status_missing";
  if (top === "sources" && issue.path.length === 1) return "pack.sources_missing";
  if (top === "rules" && leaf === "sourceRef") return "pack.rule_source_missing";
  if (top === "rules" && leaf === "check") return "pack.unknown_check";
  return "pack.schema_invalid";
}

/** Validate one pack's JSON (no `extends` resolution). `label` names it in errors. */
export function parsePack(json: unknown, label: string): Pack {
  const result = packSchema.safeParse(json);
  if (!result.success) {
    const issues = [...result.error.issues];
    // Report the most specific fault: a schema-wide fault only when nothing narrower applies.
    const ranked = issues.map((i) => ({ i, code: codeFor(i) }));
    const pick = ranked.find((r) => r.code !== "pack.schema_invalid") ?? ranked[0];
    const path = pick?.i.path.join(".") ?? "";
    throw new PackError(
      pick?.code ?? "pack.schema_invalid",
      label,
      `${path}: ${pick?.i.message ?? ""}`,
    );
  }
  const pack = result.data;
  if (Object.keys(pack.messageVersions).length === 0) {
    throw new PackError("pack.schema_invalid", label, "messageVersions: declares no version");
  }
  pack.rules.forEach((rule, i) => {
    const params = VOCABULARY[rule.check].params.safeParse(rule.params);
    if (!params.success) {
      throw new PackError(
        "pack.params_invalid",
        label,
        `rules.${i} (${rule.id}): ${params.error.issues[0]?.message ?? ""}`,
      );
    }
  });
  return pack;
}

export type PackReader = (ref: PackRef) => unknown;

/**
 * Resolve a pack and its `extends` chain with a reader (the file system, or a map in tests).
 * Rules: ancestors' first; a rule with an ancestor's id replaces it in place.
 */
export function resolvePack(ref: PackRef, read: PackReader): ResolvedPack {
  const chain: Pack[] = [];
  const seen: string[] = [];
  let next: PackRef | undefined = ref;
  while (next !== undefined) {
    const key = refString(next);
    if (seen.includes(key)) {
      throw new PackError("pack.extends_cycle", refString(ref), [...seen, key].join(" -> "));
    }
    seen.push(key);
    const pack = parsePack(read(next), key);
    if (pack.id !== next.id || pack.version !== next.version) {
      throw new PackError(
        "pack.identity_mismatch",
        key,
        `file declares ${pack.id}@${pack.version}`,
      );
    }
    chain.push(pack);
    next = pack.extends === undefined ? undefined : parseRef(pack.extends);
  }

  const own = chain[0];
  if (own === undefined) throw new PackError("pack.not_found", refString(ref), "empty chain");
  const sources = chain.flatMap((p) => p.sources);
  const sourceIds = new Set(sources.map((s) => s.id));

  const rules: ResolvedRule[] = [];
  for (const pack of [...chain].reverse()) {
    const origin = refString(pack);
    for (const r of pack.rules) {
      const sourceId = r.sourceRef.split("#")[0] ?? "";
      if (!sourceIds.has(sourceId)) {
        throw new PackError("pack.rule_source_unresolved", origin, `rule ${r.id}: ${r.sourceRef}`);
      }
      const resolved: ResolvedRule = {
        id: r.id,
        check: r.check,
        params: r.params,
        parties: r.parties,
        ...(r.when === undefined ? {} : { when: r.when }),
        severity: r.severity,
        sourceRef: r.sourceRef,
        note: r.note,
        origin,
      };
      const at = rules.findIndex((x) => x.id === r.id);
      if (at >= 0) rules[at] = resolved;
      else rules.push(resolved);
    }
  }
  for (const d of own.stated_dates) {
    if (!sourceIds.has(d.sourceRef.split("#")[0] ?? "")) {
      throw new PackError("pack.rule_source_unresolved", refString(own), `stated date ${d.date}`);
    }
  }

  return Object.freeze({
    id: own.id,
    version: own.version,
    title: own.title,
    ...(own.extends === undefined ? {} : { extends: own.extends }),
    effective_from: own.effective_from,
    stated_dates: own.stated_dates,
    messageVersions: own.messageVersions,
    charset: own.charset,
    sources,
    rules: Object.freeze(rules),
    chain: Object.freeze(chain.map(refString)),
  });
}

/**
 * The package root (works from `src/` under vitest and from `dist/src/` when built). Inside a bundle
 * with no `package.json` above it (the MCP server copied on its own), there is no package root: the
 * module's own directory is used instead, so loading the module never throws. Such a caller passes its
 * own `packsDir` (BL-01 7311504602).
 */
function packageRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  let dir = here;
  while (!existsSync(join(dir, "package.json"))) {
    const up = dirname(dir);
    if (up === dir) return here;
    dir = up;
  }
  return dir;
}

export const PACKS_DIR = join(packageRoot(), "packs");

/** Reads `packs/<id>/<version>.json`. */
export function fileReader(packsDir: string = PACKS_DIR): PackReader {
  return (ref) => {
    const file = join(packsDir, ref.id, `${ref.version}.json`);
    if (!/^[a-z0-9_-]+$/.test(ref.id) || !existsSync(file)) {
      throw new PackError("pack.not_found", refString(ref), file);
    }
    try {
      return JSON.parse(readFileSync(file, "utf8")) as unknown;
    } catch (e) {
      throw new PackError("pack.json_invalid", refString(ref), (e as Error).message);
    }
  };
}

export function loadPack(ref: PackRef | string, packsDir: string = PACKS_DIR): ResolvedPack {
  return resolvePack(typeof ref === "string" ? parseRef(ref) : ref, fileReader(packsDir));
}

/** Every `packs/<id>/<version>.json`, sorted. */
export function listPacks(packsDir: string = PACKS_DIR): PackRef[] {
  if (!existsSync(packsDir)) return [];
  return readdirSync(packsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) =>
      readdirSync(join(packsDir, d.name))
        .filter((f) => f.endsWith(".json"))
        .map((f) => ({ id: d.name, version: f.slice(0, -".json".length) })),
    )
    .sort((a, b) => refString(a).localeCompare(refString(b)));
}

const SEMVER_PARTS = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/;

/** Semver precedence for release versions; a pre-release sorts before its release. */
export function compareVersions(a: string, b: string): number {
  const pa = SEMVER_PARTS.exec(a);
  const pb = SEMVER_PARTS.exec(b);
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

/**
 * The highest version of each pack id among `refs`, sorted by `<id>@<version>` (BL-01 7301083196).
 * Pickers offer only these; an older version on disk still loads when it is asked for by version.
 */
export function latestOf(refs: readonly PackRef[]): PackRef[] {
  const best = new Map<string, PackRef>();
  for (const r of refs) {
    const seen = best.get(r.id);
    if (seen === undefined || compareVersions(r.version, seen.version) > 0) best.set(r.id, r);
  }
  return [...best.values()].sort((a, b) => refString(a).localeCompare(refString(b)));
}

/**
 * Pack ids whose offered version is held below the latest on disk (BL-01 7312310331, 7312311468).
 * `cbpr-plus-generic@1.2.0` and `nordea@1.2.0` are published, but the measured claims, the sandbox
 * seed and the storyboard reference 1.1.0, so the pickers keep offering 1.1.0 until the owner
 * repoints them. Repointing is deleting an entry here; a newer version still loads by name.
 */
export const OFFERED_VERSIONS: Readonly<Record<string, string>> = Object.freeze({
  "cbpr-plus-generic": "1.1.0",
  nordea: "1.1.0",
});

/**
 * What a picker offers for each pack id among `refs`: the pinned version in `pins` when it is among
 * `refs`, otherwise the highest version (`latestOf`). Sorted by `<id>@<version>`.
 */
export function offeredOf(
  refs: readonly PackRef[],
  pins: Readonly<Record<string, string>> = OFFERED_VERSIONS,
): PackRef[] {
  return latestOf(refs).map((latest) => {
    const pin = pins[latest.id];
    return (
      (pin !== undefined && refs.find((r) => r.id === latest.id && r.version === pin)) || latest
    );
  });
}

/** `listPacks`, keeping only the highest version of each pack id. */
export function latestPacks(packsDir: string = PACKS_DIR): PackRef[] {
  return latestOf(listPacks(packsDir));
}
