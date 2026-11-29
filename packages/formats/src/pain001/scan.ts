/**
 * The pain.001 byte scanner shared by the reader, the signature check and `replaceMsgId` (M2-03,
 * ADR 0010, `.kiro/specs/ingest-pain001/`). Pure: no file, network or DB access.
 *
 * Order of checks (P-XML-4): `<!DOCTYPE` is searched in the raw bytes first, before any decoding
 * or parsing; then the encoding (UTF-8 only); then the strict SAX parse (`sax` 1.6.1). The parser
 * never resolves an entity: no DOCTYPE can reach it, and strict mode rejects an undeclared
 * entity reference as not well-formed.
 *
 * `sax` reports positions as UTF-16 code-unit offsets into the decoded string. `ByteOffsets`
 * converts them exactly to UTF-8 byte offsets in the original bytes (a BOM adds 3).
 */
import sax from "sax";

export const PAIN001_FINDINGS = {
  doctypeForbidden: "ingest.pain001.doctype_forbidden",
  encodingUnsupported: "ingest.pain001.encoding_unsupported",
  decodeError: "ingest.pain001.decode_error",
  notWellFormed: "ingest.pain001.not_well_formed",
  notPain001: "ingest.pain001.not_pain001",
  unsupportedVersion: "ingest.pain001.unsupported_version",
  noParties: "ingest.pain001.no_parties",
} as const;
export type Pain001FindingCode = (typeof PAIN001_FINDINGS)[keyof typeof PAIN001_FINDINGS];

export interface Pain001Finding {
  readonly code: Pain001FindingCode;
  /** A fixed, content-free hint (never file content): the declared encoding or the parser line. */
  readonly params?: Readonly<Record<string, string | number>>;
}

/** Thrown by the scanner; the reader turns it into `{ok: false, findings}`. */
export class Pain001Error extends Error {
  constructor(readonly finding: Pain001Finding) {
    super(finding.code);
    this.name = "Pain001Error";
  }
}

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;
const DOCTYPE = "<!doctype";

function asciiLower(b: number): number {
  return b >= 0x41 && b <= 0x5a ? b + 0x20 : b;
}

/**
 * True when the bytes contain `<!DOCTYPE` in any letter case, as single bytes (UTF-8, ASCII, Latin
 * encodings) or as UTF-16LE/BE code units. Runs before decoding, so no encoding trick hides it.
 */
export function containsDoctype(bytes: Uint8Array): boolean {
  const n = DOCTYPE.length;
  for (const width of [1, 2] as const) {
    for (const offset of width === 1 ? [0] : [0, 1]) {
      // width 2, offset 0: UTF-16BE (0x00 first); offset 1: UTF-16LE (0x00 second).
      const span = n * width;
      for (let i = 0; i + span <= bytes.length; i++) {
        let ok = true;
        for (let k = 0; k < n && ok; k++) {
          const at = i + k * width;
          if (width === 2) {
            const hi = bytes[at + (offset === 0 ? 0 : 1)];
            const lo = bytes[at + (offset === 0 ? 1 : 0)];
            ok = hi === 0 && asciiLower(lo ?? -1) === DOCTYPE.charCodeAt(k);
          } else {
            ok = asciiLower(bytes[at] ?? -1) === DOCTYPE.charCodeAt(k);
          }
        }
        if (ok) return true;
      }
    }
  }
  return false;
}

export interface DecodedXml {
  readonly text: string;
  /** Bytes before `text` in the original (3 for a UTF-8 BOM, else 0). */
  readonly base: number;
}

/** The `encoding` pseudo-attribute of the XML declaration, if any (ASCII-compatible bytes only). */
function declaredEncoding(bytes: Uint8Array, start: number): string | undefined {
  const head = String.fromCharCode(...bytes.subarray(start, Math.min(bytes.length, start + 256)));
  const decl = /^<\?xml\s[^?]*?encoding\s*=\s*(["'])([^"']*)\1/.exec(head);
  return decl?.[2];
}

/** Decode the bytes as UTF-8 (fatal). Any other declared encoding or a UTF-16 BOM is refused. */
export function decodeXml(bytes: Uint8Array): DecodedXml {
  if (
    bytes.length >= 2 &&
    ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
  ) {
    throw new Pain001Error({
      code: PAIN001_FINDINGS.encodingUnsupported,
      params: { encoding: "UTF-16" },
    });
  }
  const base = UTF8_BOM.every((b, i) => bytes[i] === b) ? 3 : 0;
  const declared = declaredEncoding(bytes, base);
  if (declared !== undefined && !/^utf-?8$/i.test(declared)) {
    throw new Pain001Error({
      code: PAIN001_FINDINGS.encodingUnsupported,
      params: { encoding: declared.slice(0, 40) },
    });
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes.subarray(base),
    );
    return { text, base };
  } catch {
    throw new Pain001Error({ code: PAIN001_FINDINGS.decodeError });
  }
}

/** UTF-8 length of one UTF-16 code unit sequence starting at `i`; returns [bytes, units]. */
function utf8Step(text: string, i: number): [number, number] {
  const c = text.charCodeAt(i);
  if (c < 0x80) return [1, 1];
  if (c < 0x800) return [2, 1];
  if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
    const d = text.charCodeAt(i + 1);
    if (d >= 0xdc00 && d <= 0xdfff) return [4, 2];
  }
  return [3, 1];
}

