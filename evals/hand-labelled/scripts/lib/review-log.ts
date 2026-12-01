/**
 * `review-log.md`: every flag `check-gold` raised and the owner's resolution, as a Markdown table
 * `| Flag | What | Resolution |`. A row id may use `*` as a glob (`*:v03.unavailable:*`). A flag is
 * resolved when a row matches it and that row's resolution is not empty. The tool appends rows with an
 * empty resolution; only the owner writes resolutions.
 */
import type { Flag } from "../../schema.js";

export interface LogRow {
  readonly id: string;
  readonly what: string;
  readonly resolution: string;
}

export const LOG_HEADER = [
  "# Review log: hand-labelled set v1",
  "",
  "Every flag `check-gold.ts` raised and how the owner resolved it. Rows are appended by",
  "`check-gold.ts --write-log` with an empty resolution; the owner writes every resolution (fix the",
  "sheet and re-import, or state why the label stands). A row id may use `*` as a glob.",
  "",
  "| Flag | What | Resolution |",
  "|---|---|---|",
].join("\n");

const unescapeCell = (s: string) => s.replaceAll("\\|", "|").trim();
const escapeCell = (s: string) => s.replaceAll("|", "\\|").replaceAll("\n", " ");

/** Table rows of the log (header and separator rows skipped). */
export function parseLog(text: string): LogRow[] {
  const rows: LogRow[] = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("|")) continue;
    const cells = t
      .slice(1, t.endsWith("|") ? -1 : undefined)
      .split(/(?<!\\)\|/u)
      .map(unescapeCell);
    const [id, what = "", resolution = ""] = cells;
    if (!id || id === "Flag" || /^-+$/u.test(id)) continue;
    rows.push({ id: id.replaceAll("`", ""), what, resolution });
  }
  return rows;
}

function globMatches(pattern: string, id: string): boolean {
  const re = new RegExp(
    `^${pattern
      .split("*")
      .map((p) => p.replace(/[.+?^${}()|[\]\\]/gu, "\\$&"))
      .join(".*")}$`,
    "u",
  );
  return re.test(id);
}

export function isResolved(flag: Flag, rows: readonly LogRow[]): boolean {
  return rows.some((r) => r.resolution.length > 0 && globMatches(r.id, flag.id));
}

/** Rows to append for flags that have no row yet (exact or glob). Never touches existing rows. */
export function newRows(flags: readonly Flag[], rows: readonly LogRow[]): string[] {
  return flags
    .filter((f) => !rows.some((r) => globMatches(r.id, f.id)))
    .map((f) => `| \`${f.id}\` | ${escapeCell(f.message)} |  |`);
}

export function appendRows(text: string, added: readonly string[]): string {
  const base = text.trim().length === 0 ? LOG_HEADER : text.replace(/\n+$/u, "");
  return added.length === 0 ? `${base}\n` : `${base}\n${added.join("\n")}\n`;
}
