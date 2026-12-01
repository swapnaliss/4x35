/**
 * Formula escaping is the single path for new cells (M1-08 scope 8, AC 2's companion). A lint-style
 * check over every product source file: a CSV/XLSX writer (a file under an `export/` folder, a
 * `write*.ts`/`writer*.ts` file, or any file calling a spreadsheet write API) that builds cells must
 * call `escapeCell` or `csvLine` (which escapes). The check runs against the repo and against planted
 * samples, so a writer that builds cells without escaping fails it.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SOURCES = ["apps", "packages", "integrations"];
/** The module that defines the escape itself. */
const ESCAPE_MODULE = "packages/core/src/export/escape-cell.ts";
/**
 * Not product code: the M2-24 demo-set generator writes synthetic *input* files that stand in for a
 * customer's own master list (it is not in the image). Escaping would change the input itself, e.g.
 * the GeoNames town `'s-Gravenhage` would become `''s-Gravenhage`.
 */
const NOT_PRODUCT = /^packages\/synth\//;

const XLSX_WRITE =
  /\b(aoa_to_sheet|json_to_sheet|sheet_add_aoa|sheet_add_json|writeFile|XLSX\.write|utils\.book_new)\b/;
/** Cell building: joining cells with a delimiter, quoting a cell, or a spreadsheet write call. */
const BUILDS_CELLS =
  /\.join\(\s*(["'`][,;\t|]["'`]|["'`]\\t["'`]|[A-Za-z_.]*delimiter)\s*\)|\bquote(Csv|Cell)\(|\b(aoa_to_sheet|json_to_sheet|sheet_add_aoa|sheet_add_json)\b/;
const ESCAPES = /\b(escapeCell|csvLine)\(/;

export function isWriter(path: string, source: string): boolean {
  return (
    /(^|\/)export\//.test(path) ||
    /(^|\/)write[^/]*\.ts$|(^|\/)writer[^/]*\.ts$/.test(path) ||
    XLSX_WRITE.test(source)
  );
}

/** The writer files that build cells without `escapeCell`/`csvLine`. */
export function unescapedWriters(files: readonly { path: string; source: string }[]): string[] {
  return files
    .filter((f) => f.path !== ESCAPE_MODULE)
    .filter(
      (f) => isWriter(f.path, f.source) && BUILDS_CELLS.test(f.source) && !ESCAPES.test(f.source),
    )
    .map((f) => f.path);
}

function productSources(): { path: string; source: string }[] {
  const out: { path: string; source: string }[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === "dist" || name.startsWith(".")) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.tsx?$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name)) {
        const path = relative(ROOT, full).replaceAll("\\", "/");
        if (/\/src\//.test(path) && !NOT_PRODUCT.test(path))
          out.push({ path, source: readFileSync(full, "utf8") });
      }
    }
  };
  for (const s of SOURCES) walk(join(ROOT, s));
  return out;
}

describe("escapeCell is the single function every CSV/XLSX writer uses (M1-08)", () => {
  it("no product writer builds cells without escapeCell or csvLine", () => {
    const files = productSources();
    const writers = files.filter((f) => isWriter(f.path, f.source));
    expect(writers.map((f) => f.path)).toContain("apps/server/src/export/build.ts");
    expect(unescapedWriters(files)).toEqual([]);
    console.log(
      `escape-writers: ${writers.length} writer files checked: ${writers.map((f) => f.path).join(", ")}`,
    );
  });

  it("planted: a writer joining cells without escaping is caught", () => {
    const planted = [
      {
        path: "apps/server/src/export/planted.ts",
        source: 'export const line = (cells: string[]) => cells.join(",");',
      },
      {
        path: "packages/formats/src/xlsx/write.ts",
        source: "export const ws = (rows: string[][]) => XLSX.utils.aoa_to_sheet(rows);",
      },
      {
        path: "packages/formats/src/csv/writer-tsv.ts",
        source: "export const l = (c: string[], f: { delimiter: string }) => c.join(f.delimiter);",
      },
    ];
    expect(unescapedWriters(planted)).toEqual(planted.map((p) => p.path));
    const fixed = planted.map((p) => ({
      ...p,
      source: `${p.source}\nconst safe = escapeCell(x);`,
    }));
    expect(unescapedWriters(fixed)).toEqual([]);
  });
});
