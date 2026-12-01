import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DATA_DISTRIBUTIONS,
  DATA_LICENCES,
  DATA_SOURCES,
  DATA_USES,
  findDataSource,
} from "../src/index.js";

// P-ATTR-1 (M3-12, `.kiro/specs/privacy-attribution/`): every dataset id referenced by the seed
// scripts and the bundled rule packs is in the registry and in NOTICE. The third leg, "rendered on
// /attributions", is `apps/web/e2e/public-pages.spec.ts` (every registry entry on the page) with
// `apps/server/test/legal.test.ts` (the endpoint the page reads returns this registry).
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), "utf8");

interface SeedSource {
  id: string;
  url: string;
  licence: string;
  licence_url: string;
  retrieved: string;
}
interface PackSource {
  id: string;
  evidence: string;
}

/** Ids in the seed manifest `data/sources.json` (what `scripts/data/fetch-lib.sh` fetches). */
function seedManifestIds(): string[] {
  return (JSON.parse(read("data", "sources.json")) as SeedSource[]).map((s) => s.id);
}

/** Ids the seed scripts name: `fetch_source <id>` (shell) and `const ID = "<id>"` (Node). */
function seedScriptIds(): string[] {
  const dir = join(ROOT, "scripts", "data");
  const ids: string[] = [];
  for (const f of readdirSync(dir).sort()) {
    const text = readFileSync(join(dir, f), "utf8");
    if (f.endsWith(".sh")) {
      for (const m of text.matchAll(/^\s*fetch_source\s+([a-z0-9-]+)\s*$/gm)) ids.push(m[1] ?? "");
    } else if (f.endsWith(".mjs")) {
      for (const m of text.matchAll(/\bconst ID = "([a-z0-9-]+)"/g)) ids.push(m[1] ?? "");
    }
  }
  return ids;
}

/**
 * Sources of every bundled rule pack that are datasets. A pack source evidenced in
 * `docs/evidence/sources.json` is a public guide (rules encoded, no text copied) unless the registry
 * names it; any other source is a dataset and must be registered.
 */
function packDatasetIds(): string[] {
  const dir = join(ROOT, "packages", "rulepacks", "packs");
  const ids: string[] = [];
  for (const pack of readdirSync(dir).sort()) {
    for (const f of readdirSync(join(dir, pack)).filter((n) => n.endsWith(".json"))) {
      const sources = (
        JSON.parse(readFileSync(join(dir, pack, f), "utf8")) as {
          sources?: PackSource[];
        }
      ).sources;
      for (const s of sources ?? []) {
        const guide = s.evidence.startsWith("docs/evidence/sources.json#");
        if (!guide || findDataSource(s.id)) ids.push(s.id);
      }
    }
  }
  return ids;
}

/** The ids NOTICE names with `[id: <id>]`. */
function noticeIds(notice: string): string[] {
  return [...notice.matchAll(/\[id: ([a-z0-9-]+)\]/g)].map((m) => m[1] ?? "");
}

