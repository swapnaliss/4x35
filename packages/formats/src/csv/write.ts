// CSV write-back (M2-01, ADR 0011): a byte splice of the immutable original. Every record's
// original bytes are copied unchanged; only the new cells (delimiter + value, in the file's encoding)
// are inserted before each record's terminator, and the header gains the new column names
// (P-CSV-2). With no new column the output is the original bytes (P-CSV-1). New values pass core
// `escapeCell` first; original cells are never touched. A value the encoding cannot hold is the
// finding `ingest.csv.unencodable_value`: no bytes are produced, nothing becomes `?`.
import { escapeCell } from "@4x35/core";
import { parseCsv } from "./parse.js";
import { canEncode, encodeRaw } from "./text.js";
import { CSV_FINDINGS, type CsvFinding, type CsvFormat, type ParsedRow } from "./types.js";

export type WriteResult =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly findings: readonly CsvFinding[] };

/** Quotes one escaped cell when the format quotes every cell or the cell needs it. */
export function quoteCell(value: string, format: CsvFormat): string {
  const q = format.quote;
  const needs =
    format.quoteAll ||
    value.includes(format.delimiter) ||
    value.includes(q) ||
    value.includes("\r") ||
    value.includes("\n");
  return needs ? `${q}${value.replaceAll(q, q + q)}${q}` : value;
}

/**
 * @param newColumns   names of the appended columns (header extension)
 * @param valuesByRow  record number (header = 1, as `ParsedRow.index`) → values, one per new
 *                     column; a missing row or value is an empty cell
 */
export function writeCsv(
  originalBytes: Uint8Array,
  format: CsvFormat,
  newColumns: readonly string[],
  valuesByRow: ReadonlyMap<number, readonly string[]>,
): WriteResult {
  if (newColumns.length === 0) return { ok: true, bytes: originalBytes.slice() };
  const table = parseCsv(originalBytes, format);
  const width = table.headers.length;
  const findings: CsvFinding[] = [];
  const inserts: { at: number; bytes: Uint8Array }[] = [];
  const emptyCell = format.quoteAll ? `${format.quote}${format.quote}` : "";

  const append = (row: ParsedRow, values: readonly string[]) => {
    const pad = Math.max(0, width - row.cells.length);
    let segment = `${format.delimiter}${emptyCell}`.repeat(pad);
    values.forEach((value, i) => {
      const cell = quoteCell(escapeCell(value), format);
      if (!canEncode(cell, format.encoding)) {
        findings.push({
          code: CSV_FINDINGS.unencodableValue,
          row: row.index,
          column: Math.max(width, row.cells.length) + i,
        });
      }
      segment += `${format.delimiter}${cell}`;
    });
    inserts.push({ at: row.contentEnd, bytes: encodeRaw(segment, format.encoding) });
  };

  append(table.header, newColumns);
  for (const row of table.rows) {
    const given = valuesByRow.get(row.index) ?? [];
    append(
      row,
      newColumns.map((_, i) => given[i] ?? ""),
    );
  }
  if (findings.length > 0) return { ok: false, findings };

  const total = originalBytes.length + inserts.reduce((n, x) => n + x.bytes.length, 0);
  const out = new Uint8Array(total);
  let from = 0;
  let to = 0;
  for (const x of inserts) {
    out.set(originalBytes.subarray(from, x.at), to);
    to += x.at - from;
    out.set(x.bytes, to);
    to += x.bytes.length;
    from = x.at;
  }
  out.set(originalBytes.subarray(from), to);
  return { ok: true, bytes: out };
}
