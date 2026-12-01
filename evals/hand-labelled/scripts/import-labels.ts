/**
 * Import the owner's filled labelling sheet into `v1/gold.jsonl` (M3-06 scope 4).
 *
 *   npx tsx evals/hand-labelled/scripts/import-labels.ts <labelling-sheet.xlsx> --labelled-by owner \
 *     [--labelled-at 2026-12-02] [--candidates <csv>] [--out <gold.jsonl>]
 *
 * The input lines, name, country and error types come from `candidates.csv` (the sheet's copies must
 * match it); the sheet supplies only the labels. A blank cell is an expected empty value. A value is
 * never trimmed or rewritten: a label with leading or trailing whitespace is an error to fix in the
 * sheet. Any error stops the import and no file is written.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type CandidateRow,
  GOLD_VERSION,
  type GoldRecord,
  GoldRecordSchema,
  LABEL_ELEMENTS,
  type LabelElement,
  LabelElementSchema,
} from "../schema.js";
import { CANDIDATES_PATH } from "./draft-candidates.js";
import { readCandidates } from "./export-sheet.js";
import { H, readLabelRows, S, type SheetRow } from "./lib/sheet.js";

export const GOLD_PATH = fileURLToPath(new URL("../v1/gold.jsonl", import.meta.url));

export interface ImportError {
  /** 1-based sheet row (the header is row 1). */
  readonly row: number;
  readonly id: string;
  readonly reason: string;
}

export interface ImportResult {
  readonly records: GoldRecord[];
  readonly errors: ImportError[];
  readonly dropped: string[];
  readonly unlabelled: string[];
}

const isBlank = (s: string | undefined) => s === undefined || s.trim().length === 0;
const yes = (s: string | undefined) => !isBlank(s) && /^(y|yes)$/iu.test((s ?? "").trim());