/**
 * Exact UTF-16 code-unit offset → UTF-8 byte offset conversion over one decoded text. A forward
 * cursor makes increasing queries O(total length); a query behind the cursor restarts from 0.
 * Offsets inside a surrogate pair are refused (the parser never reports one).
 */
export class ByteOffsets {
  private unit = 0;
  private byte = 0;

  constructor(
    private readonly text: string,
    private readonly base: number,
  ) {}

  at(units: number): number {
    if (units < 0 || units > this.text.length) throw new RangeError(`offset ${units} out of range`);
    if (units < this.unit) {
      this.unit = 0;
      this.byte = 0;
    }
    while (this.unit < units) {
      const [b, u] = utf8Step(this.text, this.unit);
      this.unit += u;
      this.byte += b;
    }
    if (this.unit !== units) throw new RangeError(`offset ${units} splits a surrogate pair`);
    return this.base + this.byte;
  }
}

export interface OpenElement {
  readonly local: string;
  readonly uri: string;
  readonly prefix: string;
  /** Code-unit offset of `<`. */
  readonly start: number;
  /** Code-unit offset just after the start tag's `>`. */
  readonly openEnd: number;
  readonly selfClosing: boolean;
  readonly attributes: Readonly<Record<string, string>>;
}

export interface ScanHandlers {
  open?(el: OpenElement, depth: number): void;
  /** `closeStart` is the offset of `</` (equal to `end` for a self-closing tag). */
  close?(el: OpenElement, closeStart: number, end: number, depth: number): void;
  text?(text: string): void;
}

/**
 * Strict, namespace-aware SAX pass over decoded XML. Throws `Pain001Error` (`not_well_formed`) on
 * any parser error, and `doctype_forbidden` should a DOCTYPE reach it.
 */
export function scanXml(text: string, handlers: ScanHandlers): void {
  const parser = sax.parser(true, { xmlns: true, position: true, trim: false, normalize: false });
  const stack: OpenElement[] = [];
  let failure: Pain001Error | undefined;
  parser.onerror = (e: Error) => {
    failure ??= new Pain001Error({
      code: PAIN001_FINDINGS.notWellFormed,
      params: { line: parser.line + 1 },
    });
    void e;
    throw failure;
  };
  parser.ondoctype = () => {
    failure ??= new Pain001Error({ code: PAIN001_FINDINGS.doctypeForbidden });
    throw failure;
  };
  parser.onopentag = (tag) => {
    const qt = tag as sax.QualifiedTag;
    const attributes: Record<string, string> = {};
    for (const [name, a] of Object.entries(qt.attributes)) attributes[name] = a.value;
    const el: OpenElement = {
      local: qt.local,
      uri: qt.uri,
      prefix: qt.prefix,
      start: parser.startTagPosition - 1,
      openEnd: parser.position,
      selfClosing: qt.isSelfClosing,
      attributes,
    };
    stack.push(el);
    handlers.open?.(el, stack.length);
  };
  parser.onclosetag = () => {
    const el = stack.pop();
    if (el === undefined) return;
    const end = parser.position;
    const closeStart = el.selfClosing ? end : text.lastIndexOf("</", end - 1);
    handlers.close?.(el, closeStart, end, stack.length + 1);
  };
  if (handlers.text) {
    const onText = handlers.text.bind(handlers);
    parser.ontext = onText;
    parser.oncdata = onText;
  }
  try {
    parser.write(text).close();
  } catch (e) {
    if (e instanceof Pain001Error) throw e;
    throw failure ?? new Pain001Error({ code: PAIN001_FINDINGS.notWellFormed });
  }
  if (failure) throw failure;
}
