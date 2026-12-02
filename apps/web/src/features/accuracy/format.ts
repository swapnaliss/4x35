// Pure formatting for the accuracy page (M3-07, docs/design/screens/accuracy.md "Data").
import { i18n } from "../../i18n";
import type { Accuracy, AccuracyReport } from "../../lib/api";

/** The page reads report format 1 only; any other version is shown as unsupported, never guessed. */
export function isSupported(report: Accuracy["report"]): report is AccuracyReport {
  return report !== null && report.schemaVersion === 1;
}

/** A rounded percentage (`pct` is already one decimal) in the page locale, e.g. "42.1%". */
export function formatPct(pct: number): string {
  return new Intl.NumberFormat(i18n.language, {
    style: "percent",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(pct / 100);
}

/** A count with the locale's grouping. */
export function formatCount(n: number): string {
  return new Intl.NumberFormat(i18n.language).format(n);
}

/** A region's name in the page locale, or undefined when the code is not one the browser knows. */
export function countryName(code: string): string | undefined {
  try {
    const name = new Intl.DisplayNames(i18n.language, { type: "region", fallback: "none" }).of(
      code,
    );
    return name && name !== code ? name : undefined;
  } catch {
    return undefined;
  }
}

/** Rows sorted by their localised country name (unknown codes by the code itself). */
export function byCountryName<T extends { country: string }>(rows: readonly T[]): T[] {
  const key = (r: T) => countryName(r.country) ?? r.country;
  return [...rows].sort((a, b) => key(a).localeCompare(key(b), i18n.language));
}

/** Whole minutes and remaining seconds, both rounded down. */
export function splitDuration(seconds: number): { minutes: number; seconds: number } {
  const whole = Math.floor(seconds);
  return { minutes: Math.floor(whole / 60), seconds: whole % 60 };
}

const DIRTY = "-dirty";

/** The commit as the report line shows it: 7 characters, and whether it can link to GitHub. */
export function commitParts(commit: string): { short: string; linkable: boolean } {
  const dirty = commit.endsWith(DIRTY);
  const sha = dirty ? commit.slice(0, -DIRTY.length) : commit;
  return {
    short: `${sha.slice(0, 7)}${dirty ? DIRTY : ""}`,
    linkable: !dirty && /^[0-9a-f]{7,40}$/.test(sha),
  };
}

export const COMMIT_URL = "https://github.com/swapnaliss/4x35/commit/";
