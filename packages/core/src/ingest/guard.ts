/**
 * Upload guard (M1-08, `.kiro/specs/security-baseline/`): pure checks on an upload's bytes, run by
 * every upload route before anything parses the file. The format is sniffed from the content, never
 * from the file name, and must match the declared kind. XML with a DTD or an entity declaration is
 * refused (no XXE, no entity expansion). A ZIP (XLSX) is checked from its central directory before
 * any entry is inflated: entry count, total uncompressed size, compression ratio and entry paths.
 *
 * The guard reads bytes only; it never decompresses or decodes beyond what sniffing needs, so a
 * hostile file costs one linear scan at most.
 */

export const UPLOAD_KINDS = ["csv", "xlsx", "pain001", "mt101"] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

export const GUARD_LIMITS = Object.freeze({
  /** Largest upload, in bytes (R1). */
  maxBytes: 10 * 1024 * 1024,
  /** Most entries a ZIP's central directory may list. */
  maxZipEntries: 1_000,
  /** Largest total uncompressed size of a ZIP's entries, in bytes. */
  maxZipUncompressed: 100 * 1024 * 1024,
  /** Largest total uncompressed : compressed ratio of a ZIP. */
  maxZipRatio: 100,
});

/** Data rows a batch may hold (R1); more fails the batch with `rows.limit`. */
export const MAX_DATA_ROWS = 20_000;
export const ROWS_LIMIT_REASON = "rows.limit";

export const GUARD_CODES = [
  "upload.empty",
  "upload.too_large",
  "upload.unknown_format",
  "upload.kind_mismatch",
  "xml.doctype",
  "xml.entity",
  "zip.malformed",
  "zip.too_many_entries",
  "zip.too_large_uncompressed",
  "zip.ratio",
  "zip.unsafe_path",
  "zip.not_xlsx",
] as const;
export type GuardCode = (typeof GUARD_CODES)[number];

export type GuardResult =
  | { readonly ok: true; readonly kind: UploadKind }
  | { readonly ok: false; readonly code: GuardCode };

export interface GuardLimits {
  readonly maxBytes: number;
  readonly maxZipEntries: number;
  readonly maxZipUncompressed: number;
  readonly maxZipRatio: number;
}

/** The declared kind from a file name's extension, or undefined when the extension says nothing. */
export function kindFromFileName(name: string | undefined): UploadKind | undefined {
  const m = /\.([A-Za-z0-9]+)$/.exec(name ?? "");
  switch (m?.[1]?.toLowerCase()) {
    case "csv":
    case "tsv":
    case "txt":
      return "csv";
    // M2-02: the other spreadsheet formats declare a workbook too, so the ZIP checks run on them
    // first; the route then refuses each one by its own problem type (`classifyWorkbook`).
    case "xlsx":
    case "xls":
    case "xlsb":
    case "xlsm":
    case "ods":
      return "xlsx";
    case "xml":
      return "pain001";
    case "mt101":
    case "fin":
    case "mt":
      return "mt101";
    default:
      return undefined;
  }
}

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;

function startsWith(bytes: Uint8Array, prefix: readonly number[], at = 0): boolean {
  if (bytes.length < at + prefix.length) return false;
  return prefix.every((b, i) => bytes[at + i] === b);
}

const ascii = (s: string): number[] => Array.from(s, (ch) => ch.charCodeAt(0));

type Utf16 = "utf-16le" | "utf-16be";
function utf16Bom(bytes: Uint8Array): Utf16 | undefined {
  if (startsWith(bytes, [0xff, 0xfe])) return "utf-16le";
  if (startsWith(bytes, [0xfe, 0xff])) return "utf-16be";
  return undefined;
}

