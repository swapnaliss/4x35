/**
 * The checks every bank pack of M2-08/M2-09 runs (`.kiro/specs/packs-continental/design.md`):
 * P-PACK-1 over its fixtures (with a fast-check pass over the context a fixture leaves open),
 * P-PACK-2 against its parent, the severity table, the evidence of every sourceRef and the date
 * policy. Each bank test file calls `bankPackSuite(ref, severities)` and adds its named examples.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkedAgainst } from "@4x35/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { loadPack, PACKS_DIR, type ResolvedPack } from "../../src/index.js";
import { NUM_RUNS } from "../arbitraries.js";
import { checkInheritance, ownRules } from "./inheritance.js";
import { caseVersions, checkPackFixtures, loadFixtures, ruleIdsFor } from "./pack-fixtures.js";

export const REPO = join(PACKS_DIR, "..", "..", "..");

export function labelOf(pack: ResolvedPack): string {
  const { params } = checkedAgainst(pack);
  return `checked against ${params.pack}@${params.version}`;
}

/** The raw JSON of `packs/<id>/<version>.json` (not through the loader). */
export function rawPack(ref: string): string {
  const [id = "", version = ""] = ref.split("@");
  return readFileSync(join(PACKS_DIR, id, `${version}.json`), "utf8");
}

export function bankPackSuite(ref: string, severities: Record<string, "reject" | "warn">): void {
  const pack = loadPack(ref);
  const label = labelOf(pack);

  describe(`${label}: shared bank-pack checks`, () => {
    it("extends cbpr-plus-generic@1.0.0 with effective_from not_set", () => {
      expect(pack.extends).toBe("cbpr-plus-generic@1.0.0");
      expect(pack.chain).toEqual([ref, "cbpr-plus-generic@1.0.0"]);
      expect(pack.effective_from).toBe("not_set");
    });

    it("P6 (P-PACK-1): every fixture yields exactly its expected findings, and every own rule is covered", () => {
      const report = checkPackFixtures(ref);
      console.log(
        `${label}: ${report.cases} fixtures, ${report.evaluations} evaluations, ` +
          `${report.mismatches.length} mismatches, ${report.gaps.length} coverage gaps`,
      );
      expect(report.label).toBe(label);
      expect(report.mismatches).toEqual([]);
      expect(report.gaps).toEqual([]);
    });

    it("P6 (P-PACK-1): expectations do not rest on the service level or currency a fixture leaves open", () => {
      const cases = loadFixtures(pack);
      const open = fc.record({
        serviceLevel: fc.constantFrom("SEPA", "URGP", "NURG", "SDVA", "INST"),
        currency: fc.constantFrom("EUR", "USD", "GBP", "CHF", "SEK"),
      });
      fc.assert(
        fc.property(fc.constantFrom(...cases), open, (c, extra) => {
          const fill = {
            ...(c.context?.serviceLevel === undefined ? { serviceLevel: extra.serviceLevel } : {}),
            ...(c.context?.currency === undefined ? { currency: extra.currency } : {}),
          };
          return caseVersions(pack, c).every(
            (v) => ruleIdsFor(pack, c, v, fill).join() === [...c.expect].sort().join(),
          );
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it(`P7 (P-PACK-2): exact inheritance over generated input (${NUM_RUNS} runs)`, () => {
      expect(NUM_RUNS).toBeGreaterThanOrEqual(300);
      checkInheritance(ref);
    });

    it("own rules carry the severity their source wording supports, named in the note", () => {
      const own = ownRules(ref);
      expect(Object.fromEntries(own.map((r) => [r.id, r.severity]))).toEqual(severities);
      for (const r of own) expect(r.note.toLowerCase(), r.id).toContain(r.severity);
    });

    it("every sourceRef resolves to a source with URL, version, retrieval date and an evidence file (AC 2)", () => {
      const listed = JSON.parse(
        readFileSync(join(REPO, "docs/evidence/sources.json"), "utf8"),
      ) as Array<{ id: string; sha256: string | null }>;
      for (const r of pack.rules) {
        const source = pack.sources.find((s) => s.id === r.sourceRef.split("#")[0]);
        expect(source, r.id).toBeDefined();
        expect(source?.url, r.id).toMatch(/^https:\/\//);
        expect(source?.docVersion.length, r.id).toBeGreaterThan(0);
        expect(source?.retrieved, r.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        const [path = "", anchor] = (source?.evidence ?? "").split("#");
        expect(existsSync(join(REPO, path)), `${r.id}: ${path}`).toBe(true);
        if (anchor !== undefined) {
          const entry = listed.find((s) => s.id === anchor);
          expect(entry, `${r.id}: ${anchor}`).toBeDefined();
          // Bank guides are captured with a hash (never a blocked fetch).
          expect(entry?.sha256, `${r.id}: ${anchor}`).toMatch(/^[0-9a-f]{64}$/);
        }
      }
    });
  });
}

/**
 * AC 6 for a pack: `effective_from` is `not_set`, every stated date is `predates_deferral`, and each
 * given guide date appears in the pack JSON only inside `stated_dates`.
 */
export function datesOnlyAsStated(ref: string, guideDates: readonly string[]): void {
  const pack = loadPack(ref);
  expect(pack.effective_from).toBe("not_set");
  expect(pack.stated_dates.map((d) => d.date).sort()).toEqual([...guideDates].sort());
  for (const d of pack.stated_dates) expect(d.status, d.date).toBe("predates_deferral");
  const json = JSON.parse(rawPack(ref)) as Record<string, unknown>;
  const { stated_dates: _stated, ...rest } = json;
  const outside = JSON.stringify(rest);
  for (const date of guideDates) {
    const [y, , d] = date.split("-");
    expect(outside, date).not.toContain(date);
    // The same day written as words (e.g. "15 November 2026" or "15 Nov 2026").
    const month = new Date(`${date}T00:00:00Z`).toLocaleString("en", {
      month: "short",
      timeZone: "UTC",
    });
    expect(outside, date).not.toMatch(new RegExp(`\\b${Number(d)} ${month}[a-z]* ${y}\\b`, "i"));
  }
}
