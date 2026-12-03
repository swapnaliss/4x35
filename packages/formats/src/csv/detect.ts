// CSV format detection (M2-01, ADR 0011). Deterministic (P-CSV-3): the result depends on the bytes
// alone. Only a lossless encoding can be chosen (decode then encode returns the same bytes), so a
// file read in its detected encoding always writes back byte-identical (P-CSV-1). When detection
// cannot decide, the result carries the candidates and a finding: it never guesses silently.
import { analyse } from "chardet";
import { bomOf, decodeRaw, encodeRaw, equalBytes, startsWith } from "./text.js";
import {
  CSV_DELIMITERS,
  CSV_FINDINGS,
  type CsvDelimiter,
  type CsvEncoding,
  type CsvEol,
  type CsvFinding,
  type CsvFormat,
  type CsvQuote,
  type DetectionCandidates,
  type DetectResult,
} from "./types.js";

/** chardet points by which Shift_JIS and the Latin family must differ to decide between them. */
export const ENCODING_MARGIN = 10;
/** Records sampled for the delimiter decision. */
const DELIMITER_SAMPLE = 200;

const BOM_ENCODINGS = ["utf-8", "utf-16le", "utf-16be"] as const;

function lossless(bytes: Uint8Array, encoding: CsvEncoding): boolean {
  return equalBytes(encodeRaw(decodeRaw(bytes, encoding), encoding), bytes);
}

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

type EncodingChoice =
  | { readonly encoding: CsvEncoding; readonly bom: boolean; readonly candidates: CsvEncoding[] }
  | { readonly finding: CsvFinding; readonly candidates: CsvEncoding[] };

function detectEncoding(bytes: Uint8Array): EncodingChoice {
  for (const enc of BOM_ENCODINGS) {
    const bom = bomOf(enc);
    if (bom && startsWith(bytes, bom)) {
      const body = bytes.subarray(bom.length);
      const ok = enc === "utf-8" ? isUtf8(body) : body.length % 2 === 0 && lossless(body, enc);
      return ok
        ? { encoding: enc, bom: true, candidates: [enc] }
        : { finding: { code: CSV_FINDINGS.decodeError, candidates: [enc] }, candidates: [] };
    }
  }
  if (isUtf8(bytes)) {
    // Pure ASCII decodes identically in every supported 8-bit encoding: it is UTF-8.
    const ascii = bytes.every((b) => b < 0x80);
    const candidates: CsvEncoding[] = ascii
      ? ["utf-8", "windows-1252", "iso-8859-1", "shift_jis"]
      : ["utf-8"];
    return { encoding: "utf-8", bom: false, candidates };
  }
  // Latin family: bytes 0x80–0x9F are printable only in Windows-1252 (C1 controls in ISO-8859-1).
  // Without them both decode identically, and ISO-8859-1 is the narrower one to write back in.
  const hasC1 = bytes.some((b) => b >= 0x80 && b <= 0x9f);
  const latin: CsvEncoding | undefined = hasC1
    ? lossless(bytes, "windows-1252")
      ? "windows-1252"
      : undefined
    : "iso-8859-1";
  const sjis = lossless(bytes, "shift_jis");
  const candidates: CsvEncoding[] = [
    ...(sjis ? ["shift_jis" as const] : []),
    ...(latin ? [latin] : []),
  ];
  if (candidates.length === 0) {
    return { finding: { code: CSV_FINDINGS.decodeError, candidates: [] }, candidates };
  }
  if (!sjis && latin) return { encoding: latin, bom: false, candidates };
  if (sjis && !latin) return { encoding: "shift_jis", bom: false, candidates };
  // Both decode losslessly: chardet's ranking must separate them by a clear margin.
  let sj = 0;
  let la = 0;
  for (const r of analyse(bytes)) {
    if (r.name === "Shift_JIS") sj = Math.max(sj, r.confidence);
    else if (/^(ISO-8859-|windows-125)/.test(r.name)) la = Math.max(la, r.confidence);
  }
  if (sj - la >= ENCODING_MARGIN) return { encoding: "shift_jis", bom: false, candidates };
  if (la - sj >= ENCODING_MARGIN && latin) return { encoding: latin, bom: false, candidates };
  return { finding: { code: CSV_FINDINGS.encodingAmbiguous, candidates }, candidates };
}

/** A quote-aware scan of records: field counts per record and the terminators between records. */
export interface Scan {
  readonly fieldCounts: number[];
  /** Per record: empty (one field, no characters). */
  readonly blank: boolean[];
  readonly eols: { "\r\n": number; "\n": number; "\r": number };
  /** Whether each header field opened with the quote. */
  readonly headerQuoted: boolean[];
}

export function scanRecords(
  text: string,
  delimiter: string,
  quote: string,
  maxRecords = Number.POSITIVE_INFINITY,
): Scan {
  const fieldCounts: number[] = [];
  const blank: boolean[] = [];
  const eols = { "\r\n": 0, "\n": 0, "\r": 0 };
  const headerQuoted: boolean[] = [];
  const n = text.length;
  let i = 0;
  let fields = 1;
  let chars = 0;
  let fieldStart = true;
  while (i < n && fieldCounts.length < maxRecords) {
    const c = text[i];
    if (fieldStart) {
      if (fieldCounts.length === 0) headerQuoted.push(c === quote);
      fieldStart = false;
      if (c === quote) {
        const from = i;
        i++;
        while (i < n) {
          if (text[i] !== quote) i++;
          else if (text[i + 1] === quote) i += 2;
          else {
            i++;
            break;
          }
        }
        chars += i - from;
        continue;
      }
    }
    if (c === delimiter) {
      fields++;
      chars++;
      fieldStart = true;
      i++;
    } else if (c === "\r" || c === "\n") {
      const eol: CsvEol = c === "\r" && text[i + 1] === "\n" ? "\r\n" : c;
      eols[eol]++;
      fieldCounts.push(fields);
      blank.push(fields === 1 && chars === 0);
      if (fieldCounts.length === 1 && chars === 0) headerQuoted.pop();
      fields = 1;
      chars = 0;
      fieldStart = true;
      i += eol.length;
    } else {
      chars++;
      i++;
    }
  }
  if (i >= n && (chars > 0 || fields > 1) && fieldCounts.length < maxRecords) {
    fieldCounts.push(fields);
    blank.push(false);
  }
  return { fieldCounts, blank, eols, headerQuoted };
}

