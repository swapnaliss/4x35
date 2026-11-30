// Synthetic XLSX fixtures for M2-02 (`node fixtures/ingest/xlsx/make-fixtures.ts [--check]`), built
// with SheetJS itself (ADR 0011). Every name, address, postcode and account below is fictional.
// `--check` rebuilds every file in memory and fails on any byte difference from the file on disk
// (SheetJS writes these workbooks deterministically: no timestamps are set).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as XLSX from "xlsx";

type Cell = XLSX.CellObject;
type Grid = readonly (readonly (Cell | null)[])[];

const s = (v: string): Cell => ({ t: "s", v });
const n = (v: number, z?: string): Cell => (z ? { t: "n", v, z } : { t: "n", v });
const f = (formula: string, v: number | string): Cell =>
  typeof v === "number" ? { t: "n", v, f: formula } : { t: "s", v, f: formula };
/** A date as Excel stores it: the serial day number with a date format. */
const date = (y: number, m: number, d: number): Cell =>
  n((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000, "yyyy-mm-dd");

function sheet(grid: Grid, merges: XLSX.Range[] = []): XLSX.WorkSheet {
  const ws: XLSX.WorkSheet = {};
  let maxC = 0;
  grid.forEach((row, r) => {
    row.forEach((cell, c) => {
      if (cell) ws[XLSX.utils.encode_cell({ r, c })] = { ...cell };
      maxC = Math.max(maxC, c);
    });
  });
  ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: grid.length - 1, c: maxC } });
  if (merges.length > 0) ws["!merges"] = merges;
  return ws;
}

function book(sheets: readonly [string, XLSX.WorkSheet][]): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  for (const [name, ws] of sheets) XLSX.utils.book_append_sheet(wb, ws, name);
  return wb;
}

const HEADERS = [
  "name",
  "address1",
  "address2",
  "postcode",
  "country",
  "supplier since",
  "open items",
  "notes",
  "",
].map(s);

/**
 * Sheet 2 of the two-sheet workbook: the default sheet (sheet 1 has no header row). Row 2 is the
 * German supplier whose postcode was typed into a number cell: 1234 (AC 4). "notes" is a header
 * merged over two columns (H1:I1); "open items" are formulas with cached values.
 */
const SUPPLIERS: Grid = [
  HEADERS,
  [
    s("Muster Werkzeug GmbH"),
    s("Beispielweg 12"),
    s("Musterstadt"),
    n(1234),
    s("DE"),
    date(2019, 4, 1),
    f("2+3", 5),
    s("postcode typed as a number"),
  ],
  [
    s("Exemple Outils SARL"),
    s("12 rue de l'Exemple"),
    s("Villexemple"),
    s("01990"),
    s("FR"),
    date(2021, 11, 15),
    f("SUM(1,2)", 3),
  ],
  [
    s("サンプル商事株式会社"),
    s("見本町1-2-3"),
    s("架空市"),
    s("0600000"),
    s("JP"),
    date(2020, 2, 29),
    f("1*0", 0),
    s("非ラテン文字"),
  ],
  [],
  [
    s("Παράδειγμα Εμπορική ΑΕ"),
    s("Οδός Υποδείγματος 7"),
    s("Δειγματούπολη"),
    s("10000"),
    s("GR"),
    date(2018, 6, 30),
    f('"n/a"', "n/a"),
  ],
  [
    s("Пример Торг ООО"),
    s("ул. Образцовая, д. 5"),
    s("Примерск"),
    n(101000),
    s("RU"),
    date(2022, 1, 3),
    f("4-4", 0),
  ],
];

const SUMMARY: Grid = [[n(2026), n(5)], [n(42)]];

/** Numeric postcodes and accounts: DE 1234 and US 2134 lost zeros, AT 1010 is whole. */
const NUMERIC: Grid = [
  ["name", "address1", "zip code", "country", "account no"].map(s),
  [s("Beispiel Logistik GmbH"), s("Musterallee 1"), n(1234), s("DE"), n(12345678)],
  [s("Example Freight Inc"), s("1 Sample Road"), n(2134), s("US"), n(345678)],
  [s("Muster Handel GmbH"), s("Probegasse 3"), n(1010), s("AT"), n(87654321)],
  [s("Exemplo Comércio Lda"), s("Rua do Exemplo 9"), s("4000-322"), s("PT"), s("00123456")],
];

/** The workbook that the refused formats (.xls, .xlsb, .xlsm, .ods) are written from. */
const SIMPLE: Grid = [
  ["name", "address1", "country"].map(s),
  [s("Muster Werkzeug GmbH"), s("Beispielweg 12"), s("DE")],
];

const write = (wb: XLSX.WorkBook, bookType: XLSX.BookType): Uint8Array =>
  new Uint8Array(XLSX.write(wb, { type: "array", bookType, compression: true }) as ArrayBuffer);

export function buildFixtures(): Record<string, Uint8Array> {
  const twoSheet = book([
    ["Summary", sheet(SUMMARY)],
    ["Suppliers", sheet(SUPPLIERS, [{ s: { r: 0, c: 7 }, e: { r: 0, c: 8 } }])],
  ]);
  const numeric = book([["Postcodes", sheet(NUMERIC)]]);
  const simple = () => book([["Suppliers", sheet(SIMPLE)]]);
  return {
    "two-sheet.xlsx": write(twoSheet, "xlsx"),
    "numeric-postcodes.xlsx": write(numeric, "xlsx"),
    "refused.xls": write(simple(), "xls"),
    "refused.xlsb": write(simple(), "xlsb"),
    "refused.xlsm": write(simple(), "xlsm"),
    "refused.ods": write(simple(), "ods"),
  };
}

const dir = fileURLToPath(new URL(".", import.meta.url));
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes("--check");
  let stale = 0;
  for (const [file, bytes] of Object.entries(buildFixtures())) {
    const path = `${dir}${file}`;
    if (check) {
      if (!existsSync(path) || !Buffer.from(readFileSync(path)).equals(Buffer.from(bytes))) {
        console.error(`stale: ${file}`);
        stale++;
      }
    } else {
      writeFileSync(path, bytes);
    }
  }
  if (stale > 0) process.exit(1);
  console.log(
    `xlsx fixtures: ${Object.keys(buildFixtures()).length} files ${check ? "match" : "written"}`,
  );
}
