/**
 * Export the candidates to the owner's labelling sheet (M3-06 scope 3). The sheet is working data,
 * never committed: the exporter refuses a path inside the git work tree unless git ignores it.
 *
 *   npx tsx evals/hand-labelled/scripts/export-sheet.ts [--candidates <csv>] [--out <xlsx>]
 *
 * `--out` defaults to `$TMPDIR/labelling-sheet.xlsx`.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type CandidateRow, CandidateRowSchema } from "../schema.js";
import { CANDIDATES_PATH } from "./draft-candidates.js";
import { parseCsvRecords } from "./lib/csv.js";
import { candidateToSheetRow, workbookBytes } from "./lib/sheet.js";

export function readCandidates(path: string = CANDIDATES_PATH): CandidateRow[] {
  return parseCsvRecords(readFileSync(path, "utf8")).map((r, i) => {
    const parsed = CandidateRowSchema.safeParse(r);
    if (!parsed.success) throw new Error(`${path} row ${i + 2}: ${parsed.error.message}`);
    return parsed.data;
  });
}

/** Whether `path` would be tracked by git: inside a work tree and not ignored. */
export function wouldBeTracked(path: string): boolean {
  const abs = resolve(path);
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    cwd: dirname(abs),
    encoding: "utf8",
  });
  if (top.status !== 0) return false;
  const ignored = spawnSync("git", ["check-ignore", "-q", abs], { cwd: dirname(abs) });
  return ignored.status !== 0;
}

export function exportSheet(candidates: readonly CandidateRow[], out: string): void {
  if (wouldBeTracked(out)) {
    throw new Error(
      `${out} is inside the git work tree and not ignored; the labelling sheet is never committed`,
    );
  }
  writeFileSync(out, workbookBytes(candidates.map(candidateToSheetRow)));
}

function main(argv: readonly string[]): void {
  const arg = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const candidates = readCandidates(arg("--candidates") ?? CANDIDATES_PATH);
  const out = arg("--out") ?? join(process.env.TMPDIR ?? tmpdir(), "labelling-sheet.xlsx");
  exportSheet(candidates, out);
  console.log(`export-sheet: ${candidates.length} rows -> ${out}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2));
}