const FIELD_START = "(?:^|[,;\\t|\\r\\n])";

/**
 * Fields that open and close with `q` (doubled quotes inside). A `"` field may span lines; a `'`
 * field must close on its own line (M3-08): unquoted values that start or end with an apostrophe
 * ('s-Gravenhage, San Nicolo') would otherwise pair up across records and read as one quoted field.
 */
function quotedFields(text: string, q: string): number {
  const inner = q === "'" ? `[^'\\r\\n]|''` : `[^${q}]|${q}${q}`;
  const re = new RegExp(`${FIELD_START}${q}(?:${inner})*${q}(?=[,;\\t|\\r\\n]|$)`, "g");
  return (text.match(re) ?? []).length;
}

function detectQuote(text: string): { quote?: CsvQuote; candidates: CsvQuote[] } {
  const dq = quotedFields(text, '"');
  const sq = quotedFields(text, "'");
  const candidates: CsvQuote[] = [
    ...(dq > 0 ? ['"' as const] : []),
    ...(sq > 0 ? ["'" as const] : []),
  ];
  if (dq > 0 && sq > 0) return { candidates };
  return { quote: sq > 0 ? "'" : '"', candidates: candidates.length ? candidates : ['"'] };
}

function detectDelimiter(
  text: string,
  quote: string,
): { delimiter?: CsvDelimiter; candidates: CsvDelimiter[] } {
  const scored = CSV_DELIMITERS.map((d) => {
    const scan = scanRecords(text, d, quote, DELIMITER_SAMPLE);
    const [header = 1, ...rest] = scan.fieldCounts;
    const rows = rest.filter((_, i) => !scan.blank[i + 1]);
    const matching = rows.filter((c) => c === header).length;
    return { d, header, matching, all: matching === rows.length };
  }).filter((s) => s.header > 1);
  if (scored.length === 0) return { delimiter: ",", candidates: [","] };
  const consistent = scored.filter((s) => s.all);
  if (consistent.length > 1) return { candidates: consistent.map((s) => s.d) };
  if (consistent.length === 1) {
    const only = consistent[0];
    if (only) return { delimiter: only.d, candidates: scored.map((s) => s.d) };
  }
  const best = [...scored].sort((a, b) => b.matching - a.matching || b.header - a.header)[0];
  return { ...(best ? { delimiter: best.d } : {}), candidates: scored.map((s) => s.d) };
}

/** Detects encoding, BOM, delimiter, quote character, EOL and quote style from the bytes alone. */
export function detectCsvFormat(bytes: Uint8Array): DetectResult {
  const empty: DetectionCandidates = { encoding: [], delimiter: [], quote: [], eol: [] };
  const enc = detectEncoding(bytes);
  if ("finding" in enc) {
    return {
      ok: false,
      candidates: { ...empty, encoding: enc.candidates },
      findings: [enc.finding],
    };
  }
  const bom = enc.bom ? bomOf(enc.encoding) : undefined;
  const text = decodeRaw(bom ? bytes.subarray(bom.length) : bytes, enc.encoding);
  if (text.length === 0) {
    return {
      ok: false,
      candidates: { ...empty, encoding: enc.candidates },
      findings: [{ code: CSV_FINDINGS.empty }],
    };
  }
  const q = detectQuote(text);
  if (!q.quote) {
    return {
      ok: false,
      candidates: { ...empty, encoding: enc.candidates, quote: q.candidates },
      findings: [{ code: CSV_FINDINGS.quoteAmbiguous, candidates: q.candidates }],
    };
  }
  const d = detectDelimiter(text, q.quote);
  if (!d.delimiter) {
    return {
      ok: false,
      candidates: {
        encoding: enc.candidates,
        quote: q.candidates,
        delimiter: d.candidates,
        eol: [],
      },
      findings: [{ code: CSV_FINDINGS.delimiterAmbiguous, candidates: d.candidates }],
    };
  }
  const scan = scanRecords(text, d.delimiter, q.quote);
  const eolCandidates = (["\r\n", "\n", "\r"] as const).filter((e) => scan.eols[e] > 0);
  const candidates: DetectionCandidates = {
    encoding: enc.candidates,
    quote: q.candidates,
    delimiter: d.candidates,
    eol: eolCandidates.length ? eolCandidates : ["\r\n"],
  };
  if (eolCandidates.length > 1) {
    return {
      ok: false,
      candidates,
      findings: [{ code: CSV_FINDINGS.eolMixed, candidates: eolCandidates }],
    };
  }
  const format: CsvFormat = {
    encoding: enc.encoding,
    bom: enc.bom,
    delimiter: d.delimiter,
    quote: q.quote,
    eol: eolCandidates[0] ?? "\r\n",
    quoteAll: scan.headerQuoted.length > 0 && scan.headerQuoted.every(Boolean),
  };
  return { ok: true, format, candidates, findings: [] };
}
