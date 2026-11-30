// Workbook arbitraries and comparison helpers for the XLSX properties (M2-02). Test-only: skipped by
// the purity guard.
import fc from "fast-check";
import { readWorkbook, sheetRows, XLSX } from "./sheet.js";
import { encodeXstring } from "./write.js";

type Cell = XLSX.CellObject;

/** Text that stresses the round trip: OOXML escapes, CR/LF, formula prefixes, quotes, spaces. */
const TRICKY = [
  "_x0041_",
  "_x005F_x0041_",
  "a_x00e9_b",
  "_X000D_",
  "line\r\nbreak",
  "cr\ronly",
  " lead and trail ",
  "\ttab",
  "=SUM(A1:A2)",
  "+49 30 1234",
  "-5",
  "@user",
  "'quoted",
  "Müller & Söhne <GmbH>",
  "東京都千代田区丸の内1-1-1",
  "서울특별시 중구",
  "Αθήνα",
  "Москва",
  "القاهرة",
  "नई दिल्ली",
  "😀 emoji",
  "",
];

/** Any text: full Unicode graphemes (no lone surrogates) or a tricky literal. */
export const text = fc.oneof(
  { weight: 3, arbitrary: fc.string({ unit: "grapheme", maxLength: 24 }) },
  { weight: 2, arbitrary: fc.constantFrom(...TRICKY) },
);

const nonBlank = text.filter((s) => s.trim() !== "");

const number = fc
  .oneof(
    fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }),
    fc.double({ min: -1e12, max: 1e12, noNaN: true, noDefaultInfinity: true }),
  )
  .filter((v) => !Object.is(v, -0));

/** A date as Excel stores it: a serial number with a date (or date-time) format. */
const date = fc
  .tuple(fc.integer({ min: 1, max: 80_000 }), fc.constantFrom(0, 0.25, 0.5, 0.999988426))
  .chain(([day, frac]) =>
    fc
      .constantFrom("yyyy-mm-dd", "dd.mm.yyyy", "yyyy-mm-dd hh:mm")
      .map((z): Cell => ({ t: "n", v: day + frac, z })),
  );

const formula: fc.Arbitrary<Cell> = fc.oneof(
  fc.integer({ min: 0, max: 999 }).map((k): Cell => ({ t: "n", v: k + 1, f: `${k}+1` })),
  fc.constantFrom("ab", "東京", "x y").map((s): Cell => ({ t: "s", v: s, f: `"${s}"` })),
  fc.boolean().map((b): Cell => ({ t: "b", v: b, f: b ? "1=1" : "1=2" })),
);

/** One data cell, or null for an empty cell. */
export const cell: fc.Arbitrary<Cell | null> = fc.oneof(
  { weight: 4, arbitrary: text.map((v): Cell => ({ t: "s", v })) },
  { weight: 2, arbitrary: number.map((v): Cell => ({ t: "n", v })) },
  { weight: 1, arbitrary: fc.boolean().map((v): Cell => ({ t: "b", v })) },
  { weight: 1, arbitrary: date },
  { weight: 1, arbitrary: formula },
  { weight: 2, arbitrary: fc.constant(null) },
);

export interface GenSheet {
  readonly name: string;
  readonly headers: readonly string[];
  readonly rows: readonly (readonly (Cell | null)[])[];
}

const sheetName = fc.oneof(
  fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9 ]{0,14}$/),
  fc.constantFrom("Лист1", "表1", "Données", "Ελληνικά"),
);

const genSheet = (name: string): fc.Arbitrary<GenSheet> =>
  fc.integer({ min: 1, max: 5 }).chain((width) =>
    fc.record({
      name: fc.constant(name),
      headers: fc.array(nonBlank, { minLength: width, maxLength: width }),
      rows: fc.array(fc.array(cell, { minLength: width, maxLength: width }), { maxLength: 8 }),
    }),
  );

/** 1–3 sheets, each with a text header row on row 1 and 0–8 data rows. */
export const workbook: fc.Arbitrary<readonly GenSheet[]> = fc
  .uniqueArray(sheetName, {
    minLength: 1,
    maxLength: 3,
    selector: (s) => s.toLowerCase(),
  })
  .chain((names) => fc.tuple(...names.map(genSheet)));

/** The generated workbook as `.xlsx` bytes, written by SheetJS (the source file of a property). */
export function toXlsx(sheets: readonly GenSheet[]): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const sh of sheets) {
    const ws: XLSX.WorkSheet = {};
    const grid = [sh.headers.map((v): Cell => ({ t: "s", v })), ...sh.rows];
    grid.forEach((row, r) => {
      row.forEach((c, col) => {
        // The source file must hold the text exactly too: encode as the writer does.
        if (c) {
          ws[XLSX.utils.encode_cell({ r, c: col })] =
            c.t === "s" && typeof c.v === "string" ? { ...c, v: encodeXstring(c.v) } : { ...c };
        }
      });
    });
    ws["!ref"] = XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: grid.length - 1, c: Math.max(0, sh.headers.length - 1) },
    });
    XLSX.utils.book_append_sheet(wb, ws, sh.name);
  }
  return new Uint8Array(
    XLSX.write(wb, { type: "array", bookType: "xlsx", bookSST: true }) as ArrayBuffer,
  );
}

/** What a property compares per cell: type, value, formula text and number format. */
export interface CellView {
  readonly t: string;
  readonly v: unknown;
  readonly f: string | undefined;
  readonly z: unknown;
}

/** Every stored cell of every sheet, by sheet name and A1 address, as read by the codec. */
export function cellsOf(bytes: Uint8Array): Map<string, Map<string, CellView>> {
  const wb = readWorkbook(bytes);
  const out = new Map<string, Map<string, CellView>>();
  for (const name of wb.SheetNames) {
    const cells = new Map<string, CellView>();
    const rows = sheetRows(wb.Sheets[name])?.rows ?? [];
    rows.forEach((row, r) => {
      row?.forEach((c, col) => {
        if (!c || c.t === "z") return;
        cells.set(XLSX.utils.encode_cell({ r, c: col }), { t: c.t, v: c.v, f: c.f, z: c.z });
      });
    });
    out.set(name, cells);
  }
  return out;
}

/** The sheet names in workbook order. */
export const sheetNamesOf = (bytes: Uint8Array): string[] => [...readWorkbook(bytes).SheetNames];

/** Rewrites a workbook through SheetJS after `mutate` (planted-bug writers). */
export function rewrite(bytes: Uint8Array, mutate: (wb: XLSX.WorkBook) => void): Uint8Array {
  const wb = readWorkbook(bytes);
  mutate(wb);
  for (const name of wb.SheetNames) {
    for (const row of sheetRows(wb.Sheets[name])?.rows ?? []) {
      for (const c of row ?? []) {
        if (c?.t === "s" && typeof c.v === "string") {
          c.v = encodeXstring(c.v);
        }
      }
    }
  }
  return new Uint8Array(
    XLSX.write(wb, { type: "array", bookType: "xlsx", bookSST: true }) as ArrayBuffer,
  );
}
