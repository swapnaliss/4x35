/**
 * Shared checks for a bank pack that extends `cbpr-plus-generic@1.0.0` (M2-08, `.kiro/specs/packs-nordic/`):
 * P1 = P-PACK-1 (fixture exactness and coverage of the pack's own rules), P2 = P-PACK-2 (exact
 * inheritance, fast-check), AC 2 (every source reference resolves to a cited, hashed capture) and
 * AC 6 (no date stated before Swift's 27 Aug 2026 deferral is presented as confirmed). M2-09 adds
 * `describeBankPackSeverities` and `datesOnlyAsStated` (`.kiro/specs/packs-continental/`).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkedAgainst } from "@4x35/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  loadPack,
  PACKS_DIR,
  type PackReader,
  type PackRef,
  parsePack,
  parseRef,
  type ResolvedPack,
  resolvePack,
} from "../../src/index.js";
import { NUM_RUNS } from "../arbitraries.js";
import { checkInheritance, ownRules, type Resolver } from "./inheritance.js";
import { caseVersions, checkPackFixtures, loadFixtures, ruleIdsFor } from "./pack-fixtures.js";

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

/** Fixed seed for the P2 planted-bug runs (recorded in `.kiro/specs/packs-nordic/tasks.md`). */
export const PLANTED_SEED = 808;

/** Planted bug: the child's overrides are appended, so the parent's rule of the same id runs too. */
export const appendingResolver: Resolver = (ref: PackRef, read: PackReader): ResolvedPack => {
  const real = resolvePack(ref, read);
  if (real.extends === undefined) return real;
  const parent = resolvePack(parseRef(real.extends), read);
  const own = real.rules.filter((r) => r.origin === `${real.id}@${real.version}`);
  return { ...real, rules: [...parent.rules, ...own] };
};

/** Planted bug: the resolver loses an inherited rule (`charset`, the parent's last). */
export const droppingResolver: Resolver = (ref: PackRef, read: PackReader): ResolvedPack => {
  const real = resolvePack(ref, read);
  return { ...real, rules: real.rules.filter((r) => r.id !== "charset") };
};

/** The message of the fast-check failure a planted resolver causes ("" when it holds). */
function plantedFailure(ref: string, resolve: Resolver): string {
  try {
    checkInheritance(ref, { resolve, seed: PLANTED_SEED });
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  return "";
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

    const parentIds = new Set(loadPack(pack.extends ?? "").rules.map((r) => r.id));
    const overrides = own.rules.some((r) => parentIds.has(r.id));
    it("P2 (P-PACK-2) catches a planted resolver that appends overrides (when the pack overrides)", () => {
      const message = plantedFailure(ref, appendingResolver);
      console.log(`${ref} P-PACK-2 appending bug, seed ${PLANTED_SEED}: ${message.split("\n")[0]}`);
      // With no override, appending and replacing are the same resolution, so nothing can differ.
      if (overrides) expect(message).toMatch(/Property failed/);
      else expect(message).toBe("");
    });

    it("P2 (P-PACK-2) catches a planted resolver that loses an inherited rule", () => {
      const message = plantedFailure(ref, droppingResolver);
      console.log(`${ref} P-PACK-2 dropping bug, seed ${PLANTED_SEED}: ${message.split("\n")[0]}`);
      expect(message).toMatch(/Property failed/);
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

/**
 * M2-09 additions to the shared checks: the severity of each own rule (named in its note), and a
 * P1 (P-PACK-1) fast-check pass showing that no fixture's expectation rests on the service level or
 * currency it leaves open (the parent spec's open-context pass; countries and BIC presence are
 * stated by each fixture, because these packs' rules depend on them).
 */
export function describeBankPackSeverities(
  ref: string,
  severities: Record<string, "reject" | "warn">,
): void {
  const pack = loadPack(ref);
  describe(`${labelOf(ref)}: severities and open context`, () => {
    it("own rules carry the severity their source wording supports, named in the note", () => {
      const own = ownRules(ref);
      expect(Object.fromEntries(own.map((r) => [r.id, r.severity]))).toEqual(severities);
      for (const r of own) expect(r.note.toLowerCase(), r.id).toContain(r.severity);
    });

    it("P1 (P-PACK-1): expectations do not rest on the service level or currency a fixture leaves open", () => {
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
  });
}

/** The raw JSON of `packs/<id>/<version>.json` (not through the loader). */
export function rawPack(ref: string): string {
  const [id = "", version = ""] = ref.split("@");
  return readFileSync(join(PACKS_DIR, id, `${version}.json`), "utf8");
}

/**
 * AC 6 (M2-09): `effective_from` is `not_set`, the stated dates are exactly `guideDates`, each
 * `predates_deferral`, and each guide date appears in the pack JSON only inside `stated_dates` (in
 * ISO form, or in words: "15 Nov 2026", or "November 2026" for a month-only date).
 */
export function datesOnlyAsStated(ref: string, guideDates: readonly string[]): void {
  const pack = loadPack(ref);
  expect(pack.effective_from).toBe("not_set");
  expect(pack.stated_dates.map((d) => d.date).sort()).toEqual([...guideDates].sort());
  for (const d of pack.stated_dates) expect(d.status, d.date).toBe("predates_deferral");
  const { stated_dates: _stated, ...rest } = JSON.parse(rawPack(ref)) as Record<string, unknown>;
  const outside = JSON.stringify(rest);
  for (const date of guideDates) {
    const [y, mm, d] = date.split("-");
    // A month-only date must not match the start of a full date such as a retrieval date.
    expect(outside, date).not.toMatch(new RegExp(`${date}(?!-\\d)`));
    const month = new Date(`${y}-${mm}-01T00:00:00Z`).toLocaleString("en", {
      month: "short",
      timeZone: "UTC",
    });
    const words =
      d === undefined
        ? new RegExp(`\\b${month}[a-z]* ${y}\\b`, "i")
        : new RegExp(`\\b${Number(d)} ${month}[a-z]* ${y}\\b`, "i");
    expect(outside, date).not.toMatch(words);
  }
}
