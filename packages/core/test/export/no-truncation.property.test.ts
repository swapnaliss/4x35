/**
 * E6: the export never truncates (CLAUDE.md "Never truncate. Over-length is a finding."; BL-01
 * 7350295788, carried into M3-10). For any decided record set, including values longer than every
 * element limit (35 / 70 / 140), every exported element equals its decided value byte for byte:
 *   - the corrected list (M2-01 CSV writer): each new cell parses back to the decided value;
 *   - the payment file's `PstlAdr` (M2-03 renderer): an in-limit value is written whole, and an
 *     over-length one is refused with `length.exceeded` (the party keeps its original bytes and its
 *     finding), never shortened.
 * A planted truncating writer must be caught. Every value is synthetic.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { generatedTable, serialise } from "../../../formats/src/csv/test-support.js";
import { parseCsv, writeCsv } from "../../../formats/src/index.js";
import { RenderError, renderPostalAddress } from "../../../formats/src/pain001/render.js";
import { type ListRecord, planMasterList, unescapeCell } from "../../src/index.js";
import { NUM_RUNS } from "../arbitraries.js";

/** Address-like text from 1 to 400 characters: half in-limit, half over every element limit. */
const char = fc.constantFrom(..."ABCXYZabcxyz0189 .,'\"/-");
const text = (minLength: number, maxLength: number) =>
  fc
    .tuple(fc.constantFrom(..."Ab1"), fc.string({ unit: char, minLength, maxLength }))
    .map(([a, b]) => a + b);
const longValue = fc.oneof(text(0, 34), text(35, 399));

const decided = fc.constantFrom("approved", "edited");

const listInput = generatedTable.chain((t) =>
  fc.record({
    table: fc.constant(t),
    records: fc.array(
      fc.record({
        status: decided,
        fields: fc.tuple(longValue, longValue, longValue).map(([s, p, town]) => [
          { element: "StrtNm", index: 0, value: s },
          { element: "PstCd", index: 0, value: p },
          { element: "TwnNm", index: 0, value: town },
        ]),
      }),
      { minLength: t.rows.length, maxLength: t.rows.length },
    ),
  }),
);

type CsvWriter = typeof writeCsv;

function listKeepsValues(write: CsvWriter) {
  return fc.property(listInput, ({ table, records }) => {
    const original = serialise(table);
    const before = parseCsv(original, table.format);
    const list: ListRecord[] = before.rows.map((row, i) => ({
      row: row.index,
      ...(records[i] as Omit<ListRecord, "row">),
    }));
    const plan = planMasterList("structured", list);
    const r = write(original, table.format, plan.columns, plan.valuesByRow);
    if (!r.ok) throw new Error(`writer refused: ${JSON.stringify(r.findings)}`);
    const after = parseCsv(r.bytes, table.format);
    const width = before.headers.length;
    before.rows.forEach((row, i) => {
      const fresh = (after.rows[i]?.cells ?? []).slice(Math.max(width, row.cells.length));
      for (const f of records[i]?.fields ?? []) {
        const at = plan.columns.indexOf(f.element);
        expect(unescapeCell(fresh[at] ?? ""), `${f.element} (${f.value.length} chars)`).toBe(
          f.value,
        );
      }
    });
  });
}

/** The planted bug: a writer that cuts every new cell at 35 characters. */
const truncatingWriter: CsvWriter = (original, format, columns, valuesByRow) =>
  writeCsv(
    original,
    format,
    columns,
    new Map([...valuesByRow].map(([row, cells]) => [row, cells.map((c) => c.slice(0, 35))])),
  );

const LAYOUT = { prefix: "", indent: "", eol: "" } as const;
const unescapeXml = (s: string) =>
  s
    .replace(/&#13;/g, "\r")
    .replace(/&#10;/g, "\n")
    .replace(/&#9;/g, "\t")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

describe("E6: the export never truncates", () => {
  it("the corrected list keeps every decided value whole, over-length included", () => {
    fc.assert(listKeepsValues(writeCsv), { numRuns: NUM_RUNS / 10, seed: 3106 });
  });

  it("catches a planted truncating writer", () => {
    expect(() =>
      fc.assert(listKeepsValues(truncatingWriter), { numRuns: NUM_RUNS / 10, seed: 3106 }),
    ).toThrow();
  });

  it("PstlAdr: an in-limit value is written whole; an over-length one is refused, never cut", () => {
    fc.assert(
      fc.property(
        longValue,
        fc.constantFrom("pain.001.001.03", "pain.001.001.09"),
        (v, version) => {
          const max = 70; // StrtNm, pain.001.001.03 and .09
          const render = () =>
            renderPostalAddress(
              [
                { element: "StrtNm", value: v },
                { element: "TwnNm", value: "Testville" },
                { element: "Ctry", value: "DE" },
              ],
              version,
              LAYOUT,
            );
          if ([...v].length <= max) {
            const xml = render();
            const got = /<StrtNm>([^<]*)<\/StrtNm>/.exec(xml)?.[1];
            expect(unescapeXml(got ?? "")).toBe(v);
          } else {
            let error: unknown;
            try {
              render();
            } catch (e) {
              error = e;
            }
            expect(error).toBeInstanceOf(RenderError);
            expect((error as RenderError).code).toBe("length.exceeded");
          }
        },
      ),
      { numRuns: NUM_RUNS, seed: 3107 },
    );
  });
});
