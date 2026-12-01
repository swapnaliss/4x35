/**
 * Formula escaping is the single path for new cells (M1-08 scope 8, AC 2's companion). A lint-style
 * check over every product source file: a CSV/XLSX writer (a file under an `export/` folder, a
 * `write*.ts`/`writer*.ts` file, or any file calling a spreadsheet write API) that builds cells must
 * call `escapeCell` or `csvLine` (which escapes). The check runs against the repo and against planted
 * samples, so a writer that builds cells without escaping fails it.
 *
 * Exemption (owner decision on M2-24, PR #108): a raw cell-building call is allowed only when the same
 * or the preceding line carries `// escape-exempt: synthetic input (M2-24)`, and only under
 * `packages/synth/` (the dev-only demo-set generator, whose output stands in for a customer's own
 * input file; escaping would change that input, e.g. `'s-Gravenhage` -> `''s-Gravenhage`). Every
 * other raw call, marked or not, fails. `synth-isolation.test.ts` proves nothing shipped imports
 * that package, so the marker can only ever cover dev-only input generation.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SOURCES = ["apps", "packages", "integrations"];
/** The module that defines the escape itself. */
const ESCAPE_MODULE = "packages/core/src/export/escape-cell.ts";
/** The exemption marker, and the only tree where it counts. */
export const EXEMPT_MARKER = "// escape-exempt: synthetic input (M2-24)";
const EXEMPT_TREE = /^packages\/synth\//;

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

/** True when every cell-building line is marked (same or preceding line) and the file may be exempt. */
function allCallsExempt(path: string, source: string): boolean {
  if (!EXEMPT_TREE.test(path)) return false;
  const lines = source.split("\n");
  return lines.every(
    (line, i) =>
      !BUILDS_CELLS.test(line) ||
      line.includes(EXEMPT_MARKER) ||
      (lines[i - 1] ?? "").includes(EXEMPT_MARKER),
  );
}

/** The writer files that build cells without `escapeCell`/`csvLine` (and are not marked exempt). */
export function unescapedWriters(files: readonly { path: string; source: string }[]): string[] {
  return files
    .filter((f) => f.path !== ESCAPE_MODULE)
    .filter(
      (f) =>
        isWriter(f.path, f.source) &&
        BUILDS_CELLS.test(f.source) &&
        !ESCAPES.test(f.source) &&
        !allCallsExempt(f.path, f.source),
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
        if (/\/src\//.test(path)) out.push({ path, source: readFileSync(full, "utf8") });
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
    // The synth writer stays inside the scan; it passes only through its marked call sites.
    expect(writers.map((f) => f.path)).toContain("packages/synth/src/writers.ts");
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

  it("planted: synth writers are caught unless every raw call is marked, and the marker counts only in synth", () => {
    const join = 'export const line = (c: string[]) => c.join(";");';
    const sheet = "export const ws = (rows: string[][]) => XLSX.utils.aoa_to_sheet(rows);";
    const unmarked = { path: "packages/synth/src/writers.ts", source: `${join}\n${sheet}` };
    expect(unescapedWriters([unmarked])).toEqual([unmarked.path]);
    const halfMarked = {
      path: "packages/synth/src/writers.ts",
      source: `${EXEMPT_MARKER}\n${join}\n${sheet}`,
    };
    expect(unescapedWriters([halfMarked])).toEqual([halfMarked.path]);
    const marked = {
      path: "packages/synth/src/writers.ts",
      source: `${EXEMPT_MARKER}\n${join}\n${sheet} ${EXEMPT_MARKER}`,
    };
    expect(unescapedWriters([marked])).toEqual([]);
    const markedElsewhere = { ...marked, path: "apps/server/src/export/planted.ts" };
    expect(unescapedWriters([markedElsewhere])).toEqual([markedElsewhere.path]);
  });
});
