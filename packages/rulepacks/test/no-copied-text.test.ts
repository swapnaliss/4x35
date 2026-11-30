/**
 * Copied-text guard (CLAUDE.md: guide text is never copied). No rule `note` of 12 or more words may
 * match text in the captured evidence: any 12-word run of a note found in a capture fails.
 *
 * Captures are `docs/evidence/*.txt`, text extracted locally from `data/raw/evidence/` by
 * `scripts/evidence-text.sh`. They hold third-party text, so they are gitignored and never committed;
 * without them (CI) the real-capture check is skipped with a message, and the planted cases below
 * still prove the matcher.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fileReader, listPacks, PACKS_DIR, parsePack, refString } from "../src/index.js";

export const WINDOW = 12;
const REPO = join(PACKS_DIR, "..", "..", "..");
const EVIDENCE_DIR = join(REPO, "docs", "evidence");

/** Lowercase words of letters and digits, any other character a separator. */
export function words(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0);
}

const cache = new Map<string, string>();
/** A capture as ` w1 w2 … `, normalised once per text. */
function normalised(capture: string): string {
  let hay = cache.get(capture);
  if (hay === undefined) {
    hay = ` ${words(capture).join(" ")} `;
    cache.set(capture, hay);
  }
  return hay;
}

/** The first `WINDOW`-word run of `note` that occurs in `capture` (normalised), if any. */
export function copiedRun(note: string, capture: string): string | undefined {
  const w = words(note);
  if (w.length < WINDOW) return undefined;
  const hay = normalised(capture);
  for (let i = 0; i + WINDOW <= w.length; i++) {
    const run = w.slice(i, i + WINDOW).join(" ");
    if (hay.includes(` ${run} `)) return run;
  }
  return undefined;
}

/** Every rule note of every pack under `packs/` (own rules, as written). */
function allNotes(): Array<{ pack: string; rule: string; note: string }> {
  return listPacks().flatMap((ref) =>
    parsePack(fileReader()(ref), refString(ref)).rules.map((r) => ({
      pack: refString(ref),
      rule: r.id,
      note: r.note,
    })),
  );
}

const captures = existsSync(EVIDENCE_DIR)
  ? readdirSync(EVIDENCE_DIR)
      .filter((f) => f.endsWith(".txt"))
      .sort()
  : [];

describe("copied-text guard", () => {
  it("flags a note that repeats 12 words of a capture, across case and punctuation", () => {
    const capture =
      "Section 2. The structured elements Town Name and Country are mandatory; up to two " +
      "occurrences of the address line, of at most seventy characters each, are allowed.";
    const copied =
      "town name and country are mandatory, up to two occurrences of the address line apply";
    expect(copiedRun(copied, capture)).toBe(
      "town name and country are mandatory up to two occurrences of the",
    );
    expect(copiedRun("Hybrid form needs town and country as elements.", capture)).toBeUndefined();
    expect(
      copiedRun("eleven words only here: town name and country are mandatory up", capture),
    ).toBe(undefined);
  });

  it("does not match across word boundaries", () => {
    const capture = "aa bb cc dd ee ff gg hh ii jj kk ll";
    expect(copiedRun("a bb cc dd ee ff gg hh ii jj kk ll", capture)).toBeUndefined();
    expect(copiedRun("aa bb cc dd ee ff gg hh ii jj kk ll mm", capture)).toBe(
      "aa bb cc dd ee ff gg hh ii jj kk ll",
    );
  });

  it.skipIf(captures.length === 0)(
    `no pack note repeats 12 words of a capture (${captures.length} captures in docs/evidence/*.txt; skipped without them)`,
    () => {
      const notes = allNotes();
      expect(notes.length).toBeGreaterThan(0);
      const hits: string[] = [];
      for (const file of captures) {
        const text = readFileSync(join(EVIDENCE_DIR, file), "utf8");
        for (const n of notes) {
          const run = copiedRun(n.note, text);
          if (run !== undefined) hits.push(`${n.pack} ${n.rule} <- ${file}: "${run}"`);
        }
      }
      console.log(`copied-text guard: ${notes.length} notes x ${captures.length} captures`);
      expect(hits).toEqual([]);
    },
  );

  it.skipIf(captures.length === 0)(
    "catches a planted copy taken from a real capture at run time",
    () => {
      const file = captures.find((f) => f.startsWith("pmpg-")) ?? captures[0] ?? "";
      const text = readFileSync(join(EVIDENCE_DIR, file), "utf8");
      const w = words(text);
      expect(w.length).toBeGreaterThan(200);
      const planted = w.slice(100, 100 + WINDOW + 2).join(" ");
      expect(copiedRun(planted, text)).toBeDefined();
    },
  );
});