describe("data-source registry", () => {
  it("has unique ids and aliases, https URLs and known licences, distributions and uses", () => {
    const names = DATA_SOURCES.flatMap((s) => [s.id, ...s.aliases]);
    expect(new Set(names).size).toBe(names.length);
    for (const s of DATA_SOURCES) {
      expect(s.url, s.id).toMatch(/^https:\/\//);
      expect(s.licenceUrl, s.id).toMatch(/^https:\/\//);
      expect(DATA_LICENCES).toContain(s.licence);
      expect(DATA_DISTRIBUTIONS).toContain(s.distribution);
      expect(s.retrieved, s.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(s.usedBy.length, s.id).toBeGreaterThan(0);
      for (const u of s.usedBy) expect(DATA_USES).toContain(u);
      expect(findDataSource(s.id)).toBe(s);
      for (const a of s.aliases) expect(findDataSource(a)).toBe(s);
    }
    expect(findDataSource("not-a-dataset")).toBeUndefined();
  });

  it("matches the seed manifest's licence URL, licence and retrieval date for seeded data", () => {
    for (const seed of JSON.parse(read("data", "sources.json")) as SeedSource[]) {
      const s = findDataSource(seed.id);
      expect(s, seed.id).toBeDefined();
      expect(s?.licenceUrl, seed.id).toBe(seed.licence_url);
      expect(s?.retrieved, seed.id).toBe(seed.retrieved);
      expect(s?.licence === "CC-BY-4.0", seed.id).toBe(seed.licence === "CC-BY-4.0");
    }
  });
});

describe("P-ATTR-1: every referenced dataset is registered and in NOTICE", () => {
  const notice = read("NOTICE");
  const referenced = [
    ...seedManifestIds(),
    ...seedScriptIds(),
    ...packDatasetIds(),
    // The build fetches the ISO 20022 schemas pinned in this lock file (scripts/fetch-xsd.sh).
    ...(existsSync(join(ROOT, "schemas", "xsd.lock.json")) ? ["iso20022-xsd"] : []),
  ];

  it("finds the references it is meant to check", () => {
    expect(seedManifestIds()).toEqual(
      expect.arrayContaining(["geonames-postal", "japanpost-roman", "japanpost-kana"]),
    );
    expect(seedScriptIds()).toEqual(
      expect.arrayContaining(["geonames-postal", "japanpost-kana", "chromium-i18n"]),
    );
    expect(packDatasetIds()).toContain("geonames-postal-codes");
  });

  it("every dataset snapshot bundled in a package names a registered source and licence", () => {
    const bundled: { file: string; source: string; licence: string }[] = [];
    const pkgs = join(ROOT, "packages");
    for (const pkg of readdirSync(pkgs)) {
      const data = join(pkgs, pkg, "data");
      if (!existsSync(data)) continue;
      for (const dir of readdirSync(data)) {
        if (!existsSync(join(data, dir)) || dir.includes(".")) continue;
        for (const f of readdirSync(join(data, dir)).filter((n) => n.endsWith(".json"))) {
          const j = JSON.parse(readFileSync(join(data, dir, f), "utf8")) as {
            source?: string;
            licence?: string;
          };
          bundled.push({
            file: `${pkg}/data/${dir}/${f}`,
            source: j.source ?? "",
            licence: j.licence ?? "",
          });
        }
      }
    }
    expect(bundled.map((b) => b.file)).toContain("core/data/chromium-i18n/countries.json");
    for (const b of bundled) {
      const s = DATA_SOURCES.find((d) => b.source.startsWith(d.url));
      expect(s, `${b.file} (${b.source}) is not in the registry`).toBeDefined();
      expect(s?.licence, b.file).toBe(b.licence);
    }
  });

  it("every referenced id resolves in the registry", () => {
    expect(referenced.filter((id) => findDataSource(id) === undefined)).toEqual([]);
  });

  it("NOTICE names every registry id, and nothing else", () => {
    const named = noticeIds(notice);
    expect(DATA_SOURCES.map((s) => s.id).filter((id) => !named.includes(id))).toEqual([]);
    expect(named.filter((id) => !findDataSource(id))).toEqual([]);
  });

  it("NOTICE states each source's licence (CC-BY 4.0 data says so)", () => {
    for (const s of DATA_SOURCES.filter((d) => d.licence === "CC-BY-4.0")) {
      const entry = notice.slice(notice.indexOf(`[id: ${s.id}]`)).split("\n- ")[0] ?? "";
      expect(entry, s.id).toMatch(/CC-BY 4\.0/);
    }
  });

  it("catches a planted gap: an unregistered seed id and a NOTICE without an id", () => {
    expect(findDataSource("openaddresses-eu")).toBeUndefined();
    const gutted = notice.replace("[id: geonames-postal]", "");
    expect(noticeIds(gutted)).not.toContain("geonames-postal");
  });
});
