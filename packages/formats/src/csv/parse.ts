// CSV parsing (M2-01, ADR 0011): papaparse 5.7.1 tokenises the decoded text with the detected
// delimiter, quote and EOL (nothing auto-detected), one record per step. Each record's
// `meta.cursor` is where it ends in the text, so its byte range in the original file is the byte
// length of the text before it (plus the BOM). Quoted multi-line fields stay one record.
import Papa from "papaparse";
import { bomOf, byteLength, decodeCsvText } from "./text.js";
import {
  CSV_FINDINGS,
  type CsvFinding,
  type CsvFormat,
  type ParsedRow,
  type ParsedTable,
} from "./types.js";

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** Parses the file in its format. Never throws on content: problems are findings with the row. */
export function parseCsv(bytes: Uint8Array, format: CsvFormat): ParsedTable {
  const text = decodeCsvText(bytes, format);
  const bomLength = format.bom ? (bomOf(format.encoding)?.length ?? 0) : 0;
  const findings: CsvFinding[] = [];
  const records: ParsedRow[] = [];
  let index = 0;
  let charPos = 0;
  let bytePos = bomLength;
  Papa.parse<string[]>(text, {
    delimiter: format.delimiter,
    quoteChar: format.quote,
    escapeChar: format.quote,
    newline: format.eol,
    header: false,
    skipEmptyLines: false,
    dynamicTyping: false,
    step: (result) => {
      const end = result.meta.cursor;
      if (end <= charPos) return; // papaparse's empty tail after the last terminator
      const raw = text.slice(charPos, end);
      const rawBytes = byteLength(raw, format.encoding);
      const eolBytes = raw.endsWith(format.eol) ? byteLength(format.eol, format.encoding) : 0;
      index++;
      const cells = result.data;
      const row: ParsedRow = {
        index,
        cells,
        byteRange: { start: bytePos, end: bytePos + rawBytes },
        contentEnd: bytePos + rawBytes - eolBytes,
      };
      charPos = end;
      bytePos += rawBytes;
      if (result.errors.some((e) => e.type === "Quotes")) {
        findings.push({ code: CSV_FINDINGS.malformedQuotes, row: index });
      }
      cells.forEach((cell, column) => {
        if (cell.includes("\u0000")) {
          findings.push({ code: CSV_FINDINGS.nulCharacter, row: index, column });
        }
        if (LONE_SURROGATE.test(cell)) {
          findings.push({ code: CSV_FINDINGS.unpairedSurrogate, row: index, column });
        }
      });
      if (index === 1 || !isBlank(cells)) records.push(row);
    },
  });
  const [header, ...rows] = records;
  const head: ParsedRow = header ?? {
    index: 1,
    cells: [],
    byteRange: { start: bomLength, end: bomLength },
    contentEnd: bomLength,
  };
  return { headers: head.cells, header: head, rows, findings };
}

/** A blank record: one empty field (an empty line). */
export function isBlank(cells: readonly string[]): boolean {
  return cells.length === 1 && cells[0] === "";
}