/** The leading text of the file (after a BOM and whitespace) for sniffing, as code units. */
function leadingText(bytes: Uint8Array, max = 64): string {
  const enc = utf16Bom(bytes);
  let out = "";
  if (enc) {
    for (let i = 2; i + 1 < bytes.length && out.length < max; i += 2) {
      const unit =
        enc === "utf-16le"
          ? (bytes[i] ?? 0) | ((bytes[i + 1] ?? 0) << 8)
          : ((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0);
      out += String.fromCharCode(unit);
    }
  } else {
    const start = startsWith(bytes, UTF8_BOM) ? 3 : 0;
    for (let i = start; i < bytes.length && out.length < max; i++) {
      out += String.fromCharCode(bytes[i] ?? 0);
    }
  }
  let i = 0;
  while (i < out.length && (out[i] === "\u0000" || /\s/.test(out[i] ?? ""))) i++;
  return out.slice(i);
}

/**
 * Leading signatures of binary formats the product does not take (BL-01 7303302592). Some of them
 * (a PDF with no compressed stream, PostScript) are plain ASCII, so the control-byte check below
 * cannot tell them from text; the signature does. OLE2 (.xls) stays unknown here so the route can
 * still answer its own problem type.
 */
const BINARY_SIGNATURES: readonly (readonly number[])[] = [
  ascii("%PDF-"),
  ascii("%!PS"),
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], // PNG
  [0xff, 0xd8, 0xff], // JPEG
  ascii("GIF87a"),
  ascii("GIF89a"),
  [0x1f, 0x8b], // gzip
  [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], // 7z
  [...ascii("Rar!"), 0x1a, 0x07], // RAR
  [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], // OLE2
];

/**
 * True when single-byte text holds a C0 control other than TAB, LF, VT, FF and CR (or a NUL): no
 * supported CSV encoding (UTF-8, Windows-1252, ISO-8859-1, Shift_JIS) puts one in a text file.
 */
function hasControlByte(bytes: Uint8Array): boolean {
  for (const b of bytes) {
    if (b < 0x20 && (b < 0x09 || b > 0x0d)) return true;
  }
  return false;
}

/** The format the bytes are, by content alone. */
export function sniffKind(bytes: Uint8Array): UploadKind | undefined {
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) {
    return "xlsx";
  }
  if (BINARY_SIGNATURES.some((sig) => startsWith(bytes, sig))) return undefined;
  const head = leadingText(bytes);
  if (head.startsWith("<?xml") || head.startsWith("<Document")) return "pain001";
  if (head.startsWith("{1:")) return "mt101";
  // Text: a NUL or other C0 control byte outside a UTF-16 file means binary content, not a CSV.
  if (!utf16Bom(bytes) && hasControlByte(bytes)) return undefined;
  return "csv";
}

/**
 * True when the text contains `needle` (ASCII), case-insensitively. Scans the raw bytes as single
 * bytes (covers UTF-8 and every ASCII-compatible encoding) and, for a UTF-16 file, as code units.
 */
function containsAscii(bytes: Uint8Array, needle: string): boolean {
  const n = ascii(needle.toLowerCase());
  const lower = (b: number) => (b >= 0x41 && b <= 0x5a ? b + 0x20 : b);
  const enc = utf16Bom(bytes);
  const step = enc ? 2 : 1;
  const lo = enc === "utf-16be" ? 1 : 0;
  const hi = enc === "utf-16be" ? 0 : 1;
  const unitAt = (i: number): number =>
    enc ? (bytes[i + lo] ?? 0) | ((bytes[i + hi] ?? 0) << 8) : (bytes[i] ?? 0);
  const last = bytes.length - n.length * step;
  for (let i = enc ? 2 : 0; i <= last; i += step) {
    let hit = true;
    for (let j = 0; j < n.length; j++) {
      if (lower(unitAt(i + j * step)) !== n[j]) {
        hit = false;
        break;
      }
    }
    if (hit) return true;
  }
  return false;
}

/** XML (pain.001) checks: no DTD and no entity declaration anywhere in the document. */
export function checkXml(bytes: Uint8Array): GuardCode | undefined {
  if (containsAscii(bytes, "<!DOCTYPE")) return "xml.doctype";
  if (containsAscii(bytes, "<!ENTITY")) return "xml.entity";
  return undefined;
}

const u16 = (b: Uint8Array, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, at: number) =>
  ((b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16)) + (b[at + 3] ?? 0) * 2 ** 24;

const EOCD_SIG = 0x06054b50;
const CDH_SIG = 0x02014b50;
const EOCD_MIN = 22;

export interface ZipEntry {
  readonly name: string;
  readonly compressed: number;
  readonly uncompressed: number;
  /** Compression method (0 stored, 8 deflate). M2-02 reads one small entry by it. */
  readonly method: number;
  /** Offset of the entry's local file header. */
  readonly offset: number;
}

