import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { CandidateRowSchema, codePoints } from "../schema.js";
import {
  CANDIDATES_PATH,
  candidatesCsv,
  DEFAULT_SEED,
  draftCandidates,
  render,
} from "../scripts/draft-candidates.js";
import { parseCsvRecords } from "../scripts/lib/csv.js";
import { OTHER_COUNTRIES, PARSER_COUNTRIES, PLACES } from "../scripts/places.js";
import { TEMPLATES } from "../scripts/templates.js";

const rows = draftCandidates(DEFAULT_SEED);

describe("draft-candidates", () => {
  it("the committed candidates.csv is exactly the default-seed draft (deterministic, current)", () => {
    expect(readFileSync(CANDIDATES_PATH, "utf8")).toBe(candidatesCsv(rows));
  });

  it("drafts at least 200 candidates: >= 6 per parser country, >= 5 other countries", () => {
    expect(rows.length).toBeGreaterThanOrEqual(200);
    const per = new Map<string, number>();
    for (const r of rows) per.set(r.country, (per.get(r.country) ?? 0) + 1);
    for (const cc of PARSER_COUNTRIES) expect(per.get(cc) ?? 0, cc).toBeGreaterThanOrEqual(6);
    const others = [...per.keys()].filter(
      (cc) => !(PARSER_COUNTRIES as readonly string[]).includes(cc),
    );
    expect(others.length).toBeGreaterThanOrEqual(5);
    expect(others.sort()).toEqual([...OTHER_COUNTRIES].sort());
  });

  it("models every PMPG error type the ticket names", () => {
    const used = new Set(rows.flatMap((r) => r.error_types.split(";")));
    for (const e of [
      "town-in-street-line",
      "postcode-glued-to-town",
      "country-name-not-code",
      "district-vs-town",
      "building-name",
      "mixed-script",
      "abbreviation",
      "missing-country",
    ]) {
      expect(used.has(e), e).toBe(true);
    }
    expect(rows.some((r) => r.country === "JP" && r.error_types.includes("district-vs-town"))).toBe(
      true,
    );
    expect(rows.some((r) => r.country === "IN" && r.error_types.includes("building-name"))).toBe(
      true,
    );
  });

  it("every town/postcode pair comes from places.ts", () => {
    for (const r of rows) {
      const text = [r.line1, r.line2, r.line3, r.line4].join("\n").toUpperCase();
      const places = PLACES.filter((p) => p.cc === r.country);
      expect(
        places.some((p) =>
          p.pc === ""
            ? [p.town, p.area, p.local?.region].some((n) => n && text.includes(n.toUpperCase()))
            : text.includes(p.pc.toUpperCase()),
        ),
        r.id,
      ).toBe(true);
    }
  });

  it("every template renders only known placeholders", () => {
    const ctx = new Proxy({}, { get: () => "x" }) as Record<string, string>;
    for (const t of TEMPLATES) expect(() => render(t.pattern, ctx), t.id).not.toThrow();
  });

  it("P2 drafting is deterministic and bounded", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 31 - 1 }), (seed) => {
        const a = candidatesCsv(draftCandidates(seed));
        const b = candidatesCsv(draftCandidates(seed));
        if (a !== b) return false;
        const parsed = parseCsvRecords(a).map((r) => CandidateRowSchema.parse(r));
        const keys = new Set<string>();
        for (const r of parsed) {
          const lines = [r.line1, r.line2, r.line3, r.line4];
          if (lines.some((l) => codePoints(l) > 35)) return false;
          const key = lines.join("\n");
          if (keys.has(key)) return false;
          keys.add(key);
        }
        return parsed.length >= 200;
      }),
      { numRuns: 100 },
    );
  });
});
