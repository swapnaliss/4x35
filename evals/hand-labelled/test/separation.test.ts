/**
 * AC 4: no candidate template is shared with the M2-24 synthetic generator, and no drafting script
 * imports `packages/synth`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TEMPLATES } from "../scripts/templates.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SYNTH = join(ROOT, "packages/synth/templates");
const SCRIPTS = fileURLToPath(new URL("../scripts/", import.meta.url));

function sharedPatterns(patterns: readonly string[], synthSources: readonly string[]): string[] {
  return patterns.filter((p) => synthSources.some((src) => src.includes(p)));
}

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? tsFiles(join(dir, e.name))
      : e.name.endsWith(".ts")
        ? [join(dir, e.name)]
        : [],
  );
}

const synthFiles = existsSync(SYNTH) ? readdirSync(SYNTH).filter((f) => f.endsWith(".ts")) : [];

describe("template separation (AC 4)", () => {
  it.skipIf(synthFiles.length === 0)(
    "no template string of templates.ts appears in packages/synth/templates/*.ts",
    () => {
      const sources = synthFiles.map((f) => readFileSync(join(SYNTH, f), "utf8"));
      expect(
        sharedPatterns(
          TEMPLATES.map((t) => t.pattern),
          sources,
        ),
      ).toEqual([]);
    },
  );

  it("the separation check detects a shared template string", () => {
    const pattern = (TEMPLATES[0] as { pattern: string }).pattern;
    expect(sharedPatterns([pattern], [`export const x = ${JSON.stringify(pattern)};`])).toEqual([
      pattern,
    ]);
    expect(sharedPatterns([pattern], ["export const x = '{street} {no}';"])).toEqual([]);
  });

  it("no script under evals/hand-labelled/scripts imports packages/synth", () => {
    for (const file of tsFiles(SCRIPTS)) {
      const src = readFileSync(file, "utf8");
      const specifiers = [...src.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/gu)].map(
        (m) => m[1] ?? "",
      );
      expect(
        specifiers.filter((s) => /packages\/synth|@4x35\/synth/u.test(s)),
        file,
      ).toEqual([]);
    }
  });

  it("templates have unique ids, and no pattern repeats within a country", () => {
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
    expect(new Set(TEMPLATES.map((t) => `${t.cc} ${t.pattern}`)).size).toBe(TEMPLATES.length);
  });
});
