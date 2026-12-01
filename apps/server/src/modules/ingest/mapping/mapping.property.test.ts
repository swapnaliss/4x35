// P-MAP-1 and P-MAP-2 (M2-05 AC 2, `.kiro/specs/column-mapping/design.md`), 300 runs each.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ADDRESS_LINE_ROLES, TARGET_ROLES, type TargetRole } from "./aliases.js";
import { type ColumnAssignment, validateMap } from "./confirm.js";
import { detectColumns, SAMPLE_ROWS } from "./detect.js";

const RUNS = 300;
const SEED = 20261205;

// Headers drawn from aliases of every language, plain words, blanks and repeats.
const header = fc.oneof(
  fc.constantFrom(
    "name",
    "Firmenname",
    "address1",
    "Adresse 2",
    "住所",
    "Dirección",
    "PLZ",
    "Ort",
    "Land",
    "country",
    "IBAN",
    "Konto",
    "Straße",
    "Hausnummer",
    "notes",
    "",
    "#2",
  ),
  fc.string({ maxLength: 12 }),
);
const cell = fc.oneof(
  fc.constantFrom("DE", "fr", "XX", "DE89370400440532013000", "", "80331 München", "12"),
  fc.string({ maxLength: 20 }),
);
const table = fc.integer({ min: 1, max: 8 }).chain((n) =>
  fc.record({
    headers: fc.array(header, { minLength: n, maxLength: n }),
    rows: fc.array(fc.array(cell, { minLength: n, maxLength: n }), { maxLength: 70 }),
  }),
);

/** A cell with a strong value shape (country code or IBAN), for rows past the sample. */
const strongTail = fc.constantFrom("DE", "NL", "DE89370400440532013000");

/** The invariant P-MAP-2 states, checked directly (not through `validateMap`). */
function wellFormed(map: readonly ColumnAssignment[]): boolean {
  const cols = map.map((a) => a.column);
  if (new Set(cols).size !== cols.length) return false;
  const roles = map.map((a) => a.role).filter((r) => r !== "ignore");
  if (new Set(roles).size !== roles.length) return false;
  const lines = ADDRESS_LINE_ROLES.filter((l) => roles.includes(l));
  return lines.every((l, i) => l === ADDRESS_LINE_ROLES[i]);
}

describe("column mapping properties", () => {
  it(`P-MAP-1 holds (${RUNS} runs): detection is deterministic and reads only the first ${SAMPLE_ROWS} rows`, () => {
    fc.assert(
      fc.property(table, strongTail, ({ headers, rows }, tailCell) => {
        const a = detectColumns(headers, rows);
        const b = detectColumns(
          [...headers],
          rows.map((r) => [...r]),
        );
        expect(b).toEqual(a);
        expect(detectColumns(headers, rows.slice(0, SAMPLE_ROWS))).toEqual(a);
        expect(a.map((s) => s.column)).toEqual(headers.map((_, i) => i));
        // Rows after the first 50 never matter, even rows whose cells all carry a strong shape.
        const first = Array.from(
          { length: SAMPLE_ROWS },
          (_, i) => rows[i] ?? headers.map(() => ""),
        );
        const tail = Array.from({ length: 20 }, () => headers.map(() => tailCell));
        expect(detectColumns(headers, [...first, ...tail])).toEqual(detectColumns(headers, first));
      }),
      { numRuns: RUNS, seed: SEED },
    );
  });

  it(`P-MAP-2 holds (${RUNS} runs): a confirmed map never gives one column two roles; address lines are ordered`, () => {
    const assignment = (n: number) =>
      fc.array(
        fc.record({
          column: fc.integer({ min: 0, max: n - 1 }),
          role: fc.constantFrom<TargetRole>(...TARGET_ROLES),
        }),
        { maxLength: n + 2 },
      );
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 8 }).chain((n) => fc.tuple(fc.constant(n), assignment(n))),
        table,
        ([n, map], { headers, rows }) => {
          // Any map validation accepts is well formed.
          if (validateMap(map, n).ok) expect(wellFormed(map)).toBe(true);
          // Detection's suggestion is always well formed.
          const s = detectColumns(headers, rows);
          expect(wellFormed(s)).toBe(true);
          const v = validateMap(s, headers.length);
          if (!v.ok) expect(v.reason).toBe("mapping.no_address");
        },
      ),
      { numRuns: RUNS, seed: SEED + 1 },
    );
  });
});
