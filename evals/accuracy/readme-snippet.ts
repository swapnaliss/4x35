/**
 * Copies `evals/reports/accuracy.md` into the README's Accuracy section (M3-07, AC 4), so no number
 * is typed by hand. The section's body sits between two markers and equals the report byte for byte.
 *
 *   npx tsx evals/accuracy/readme-snippet.ts README.md           write the section
 *   npx tsx evals/accuracy/readme-snippet.ts --check README.md   exit 1 when it differs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const BEGIN = "<!-- accuracy:begin -->";
export const END = "<!-- accuracy:end -->";
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const REPORT_MD = join(ROOT, "evals/reports/accuracy.md");

/** The text between the markers, or null when the README has no complete marker pair. */
export function section(readme: string): string | null {
  const b = readme.indexOf(BEGIN);
  const e = readme.indexOf(END);
  if (b < 0 || e < 0 || e < b) return null;
  return readme.slice(b + BEGIN.length + 1, e);
}

/** The README with the section between the markers replaced by `report`. */
export function withSection(readme: string, report: string): string {
  const b = readme.indexOf(BEGIN);
  const e = readme.indexOf(END);
  if (b < 0 || e < 0 || e < b) {
    throw new Error(`readme-snippet: the README needs ${BEGIN} and ${END} in its Accuracy section`);
  }
  return `${readme.slice(0, b + BEGIN.length)}\n${report}${readme.slice(e)}`;
}

/** Returns the exit code: 0 in sync (or written), 1 when `--check` finds a difference. */
export function run(argv: readonly string[], reportPath = REPORT_MD): number {
  const check = argv.includes("--check");
  const target = argv.find((a) => !a.startsWith("--"));
  if (!target) {
    process.stderr.write("usage: readme-snippet.ts [--check] README.md\n");
    return 2;
  }
  const readmePath = resolve(target);
  const readme = readFileSync(readmePath, "utf8");
  const report = readFileSync(reportPath, "utf8");
  if (check) {
    if (section(readme) === report) {
      process.stdout.write("readme-snippet: the README Accuracy section matches accuracy.md\n");
      return 0;
    }
    process.stderr.write(
      "readme-snippet: the README Accuracy section differs from evals/reports/accuracy.md; run `npx tsx evals/accuracy/readme-snippet.ts README.md`\n",
    );
    return 1;
  }
  writeFileSync(readmePath, withSection(readme, report));
  process.stdout.write(`readme-snippet: wrote the Accuracy section of ${target}\n`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2));
}