/** The central directory's entries, or a code when it cannot be read safely. */
export function readZipDirectory(
  bytes: Uint8Array,
  limits: GuardLimits = GUARD_LIMITS,
): { readonly entries: readonly ZipEntry[] } | { readonly code: GuardCode } {
  // The End Of Central Directory record sits in the last 22 + 65,535 (comment) bytes.
  let eocd = -1;
  const stop = Math.max(0, bytes.length - EOCD_MIN - 0xffff);
  for (let i = bytes.length - EOCD_MIN; i >= stop; i--) {
    if (u32(bytes, i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return { code: "zip.malformed" };
  const total = u16(bytes, eocd + 10);
  const cdSize = u32(bytes, eocd + 12);
  const cdOffset = u32(bytes, eocd + 16);
  // ZIP64 markers: an XLSX under 10 MB never needs them; refuse rather than half-parse.
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    return { code: "zip.malformed" };
  }
  if (total > limits.maxZipEntries) return { code: "zip.too_many_entries" };
  if (cdOffset + cdSize > eocd) return { code: "zip.malformed" };

  const entries: ZipEntry[] = [];
  let at = cdOffset;
  for (let n = 0; n < total; n++) {
    if (at + 46 > eocd || u32(bytes, at) !== CDH_SIG) return { code: "zip.malformed" };
    const method = u16(bytes, at + 10);
    const compressed = u32(bytes, at + 20);
    const uncompressed = u32(bytes, at + 24);
    const nameLen = u16(bytes, at + 28);
    const extraLen = u16(bytes, at + 30);
    const commentLen = u16(bytes, at + 32);
    const offset = u32(bytes, at + 42);
    if (compressed === 0xffffffff || uncompressed === 0xffffffff) return { code: "zip.malformed" };
    const nameEnd = at + 46 + nameLen;
    if (nameEnd > eocd) return { code: "zip.malformed" };
    let name = "";
    for (let i = at + 46; i < nameEnd; i++) name += String.fromCharCode(bytes[i] ?? 0);
    entries.push({ name, compressed, uncompressed, method, offset });
    at = nameEnd + extraLen + commentLen;
  }
  return { entries };
}

/** True when an entry path could escape the extraction root. */
export function unsafeZipPath(name: string): boolean {
  const p = name.replaceAll("\\", "/");
  if (p.startsWith("/") || /^[A-Za-z]:/.test(p)) return true;
  return p.split("/").some((seg) => seg === "..");
}

/** ZIP (XLSX) checks from the central directory: count, size, ratio, paths, workbook parts. */
export function checkZip(
  bytes: Uint8Array,
  limits: GuardLimits = GUARD_LIMITS,
): GuardCode | undefined {
  const dir = readZipDirectory(bytes, limits);
  if ("code" in dir) return dir.code;
  let compressed = 0;
  let uncompressed = 0;
  for (const e of dir.entries) {
    if (unsafeZipPath(e.name)) return "zip.unsafe_path";
    compressed += e.compressed;
    uncompressed += e.uncompressed;
  }
  if (uncompressed > limits.maxZipUncompressed) return "zip.too_large_uncompressed";
  if (uncompressed > limits.maxZipRatio * Math.max(compressed, 1)) return "zip.ratio";
  const names = new Set(dir.entries.map((e) => e.name));
  if (!names.has("[Content_Types].xml") || !names.has("xl/workbook.xml")) return "zip.not_xlsx";
  return undefined;
}

/**
 * Every upload passes here first. `declared` is the kind the caller says it sends (a form field, or
 * the file name's extension); the content must be that kind.
 */
export function guardUpload(
  bytes: Uint8Array,
  declared: UploadKind,
  limits: GuardLimits = GUARD_LIMITS,
): GuardResult {
  if (bytes.byteLength === 0) return { ok: false, code: "upload.empty" };
  if (bytes.byteLength > limits.maxBytes) return { ok: false, code: "upload.too_large" };
  const kind = sniffKind(bytes);
  if (kind === undefined) return { ok: false, code: "upload.unknown_format" };
  if (kind !== declared) return { ok: false, code: "upload.kind_mismatch" };
  const code =
    kind === "pain001" ? checkXml(bytes) : kind === "xlsx" ? checkZip(bytes, limits) : undefined;
  return code === undefined ? { ok: true, kind } : { ok: false, code };
}
