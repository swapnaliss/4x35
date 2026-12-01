/**
 * The worker review pass over the gold file (M3-06 scope 5).
 *
 *   npx tsx evals/hand-labelled/scripts/check-gold.ts <gold.jsonl> [--stats] [--log <review-log.md>] [--write-log]
 *
 * Flags over-length values, elements pain.001.001.03 lacks, hybrid violations, values not traceable
 * to the input (P-GOLD-1), duplicate inputs and must-stay-empty conflicts. A flag is open until
 * `review-log.md` (default: next to the gold file) has a row for it with the owner's resolution.
 * Exit 0 only when no flag is open (and, with `--stats`, coverage is met); 1 otherwise; 2 when the
 * gold file cannot be read.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Flag, GoldRecord } from "../schema.js";
import { parseGold } from "./import-labels.js";
import { checkSet } from "./lib/checks.js";
import { appendRows, isResolved, newRows, parseLog } from "./lib/review-log.js";
import { OTHER_COUNTRIES, PARSER_COUNTRIES } from "./places.js";

export const MIN_RECORDS = 150;
export const MIN_PER_PARSER_COUNTRY = 6;
export const MIN_OTHER_COUNTRIES = 5;

export interface Coverage {
  readonly total: number;
  readonly perCountry: ReadonlyMap<string, number>;
  readonly parserShort: readonly string[];
  readonly otherCountries: readonly string[];
  readonly met: boolean;
}

export function coverage(records: readonly GoldRecord[]): Coverage {
  const perCountry = new Map<string, number>();
  for (const r of records) perCountry.set(r.country, (perCountry.get(r.country) ?? 0) + 1);
  const parser = new Set<string>(PARSER_COUNTRIES);
  const parserShort = PARSER_COUNTRIES.filter(
    (cc) => (perCountry.get(cc) ?? 0) < MIN_PER_PARSER_COUNTRY,
  );
  const otherCountries = [...perCountry.keys()].filter((cc) => !parser.has(cc)).sort();
  return {
    total: records.length,
    perCountry,
    parserShort,
    otherCountries,
    met:
      records.length >= MIN_RECORDS &&
      parserShort.length === 0 &&
      otherCountries.length >= MIN_OTHER_COUNTRIES,
  };
}

/** The `--stats` report. Ends with the line `open flags: <n>`. */
export function statsReport(
  path: string,
  records: readonly GoldRecord[],
  flags: readonly Flag[],
  open: readonly Flag[],
): string {
  const cov = coverage(records);
  const parser = new Set<string>(PARSER_COUNTRIES);
  const order = [
    ...PARSER_COUNTRIES,
    ...OTHER_COUNTRIES,
    ...cov.otherCountries.filter((cc) => !(OTHER_COUNTRIES as readonly string[]).includes(cc)),
  ];
  const rows = order
    .filter((cc, i) => order.indexOf(cc) === i)
    .map(
      (cc) => `| ${cc} | ${cov.perCountry.get(cc) ?? 0} | ${parser.has(cc) ? "parser" : "other"} |`,
    );
  const byCode = new Map<string, number>();
  for (const f of open) byCode.set(f.code, (byCode.get(f.code) ?? 0) + 1);
  return [
    `gold: ${path}`,
    `records: ${cov.total}`,
    "",
    "| Country | n | Set |",
    "|---|---|---|",
    ...rows,
    "",
    `coverage: ${cov.met ? "met" : "NOT met"} (records ${cov.total} >= ${MIN_RECORDS}; parser countries under ${MIN_PER_PARSER_COUNTRY}: ${cov.parserShort.length === 0 ? "none" : cov.parserShort.join(" ")}; other countries ${cov.otherCountries.length} >= ${MIN_OTHER_COUNTRIES})`,
    `flags raised: ${flags.length} · resolved: ${flags.length - open.length}`,
    ...[...byCode].map(([code, n]) => `  open ${code}: ${n}`),
    `open flags: ${open.length}`,
  ].join("\n");
}

function main(argv: readonly string[]): number {
  const path = argv[0];
  if (!path || path.startsWith("--")) {
    console.error(
      "usage: check-gold.ts <gold.jsonl> [--stats] [--log <review-log.md>] [--write-log]",
    );
    return 2;
  }
  const i = argv.indexOf("--log");
  const logPath = i >= 0 ? (argv[i + 1] ?? "") : join(dirname(path), "review-log.md");
  let records: GoldRecord[];
  try {
    records = parseGold(readFileSync(path, "utf8"));
  } catch (e) {
    console.error(`check-gold: ${(e as Error).message}`);
    return 2;
  }
  const logText = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
  const log = parseLog(logText);
  const flags = checkSet(records);
  const open = flags.filter((f) => !isResolved(f, log));
  for (const f of open) console.log(`OPEN ${f.id}  ${f.message}`);
  if (argv.includes("--write-log")) {
    const added = newRows(flags, log);
    writeFileSync(logPath, appendRows(logText, added));
    console.log(`check-gold: ${added.length} new row(s) appended to ${logPath}`);
  }
  const stats = argv.includes("--stats");
  if (stats) console.log(statsReport(path, records, flags, open));
  else console.log(`open flags: ${open.length}`);
  const covered = !stats || coverage(records).met;
  return open.length === 0 && covered ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
