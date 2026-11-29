// Text codec for the supported CSV encodings (iconv-lite 0.7.3). BOMs are handled here, never by
// iconv-lite, so offsets stay exact: `decodeCsvText` drops the BOM the format names and
// `encodeCsvText` writes it back.
import iconv from "iconv-lite";
import type { CsvEncoding, CsvFormat } from "./types.js";

const BOMS: Readonly<Record<"utf-8" | "utf-16le" | "utf-16be", Uint8Array>> = {
  "utf-8": Uint8Array.of(0xef, 0xbb, 0xbf),
  "utf-16le": Uint8Array.of(0xff, 0xfe),
  "utf-16be": Uint8Array.of(0xfe, 0xff),
};

export function bomOf(encoding: CsvEncoding): Uint8Array | undefined {
  return encoding === "utf-8" || encoding === "utf-16le" || encoding === "utf-16be"
    ? BOMS[encoding]
    : undefined;
}

export function startsWith(bytes: Uint8Array, prefix: Uint8Array): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (bytes[i] !== prefix[i]) return false;
  return true;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Decodes bytes without a BOM (iconv-lite never strips or adds one here). */
export function decodeRaw(bytes: Uint8Array, encoding: CsvEncoding): string {
  return iconv.decode(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), encoding, {
    stripBOM: false,
  });
}

/** Encodes text without a BOM. A character the encoding lacks becomes `?` here: see `canEncode`. */
export function encodeRaw(text: string, encoding: CsvEncoding): Uint8Array {
  const b = iconv.encode(text, encoding, { addBOM: false });
  return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
}

/** True when `text` survives encoding: encode then decode returns it unchanged. */
export function canEncode(text: string, encoding: CsvEncoding): boolean {
  return decodeRaw(encodeRaw(text, encoding), encoding) === text;
}

/** Bytes of `text` in `encoding` (no BOM). */
export function byteLength(text: string, encoding: CsvEncoding): number {
  switch (encoding) {
    case "utf-8":
      return Buffer.byteLength(text, "utf8");
    case "utf-16le":
    case "utf-16be":
      return text.length * 2;
    case "windows-1252":
    case "iso-8859-1":
      return text.length;
    case "shift_jis":
      return encodeRaw(text, encoding).length;
  }
}

/** The text of a CSV file in its format, without the BOM. */
export function decodeCsvText(bytes: Uint8Array, format: CsvFormat): string {
  const bom = format.bom ? bomOf(format.encoding) : undefined;
  return decodeRaw(bom ? bytes.subarray(bom.length) : bytes, format.encoding);
}

/** The bytes of CSV text in a format, with the format's BOM. */
export function encodeCsvText(text: string, format: CsvFormat): Uint8Array {
  const body = encodeRaw(text, format.encoding);
  const bom = format.bom ? bomOf(format.encoding) : undefined;
  if (!bom) return body;
  const out = new Uint8Array(bom.length + body.length);
  out.set(bom, 0);
  out.set(body, bom.length);
  return out;
}
