// MT101 reader (M2-04, `.kiro/specs/ingest-mt101/`): pure, no I/O.
//
// A file holds one or more MT101 messages, each `{1:…}{2:…}[{3:…}]{4:<EOL>…<EOL>-}[{5:…}]`. Block 4
// is a run of fields `:<tag>:<content>` whose content may continue on the following lines. Sequence A
// is every field before the first `:21:`; each `:21:` starts a sequence B (one transaction).
//
// The structure is scanned on a latin1 view of the bytes (one character per byte), so every index is
// a byte offset into the original file. Every structural character is ASCII, so a multi-byte UTF-8
// sequence is never split; each line's text is then decoded as UTF-8.
//
// Parties: 50F and 50H (ordering customer → `debtor`), 59 and 59F (beneficiary → `creditor`).
// 50C, 50G, 50L (identifier or BIC only) and 59A (BIC) carry no address and give no party.
import { countryByAlpha2 } from "@4x35/core";
import {
  MT101_FINDINGS,
  type Mt101Eol,
  type Mt101Field,
  type Mt101Location,
  type Mt101Message,
  type Mt101Party,
  type Mt101ReadResult,
} from "./types.js";

const UTF8 = new TextDecoder("utf-8", { fatal: true });
const UTF8_BOM = "ï»¿";
const FIELD_TAG = /^:(\d{2})([A-Z]?):/;
const CODED_LINE = /^(\d)\/(.*)$/s;
const COUNTRY_LINE = /^3\/([A-Z]{2})(?:\/|$)/;

/** A view of the bytes with one UTF-16 code unit per byte: string index = byte offset. */
function byteView(bytes: Uint8Array): string {
  let out = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return out;
}

/** True when the field has an address and becomes a party. */
export function isPartyField(tag: string, option: string): boolean {
  return (
    (tag === "50" && (option === "F" || option === "H")) ||
    (tag === "59" && (option === "" || option === "F"))
  );
}

interface Line {
  readonly start: number;
  readonly end: number;
}

function malformed(message: number): Mt101ReadResult {
  return { ok: false, findings: [{ code: MT101_FINDINGS.malformed, message }] };
}

/** Read every message, its block-4 fields and the parties with an address. */
export function readMt101(bytes: Uint8Array): Mt101ReadResult {
  try {
    UTF8.decode(bytes);
  } catch {
    return { ok: false, findings: [{ code: MT101_FINDINGS.decodeError }] };
  }
  const s = byteView(bytes);
  const text = (l: Line) => UTF8.decode(bytes.subarray(l.start, l.end));
  const from = s.startsWith(UTF8_BOM) ? UTF8_BOM.length : 0;

  const starts: number[] = [];
  for (let i = s.indexOf("{1:", from); i >= 0; i = s.indexOf("{1:", i + 3)) starts.push(i);
  if (starts.length === 0) return malformed(0);

  const messages: Mt101Message[] = [];
  const parties: Mt101Party[] = [];
  for (const [m, start] of starts.entries()) {
    const end = starts[m + 1] ?? s.length;
    const b4 = s.indexOf("{4:", start);
    if (b4 < 0 || b4 >= end) return malformed(m);
    const after = b4 + 3;
    const eol: Mt101Eol | undefined = s.startsWith("\r\n", after)
      ? "\r\n"
      : s[after] === "\n"
        ? "\n"
        : undefined;
    if (eol === undefined) return malformed(m);
    const close = s.indexOf(`${eol}-}`, after);
    if (close < 0 || close >= end) return malformed(m);

    // The lines of block 4, between the EOL after `{4:` and the EOL before `-}`.
    const lines: Line[] = [];
    if (close > after) {
      let p = after + eol.length;
      for (;;) {
        const e = s.indexOf(eol, p);
        const lineEnd = e < 0 || e > close ? close : e;
        lines.push({ start: p, end: lineEnd });
        if (lineEnd >= close) break;
        p = lineEnd + eol.length;
      }
    }

    const fields: Mt101Field[] = [];
    let txIndex = 0;
    let current: { tag: string; option: string; first: Line; rest: Line[] } | undefined;
    const flush = () => {
      if (current === undefined) return;
      const last = current.rest.at(-1) ?? current.first;
      const location: Mt101Location = {
        kind: "mt",
        message: m,
        txIndex,
        tag: current.tag,
        option: current.option,
        byteStart: current.first.start,
        byteEnd: last.end,
      };
      const headLength = 2 + current.tag.length + current.option.length;
      const first: Line = { start: current.first.start + headLength, end: current.first.end };
      fields.push({ location, lines: [first, ...current.rest].map(text) });
    };
    for (const line of lines) {
      const tag = FIELD_TAG.exec(s.slice(line.start, Math.min(line.end, line.start + 6)));
      if (tag) {
        flush();
        const [, digits = "", option = ""] = tag;
        if (digits === "21" && option === "") txIndex += 1;
        current = { tag: digits, option, first: line, rest: [] };
      } else if (current === undefined) {
        return malformed(m); // text before the first field
      } else {
        current.rest.push(line);
      }
    }
    flush();
    messages.push({ index: m, eol, fields, transactions: txIndex });
    for (const f of fields) {
      if (isPartyField(f.location.tag, f.location.option)) parties.push(partyOf(f));
    }
  }
  return { ok: true, eol: messages[0]?.eol ?? "\r\n", messages, parties };
}

/** The party of a 50F, 50H, 59 or 59F field. */
export function partyOf(field: Mt101Field): Mt101Party {
  const { tag, option } = field.location;
  const lines = field.lines;
  const partyRole = tag === "50" ? "debtor" : "creditor";
  const first = lines[0] ?? "";
  // 50F and 50H always have a first identifier line; 59 and 59F only when it starts with `/`.
  const hasFirst = tag === "50" || first.startsWith("/");
  const account = hasFirst && first.startsWith("/") ? first.slice(1) : null;
  const partyIdentifier = tag === "50" && option === "F" && !first.startsWith("/") ? first : null;
  const body = hasFirst ? lines.slice(1) : lines;

  if (option === "F") {
    const nameLines: string[] = [];
    const addressLines: string[] = [];
    for (const line of body) {
      const code = CODED_LINE.exec(line)?.[1];
      if (code === "1") nameLines.push(line);
      // Codes 4–8 (birth date and place, customer and national ids) are not address lines.
      else if (code === undefined || code === "2" || code === "3") addressLines.push(line);
    }
    const countryLine = addressLines.map((l) => COUNTRY_LINE.exec(l)?.[1]).find((c) => c);
    return {
      location: field.location,
      partyRole,
      account,
      partyIdentifier,
      nameLines,
      name: nameLines.length > 0 ? nameLines.map((l) => l.slice(2)).join("\n") : null,
      addressLines,
      lines,
      countryHint: countryLine ? (countryByAlpha2(countryLine)?.alpha2 ?? null) : null,
    };
  }
  // Free format (50H, 59): name and address lines, the name first.
  const [nameLine, ...addressLines] = body;
  return {
    location: field.location,
    partyRole,
    account,
    partyIdentifier,
    nameLines: nameLine === undefined ? [] : [nameLine],
    name: nameLine ?? null,
    addressLines,
    lines,
    countryHint: null,
  };
}
