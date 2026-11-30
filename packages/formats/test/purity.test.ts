// Purity guard for `packages/formats` (M2-01, R14.1, ADR 0001): the codec's source imports no
// database, server framework or Node I/O module. Test files (`*.test.ts`, `test-support.ts`) may
// read fixtures and are skipped.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const FORBIDDEN =
  /from\s+["'](node:)?(fs|fs\/promises|net|http|https|child_process|worker_threads|dgram|tls)["']|from\s+["'](pg|drizzle-orm|pg-boss|hono|@hono\/[^"']+|@4x35\/db)["']/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return p.endsWith(".ts") && !p.endsWith(".test.ts") && !p.endsWith("test-support.ts")
      ? [p]
      : [];
  });
}

describe("packages/formats is pure", () => {
  it("no source file imports a DB, framework or I/O module", () => {
    const files = sources(SRC);
    expect(files.length).toBeGreaterThan(5);
    const offenders = files.filter((f) => FORBIDDEN.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("pain.001 (M2-03): only scan.ts loads the SAX parser and only xsd.ts loads xmllint-wasm", () => {
    const importers = (pkg: string) =>
      sources(SRC)
        .filter((f) => new RegExp(`from\\s+["']${pkg}["']`).test(readFileSync(f, "utf8")))
        .map((f) => f.slice(SRC.length));
    expect(importers("sax")).toEqual(["pain001/scan.ts"]);
    expect(importers("xmllint-wasm")).toEqual(["pain001/xsd.ts"]);
  });

  it("XLSX (M2-02): only sheet.ts loads SheetJS and only detect.ts loads zlib", () => {
    const importers = (pkg: string) =>
      sources(SRC)
        .filter((f) => new RegExp(`from\\s+["']${pkg}["']`).test(readFileSync(f, "utf8")))
        .map((f) => f.slice(SRC.length));
    expect(importers("xlsx")).toEqual(["xlsx/sheet.ts"]);
    expect(importers("node:zlib")).toEqual(["xlsx/detect.ts"]);
  });
});