/** The input lines of a candidate, trailing empty lines removed. */
export function candidateLines(c: CandidateRow): string[] {
  const lines = [c.line1, c.line2, c.line3, c.line4];
  while (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function elementList(cell: string | undefined, column: string, errors: string[]): LabelElement[] {
  if (isBlank(cell)) return [];
  const out: LabelElement[] = [];
  for (const token of (cell ?? "").split(/[\s,;]+/u).filter((t) => t.length > 0)) {
    const parsed = LabelElementSchema.safeParse(token);
    if (parsed.success) {
      if (!out.includes(parsed.data)) out.push(parsed.data);
    } else
      errors.push(`${column}: "${token}" is not an element name (${LABEL_ELEMENTS.join(" ")})`);
  }
  return LABEL_ELEMENTS.filter((el) => out.includes(el));
}

function value(cell: string | undefined, column: string, errors: string[]): string | undefined {
  if (isBlank(cell)) return undefined;
  const v = cell ?? "";
  if (v !== v.trim())
    errors.push(
      `${column}: "${v}" has leading or trailing whitespace; fix the cell (values are never trimmed)`,
    );
  return v;
}

function fields(row: SheetRow, col: (el: LabelElement) => string, errors: string[]) {
  const out: Partial<Record<LabelElement, string>> = {};
  for (const el of LABEL_ELEMENTS) {
    const v = value(row[col(el)], col(el), errors);
    if (v !== undefined) out[el] = v;
  }
  return out;
}

export function importLabels(
  rows: readonly SheetRow[],
  candidates: readonly CandidateRow[],
  opts: { readonly labelledBy: string; readonly labelledAt: string },
): ImportResult {
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const records: GoldRecord[] = [];
  const errors: ImportError[] = [];
  const dropped: string[] = [];
  const unlabelled: string[] = [];
  const seen = new Set<string>();
  const importRow = (row: SheetRow, sheetRow: number): void => {
    const id = (row.id ?? "").trim();
    const fail = (reason: string): void => {
      errors.push({ row: sheetRow, id, reason });
    };
    const c = byId.get(id);
    if (!c) {
      fail(`unknown candidate id "${id}"`);
      return;
    }
    if (seen.has(id)) {
      fail(`candidate ${id} appears twice`);
      return;
    }
    seen.add(id);
    const edited = (["line1", "line2", "line3", "line4", "name", "country"] as const).filter(
      (k) => (row[k] ?? "") !== c[k],
    );
    if (edited.length > 0) {
      fail(`${edited.join(", ")} differ from candidates.csv; input columns must not be edited`);
      return;
    }
    if (yes(row.drop)) {
      dropped.push(id);
      return;
    }
    const rowErrors: string[] = [];
    const structured = fields(row, S, rowErrors);
    const same = yes(row.hybrid_same_as_structured);
    const hybridOwn = fields(row, H, rowErrors);
    const adrLine = ["H_AdrLine1", "H_AdrLine2"].flatMap((col) => {
      const v = value(row[col], col, rowErrors);
      return v === undefined ? [] : [v];
    });
    if (same && (Object.keys(hybridOwn).length > 0 || adrLine.length > 0)) {
      rowErrors.push(
        "hybrid_same_as_structured is Y but H_ columns are filled; use one or the other",
      );
    }
    const labelled =
      Object.keys(structured).length > 0 ||
      Object.keys(hybridOwn).length > 0 ||
      adrLine.length > 0 ||
      same;
    if (!labelled && rowErrors.length === 0) {
      unlabelled.push(id);
      return;
    }
    const mustStayEmpty = elementList(row.must_stay_empty, "must_stay_empty", rowErrors);
    const datasetElements = elementList(row.dataset_elements, "dataset_elements", rowErrors);
    const note = isBlank(row.owner_note) ? undefined : (row.owner_note ?? "").trim();
    const candidate = {
      id,
      version: GOLD_VERSION,
      country: c.country,
      templateId: c.template_id,
      errorTypes: c.error_types.split(";"),
      name: c.name,
      lines: candidateLines(c),
      structured,
      hybrid: { fields: same ? { ...structured } : hybridOwn, adrLine },
      mustStayEmpty,
      datasetElements,
      labelledBy: opts.labelledBy,
      labelledAt: opts.labelledAt,
      ...(note === undefined ? {} : { note }),
    };
    const parsed = GoldRecordSchema.safeParse(candidate);
    if (!parsed.success) {
      for (const issue of parsed.error.issues)
        rowErrors.push(`${issue.path.join(".")}: ${issue.message}`);
    }
    if (rowErrors.length > 0) {
      for (const reason of rowErrors) fail(reason);
      return;
    }
    if (parsed.success) records.push(parsed.data);
  };
  for (const [i, row] of rows.entries()) importRow(row, i + 2);
  records.sort((a, b) => a.id.localeCompare(b.id));
  return { records, errors, dropped, unlabelled };
}

/** Serialise records as JSON Lines, keys in schema order, elements in ISO order. */
export function goldJsonl(records: readonly GoldRecord[]): string {
  const ordered = (f: GoldRecord["structured"]) =>
    Object.fromEntries(LABEL_ELEMENTS.flatMap((el) => (f[el] === undefined ? [] : [[el, f[el]]])));
  return records
    .map((r) =>
      JSON.stringify({
        id: r.id,
        version: r.version,
        country: r.country,
        templateId: r.templateId,
        errorTypes: r.errorTypes,
        name: r.name,
        lines: r.lines,
        structured: ordered(r.structured),
        hybrid: { fields: ordered(r.hybrid.fields), adrLine: r.hybrid.adrLine },
        mustStayEmpty: r.mustStayEmpty,
        datasetElements: r.datasetElements,
        labelledBy: r.labelledBy,
        labelledAt: r.labelledAt,
        ...(r.note === undefined ? {} : { note: r.note }),
      }),
    )
    .map((l) => `${l}\n`)
    .join("");
}

/** Parse a gold file; throws with the line number on a malformed or invalid line. */
export function parseGold(text: string): GoldRecord[] {
  return text
    .split("\n")
    .map((line, i) => [line, i + 1] as const)
    .filter(([line]) => line.trim().length > 0)
    .map(([line, n]) => {
      let json: unknown;
      try {
        json = JSON.parse(line);
      } catch (e) {
        throw new Error(`gold line ${n}: not JSON (${(e as Error).message})`);
      }
      const parsed = GoldRecordSchema.safeParse(json);
      if (!parsed.success)
        throw new Error(
          `gold line ${n}: ${parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`,
        );
      return parsed.data;
    });
}

/** The inverse of the importer for one record (used by the P3 round-trip property and the tests). */
export function recordToSheetRow(r: GoldRecord): SheetRow {
  const row: SheetRow = {
    id: r.id,
    country: r.country,
    line1: r.lines[0] ?? "",
    line2: r.lines[1] ?? "",
    line3: r.lines[2] ?? "",
    line4: r.lines[3] ?? "",
    name: r.name,
    error_types: r.errorTypes.join(";"),
    drop: "",
    hybrid_same_as_structured: "",
    H_AdrLine1: r.hybrid.adrLine[0] ?? "",
    H_AdrLine2: r.hybrid.adrLine[1] ?? "",
    must_stay_empty: r.mustStayEmpty.join(" "),
    dataset_elements: r.datasetElements.join(" "),
    owner_note: r.note ?? "",
  };
  for (const el of LABEL_ELEMENTS) {
    row[S(el)] = r.structured[el] ?? "";
    row[H(el)] = r.hybrid.fields[el] ?? "";
  }
  return row;
}

export function recordToCandidate(r: GoldRecord): CandidateRow {
  return {
    id: r.id,
    country: r.country,
    template_id: r.templateId,
    error_types: r.errorTypes.join(";"),
    name: r.name,
    line1: r.lines[0] ?? "",
    line2: r.lines[1] ?? "",
    line3: r.lines[2] ?? "",
    line4: r.lines[3] ?? "",
  };
}

function main(argv: readonly string[]): number {
  const arg = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const sheet = argv[0];
  const labelledBy = arg("--labelled-by");
  if (!sheet || sheet.startsWith("--") || !labelledBy) {
    console.error(
      "usage: import-labels.ts <labelling-sheet.xlsx> --labelled-by <who> [--labelled-at YYYY-MM-DD] [--candidates <csv>] [--out <jsonl>]",
    );
    return 2;
  }
  const labelledAt = arg("--labelled-at") ?? new Date().toISOString().slice(0, 10);
  const out = arg("--out") ?? GOLD_PATH;
  const rows = readLabelRows(new Uint8Array(readFileSync(sheet)));
  const result = importLabels(rows, readCandidates(arg("--candidates") ?? CANDIDATES_PATH), {
    labelledBy,
    labelledAt,
  });
  if (result.errors.length > 0) {
    for (const e of result.errors) console.error(`row ${e.row} (${e.id}): ${e.reason}`);
    console.error(`import-labels: ${result.errors.length} error(s); nothing written`);
    return 1;
  }
  writeFileSync(out, goldJsonl(result.records));
  console.log(
    `import-labels: ${result.records.length} records -> ${out} · dropped ${result.dropped.length} · not labelled (skipped) ${result.unlabelled.length}`,
  );
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
