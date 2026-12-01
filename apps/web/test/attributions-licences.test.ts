import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { collect, permissive, render } from "../../../scripts/licences.mjs";

// M3-12 AC 3: `licences.json` lists every production dependency with a licence, and a dependency
// without an OSI or permissive licence fails the build (the web `build` script runs licences.mjs).
const ROOT = join(import.meta.dirname, "..", "..", "..");
const SCRIPT = join(ROOT, "scripts", "licences.mjs");

describe("licences.mjs: SPDX policy", () => {
  it("accepts permissive ids and expressions", () => {
    for (const ok of ["MIT", "Apache-2.0", "(MIT OR CC0-1.0)", "MIT AND ISC", "(GPL-3.0 OR MIT)"]) {
      expect(permissive(ok), ok).toBe(true);
    }
  });
  it("refuses copyleft, unknown, missing and exception licences", () => {
    for (const bad of [
      "GPL-3.0",
      "AGPL-3.0-only",
      "MIT AND GPL-2.0",
      "SEE LICENSE IN LICENSE.md",
      "UNLICENSED",
      "",
      undefined,
      "Apache-2.0 WITH LLVM-exception",
      "(MIT",
    ]) {
      expect(permissive(bad), String(bad)).toBe(false);
    }
  });
});

describe("licences.mjs: this repository", () => {
  const committed = JSON.parse(
    readFileSync(join(ROOT, "apps", "web", "src", "generated", "licences.json"), "utf8"),
  ) as { packages: { name: string; version: string; licence: string }[] };

  it("every production dependency of package-lock.json is listed with an allowed licence", () => {
    const lock = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8")) as {
      packages: Record<string, { dev?: boolean; link?: boolean }>;
    };
    const prod = Object.entries(lock.packages).filter(
      ([p, e]) => p.includes("node_modules/") && !e.dev && !e.link,
    );
    const listed = new Set(committed.packages.map((p) => p.name));
    for (const [path] of prod) {
      expect(listed.has(path.slice(path.lastIndexOf("node_modules/") + 13)), path).toBe(true);
    }
    for (const p of committed.packages) expect(permissive(p.licence), p.name).toBe(true);
  });

  it("the committed file is what a fresh run writes", () => {
    const { packages, problems } = collect(ROOT);
    expect(problems).toEqual([]);
    expect(render(packages)).toBe(
      readFileSync(join(ROOT, "apps", "web", "src", "generated", "licences.json"), "utf8"),
    );
  });
});

describe("licences.mjs: a planted non-permissive dependency fails", () => {
  const dir = mkdtempSync(join(tmpdir(), "licences-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const pkg = (name: string, license?: string) => {
    mkdirSync(join(dir, "node_modules", name), { recursive: true });
    writeFileSync(
      join(dir, "node_modules", name, "package.json"),
      JSON.stringify({ name, version: "1.0.0", ...(license ? { license } : {}) }),
    );
  };
  writeFileSync(
    join(dir, "package-lock.json"),
    JSON.stringify({
      packages: {
        "": {},
        "node_modules/ok": { version: "1.0.0" },
        "node_modules/copyleft": { version: "1.0.0" },
        "node_modules/nolicence": { version: "1.0.0" },
        "node_modules/devonly": { version: "1.0.0", dev: true },
      },
    }),
  );
  pkg("ok", "MIT");
  pkg("copyleft", "GPL-3.0-only");
  pkg("nolicence");
  pkg("devonly", "GPL-3.0-only");

  it("names each offending production package and ignores dev dependencies", () => {
    const { problems } = collect(dir);
    expect(problems).toEqual([
      'copyleft@1.0.0: licence "GPL-3.0-only" is not on the allow-list',
      "nolicence@1.0.0: no licence field",
    ]);
  });

  it("exits 1 in both write and --check mode", () => {
    for (const args of [[], ["--check"]]) {
      const r = spawnSync(process.execPath, [SCRIPT, "--root", dir, ...args], { encoding: "utf8" });
      expect(r.status, args.join(" ")).toBe(1);
      expect(r.stderr).toMatch(/copyleft@1\.0\.0/);
    }
  });
});
