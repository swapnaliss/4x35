// Which spreadsheet format a file is (M2-02 scope 3): only `.xlsx` is accepted. Reads the ZIP central
// directory (core's `readZipDirectory`, the M1-08 guard's reader) and inflates one small part,
// `[Content_Types].xml`, with an output cap, so a refused file costs no full decompression.
//   OLE2 compound file magic (BIFF workbook)                    → xls
//   ZIP with xl/workbook.bin                                     → xlsb
//   ZIP with mimetype + content.xml, no [Content_Types].xml      → ods
//   ZIP with xl/vbaProject.bin or a macroEnabled main type       → xlsm
//   ZIP with [Content_Types].xml + xl/workbook.xml, sheet main   → xlsx
// Anything else is `undefined` (not a spreadsheet this codec knows).
import { inflateRawSync } from "node:zlib";
import { readZipDirectory, type ZipEntry } from "@4x35/core";
import type { WorkbookFormat } from "./types.js";

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
const LOCAL_HEADER_SIG = 0x04034b50;
/** `[Content_Types].xml` is a few kB; a larger one is not read. */
const CONTENT_TYPES_CAP = 1024 * 1024;

const XLSX_MAIN = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
const XLSM_MAIN = "application/vnd.ms-excel.sheet.macroenabled.main+xml";

const u16 = (b: Uint8Array, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, at: number) =>
  ((b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16)) + (b[at + 3] ?? 0) * 2 ** 24;

/** One entry's bytes (stored or deflated), or undefined when it cannot be read within `cap`. */
export function readZipEntry(
  bytes: Uint8Array,
  entry: ZipEntry,
  cap: number,
): Uint8Array | undefined {
  if (entry.uncompressed > cap) return undefined;
  const at = entry.offset;
  if (at + 30 > bytes.length || u32(bytes, at) !== LOCAL_HEADER_SIG) return undefined;
  const start = at + 30 + u16(bytes, at + 26) + u16(bytes, at + 28);
  const end = start + entry.compressed;
  if (end > bytes.length) return undefined;
  const data = bytes.subarray(start, end);
  if (entry.method === 0) return data;
  if (entry.method !== 8) return undefined;
  try {
    return new Uint8Array(inflateRawSync(data, { maxOutputLength: cap }));
  } catch {
    return undefined;
  }
}

/** The spreadsheet format of the bytes, by content alone. */
export function classifyWorkbook(bytes: Uint8Array): WorkbookFormat | undefined {
  if (OLE2_MAGIC.every((b, i) => bytes[i] === b)) return "xls";
  const dir = readZipDirectory(bytes);
  if ("code" in dir) return undefined;
  const byName = new Map(dir.entries.map((e) => [e.name, e]));
  if (byName.has("xl/workbook.bin")) return "xlsb";
  const types = byName.get("[Content_Types].xml");
  if (!types) return byName.has("mimetype") && byName.has("content.xml") ? "ods" : undefined;
  if (!byName.has("xl/workbook.xml")) return undefined;
  if (byName.has("xl/vbaProject.bin")) return "xlsm";
  const xml = readZipEntry(bytes, types, CONTENT_TYPES_CAP);
  if (!xml) return undefined;
  const text = new TextDecoder("utf-8", { fatal: false }).decode(xml).toLowerCase();
  if (text.includes(XLSM_MAIN)) return "xlsm";
  return text.includes(XLSX_MAIN) ? "xlsx" : undefined;
}
