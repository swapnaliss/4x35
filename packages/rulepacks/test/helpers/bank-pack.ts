/**
 * Shared checks for a bank pack that extends `cbpr-plus-generic@1.0.0` (M2-08, `.kiro/specs/packs-nordic/`):
 * P1 = P-PACK-1 (fixture exactness and coverage of the pack's own rules), P2 = P-PACK-2 (exact
 * inheritance, fast-check), AC 2 (every source reference resolves to a cited, hashed capture) and
 * AC 6 (no date stated before Swift's 27 Aug 2026 deferral is presented as confirmed).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkedAgainst } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { loadPack, PACKS_DIR, parsePack, parseRef } from "../../src/index.js";
import { NUM_RUNS } from "../arbitraries.js";
import { checkInheritance } from "./inheritance.js";
import { checkPackFixtures } from "./pack-fixtures.js";

export const REPO = join(PACKS_DIR, "..", "..", "..");
/** Swift announced the deferral of the November 2026 cutover on this day. */
export const SWIFT_DEFERRAL = "2026-08-27";
/** P-PACK-2 run count: the ticket asks for at least 300 per pack; the shared floor is 500. */
export const INHERITANCE_RUNS = Math.max(300, NUM_RUNS);

interface EvidenceEntry {
  id: string;
  url: string;
  sha256: string;
  local_file?: string;
}

const evidence = (): EvidenceEntry[] =>
  JSON.parse(
    readFileSync(join(REPO, "docs", "evidence", "sources.json"), "utf8"),
  ) as EvidenceEntry[];

/** `checked against <pack>@<version>`, the only wording a result uses. */
export function labelOf(ref: string): string {
  const { params } = checkedAgainst(parseRef(ref));
  return `checked against ${params.pack}@${params.version}`;
}

/** The P1, P2, AC 2 and AC 6 checks for one bank pack. */
export function describeBankPack(ref: string): void {
  const pack = loadPack(ref);
  const own = parsePack(
    JSON.parse(readFileSync(join(PACKS_DIR, pack.id, `${pack.version}.json`), "utf8")),
    ref,
  );
  const label = labelOf(ref);

  describe(`${label}: shared bank-pack checks`, () => {
    it("extends cbpr-plus-generic@1.0.0 and states effective_from not_set", () => {
      expect(pack.extends).toBe("cbpr-plus-generic@1.0.0");
      expect(pack.effective_from).toBe("not_set");
    });

    it("P1 (P-PACK-1): every fixture yields exactly its expected findings, and every own rule is covered", () => {
      const report = checkPackFixtures(ref);
      console.log(
        `${report.label}: ${report.cases} fixtures, ${report.evaluations} evaluations, ` +
          `${report.mismatches.length} mismatches, ${report.gaps.length} coverage gaps`,
      );
      expect(report.label).toBe(label);
      expect(report.cases).toBeGreaterThan(0);
      expect(report.mismatches).toEqual([]);
      expect(report.gaps).toEqual([]);
    });

    it(`P2 (P-PACK-2): exact inheritance from cbpr-plus-generic@1.0.0, ${INHERITANCE_RUNS} runs`, () => {
      expect(INHERITANCE_RUNS).toBeGreaterThanOrEqual(300);
      expect(() => checkInheritance(ref, { numRuns: INHERITANCE_RUNS })).not.toThrow();
    });

    it("AC 2: every own sourceRef resolves to a source with URL, version, retrieval date and evidence", () => {
      const entries = evidence();
      const refs = [
        ...own.rules.map((r) => r.sourceRef),
        ...own.stated_dates.map((d) => d.sourceRef),
      ];
      expect(refs.length).toBeGreaterThan(0);
      for (const sourceRef of refs) {
        const id = sourceRef.split("#")[0];
        const source = own.sources.find((s) => s.id === id);
        expect(source, sourceRef).toBeDefined();
        if (source === undefined) continue;
        expect(source.url).toMatch(/^https:\/\//);
        expect(source.docVersion.length).toBeGreaterThan(0);
        expect(source.retrieved).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(source.evidence).toBe(`docs/evidence/sources.json#${source.id}`);
        const entry = entries.find((e) => e.id === source.id);
        expect(entry, source.id).toBeDefined();
        expect(entry?.url).toBe(source.url);
        expect(entry?.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
    });

    it("AC 2: a local capture, when present, still matches its recorded sha256", () => {
      const entries = evidence();
      let checked = 0;
      for (const source of own.sources) {
        const entry = entries.find((e) => e.id === source.id);
        const file = entry?.local_file === undefined ? undefined : join(REPO, entry.local_file);
        if (entry === undefined || file === undefined || !existsSync(file)) continue;
        const sha = createHash("sha256").update(readFileSync(file)).digest("hex");
        expect(sha, source.id).toBe(entry.sha256);
        checked++;
      }
      if (checked === 0) console.log(`${ref}: no local capture (data/raw/evidence is gitignored)`);
    });

    it("AC 6: a stated date before the Swift deferral is marked predates_deferral, never confirmed", () => {
      for (const d of own.stated_dates) {
        if (d.date < SWIFT_DEFERRAL)
          expect(d.status, `${d.date} ${d.scope}`).toBe("predates_deferral");
      }
    });
  });
}
