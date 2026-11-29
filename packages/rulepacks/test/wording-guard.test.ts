/**
 * Wording guard (CLAUDE.md): results say "checked against <pack>@<version>", never that a bank
 * will accept or reject a file. Scans pack data and the web i18n catalogues.
 */
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { PACKS_DIR } from "../src/index.js";

export const FORBIDDEN_PHRASES = [
  "will be accepted",
  "will accept",
  "will reject",
  "will be rejected",
  "guaranteed",
] as const;

const REPO = join(PACKS_DIR, "..", "..", "..");
const I18N_DIR = join(REPO, "apps", "web", "src", "i18n");

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.(json|ts|tsx|md|txt)$/.test(e.name) ? [p] : [];
  });
}

/** Every (file, phrase) hit under the roots, matched without case. */
export function scanForForbiddenWording(
  roots: readonly string[],
): Array<{ file: string; phrase: string }> {
  return roots.flatMap((root) =>
    files(root).flatMap((file) => {
      const text = readFileSync(file, "utf8").toLowerCase();
      return FORBIDDEN_PHRASES.filter((p) => text.includes(p)).map((phrase) => ({
        file: relative(REPO, file),
        phrase,
      }));
    }),
  );
}

describe("wording guard", () => {
  const scratch = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "wording-guard-"));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  it("scans files in both trees", () => {
    expect(files(PACKS_DIR).length).toBeGreaterThan(0);
    expect(files(I18N_DIR).length).toBeGreaterThan(0);
  });

  it("finds no promise wording in packs or i18n catalogues", () => {
    expect(scanForForbiddenWording([PACKS_DIR, I18N_DIR])).toEqual([]);
  });

  it("fails when a fixture string 'the bank will accept' is added", () => {
    const packs = join(scratch, "packs");
    const i18n = join(scratch, "i18n");
    cpSync(PACKS_DIR, packs, { recursive: true });
    cpSync(I18N_DIR, i18n, { recursive: true });
    expect(scanForForbiddenWording([packs, i18n])).toEqual([]);

    const file = join(packs, "_test", "0.0.1.json");
    const pack = JSON.parse(readFileSync(file, "utf8")) as { title: string };
    pack.title = "Test pack: the bank will accept this";
    writeFileSync(file, JSON.stringify(pack));
    writeFileSync(
      join(i18n, "fixture.json"),
      JSON.stringify({ x: "The bank will accept the file" }),
    );

    const hits = scanForForbiddenWording([packs, i18n]);
    expect(hits).toContainEqual(expect.objectContaining({ phrase: "will accept" }));
    expect(hits).toHaveLength(2);
  });
});
