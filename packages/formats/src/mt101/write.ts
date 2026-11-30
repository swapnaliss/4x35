// MT101 writer (M2-04, `.kiro/specs/ingest-mt101/`): pure, no I/O.
//
// `renderField59F` / `renderField50F` build an option F field from approved fields:
//   [/account | party identifier]   ≤ 35 characters
//   1/<name line>                   one per name line
//   2/<address value>               street and building number on one line when it fits, else one
//                                   line each; then BldgNm, Flr, Room, PstBx, DstrctNm, TwnLctnNm,
//                                   CtrySubDvsn and each AdrLine, each on its own line
//   3/<CC>/<town>                   or 3/<CC>/<postcode> <town>
// Every value must fit one line (33 characters after its `n/` code) and the field holds at most four
// coded lines. A value is never shortened, wrapped or replaced: anything that does not fit is
// `mt101.value_too_long`, a character outside SWIFT X is `mt101.charset`, and the caller keeps the
// original field (`rewriteField`).
//
// `spliceField` replaces exactly one field's byte range; every other byte is unchanged (P-MT-1).
import { charsetFinding, isXLine, MT_LINE_MAX } from "./charset.js";
import { MT101_FINDINGS, type Mt101Eol, type Mt101Finding, type Mt101Location } from "./types.js";

/** Approved address fields by ISO 20022 element name (values as approved, never edited here). */
export interface Mt101AddressFields {
  readonly StrtNm?: string;
  readonly BldgNb?: string;
  readonly BldgNm?: string;
  readonly Flr?: string;
  readonly Room?: string;
  readonly PstBx?: string;
  readonly PstCd?: string;
  readonly TwnNm?: string;
  readonly TwnLctnNm?: string;
  readonly DstrctNm?: string;
  readonly CtrySubDvsn?: string;
  readonly Ctry?: string;
  readonly AdrLine?: readonly string[];
}

/** Coded lines an option F field holds after its first line (`4*(1!n/33x)`). */
export const F_MAX_CODED_LINES = 4;
/** Characters after an `n/` code. */
export const F_VALUE_MAX = MT_LINE_MAX - 2;

export interface RenderOptions {
  /** The message's EOL; CRLF by default (the FIN standard). */
  readonly eol?: Mt101Eol;
}

export type RenderResult =
  | { readonly ok: true; readonly text: string; readonly lines: readonly string[] }
  | { readonly ok: false; readonly findings: readonly Mt101Finding[] };

const present = (v: string | undefined): v is string => v !== undefined && v !== "";

/** The coded value lines of an F option, with a finding for each value that cannot be one line. */
function codedLines(
  nameLines: readonly string[],
  fields: Mt101AddressFields,
): { lines: string[]; findings: Mt101Finding[] } {
  const lines: string[] = [];
  const findings: Mt101Finding[] = [];
  const add = (code: 1 | 2 | 3, target: string, value: string) => {
    const length = Array.from(value).length;
    if (length > F_VALUE_MAX) {
      findings.push({ code: MT101_FINDINGS.valueTooLong, target, length, limit: F_VALUE_MAX });
    }
    const bad = charsetFinding(target, value);
    if (bad) findings.push(bad);
    lines.push(`${code}/${value}`);
  };

  for (const n of nameLines) add(1, "name", n);

  const { StrtNm, BldgNb } = fields;
  if (
    present(StrtNm) &&
    present(BldgNb) &&
    Array.from(`${StrtNm} ${BldgNb}`).length <= F_VALUE_MAX
  ) {
    add(2, "StrtNm", `${StrtNm} ${BldgNb}`);
  } else {
    if (present(StrtNm)) add(2, "StrtNm", StrtNm);
    if (present(BldgNb)) add(2, "BldgNb", BldgNb);
  }
  for (const element of [
    "BldgNm",
    "Flr",
    "Room",
    "PstBx",
    "DstrctNm",
    "TwnLctnNm",
    "CtrySubDvsn",
  ] as const) {
    const v = fields[element];
    if (present(v)) add(2, element, v);
  }
  for (const v of fields.AdrLine ?? []) if (present(v)) add(2, "AdrLine", v);

  if (!present(fields.Ctry) || !present(fields.TwnNm)) {
    findings.push({ code: MT101_FINDINGS.townCountryRequired, target: "TwnNm" });
  } else {
    add(
      3,
      "TwnNm",
      `${fields.Ctry}/${present(fields.PstCd) ? `${fields.PstCd} ` : ""}${fields.TwnNm}`,
    );
  }
  if (lines.length > F_MAX_CODED_LINES) {
    findings.push({
      code: MT101_FINDINGS.valueTooLong,
      target: "lines",
      length: lines.length,
      limit: F_MAX_CODED_LINES,
    });
  }
  return { lines, findings };
}

function renderF(
  tag: "50" | "59",
  firstLine: string | null,
  nameLines: readonly string[],
  fields: Mt101AddressFields,
  options: RenderOptions,
): RenderResult {
  const findings: Mt101Finding[] = [];
  if (firstLine !== null) {
    const length = Array.from(firstLine).length;
    if (length > MT_LINE_MAX) {
      findings.push({
        code: MT101_FINDINGS.valueTooLong,
        target: "account",
        length,
        limit: MT_LINE_MAX,
      });
    }
    const bad = charsetFinding("account", firstLine);
    if (bad) findings.push(bad);
  }
  const coded = codedLines(nameLines, fields);
  findings.push(...coded.findings);
  if (findings.length > 0) return { ok: false, findings };
  const lines = [...(firstLine === null ? [] : [firstLine]), ...coded.lines];
  return { ok: true, lines, text: `:${tag}F:${lines.join(options.eol ?? "\r\n")}` };
}

/**
 * Field 59F (beneficiary) from approved fields. `account` is without its leading `/` (null: no
 * account line). `nameLines` are the name's lines without the `1/` code.
 */
export function renderField59F(
  account: string | null,
  nameLines: readonly string[],
  fields: Mt101AddressFields,
  options: RenderOptions = {},
): RenderResult {
  return renderF("59", account === null ? null : `/${account}`, nameLines, fields, options);
}

/**
 * Field 50F (ordering customer) from approved fields. Its first line is mandatory: `/account`, or a
 * party identifier `CODE/CC/identifier`, passed verbatim (`Mt101Party.account` prefixed with `/`,
 * or `Mt101Party.partyIdentifier`).
 */
export function renderField50F(
  firstLine: string,
  nameLines: readonly string[],
  fields: Mt101AddressFields,
  options: RenderOptions = {},
): RenderResult {
  return renderF("50", firstLine, nameLines, fields, options);
}

/** A field re-emitted from its lines: `:<tag><option>:` + lines joined by the message's EOL. */
export function renderField(
  location: Pick<Mt101Location, "tag" | "option">,
  lines: readonly string[],
  eol: Mt101Eol,
): string {
  return `:${location.tag}${location.option}:${lines.join(eol)}`;
}

/** True when every line of a rendered field is ≤ 35 characters and in the X set. */
export function linesAreValid(text: string): boolean {
  return text.split(/\r?\n/).every((l) => Array.from(l).length <= MT_LINE_MAX && isXLine(l));
}

const UTF8 = new TextEncoder();

/** Replace exactly the field's bytes `[byteStart, byteEnd)` with `newText` (UTF-8). */
export function spliceField(
  original: Uint8Array,
  location: Pick<Mt101Location, "byteStart" | "byteEnd">,
  newText: string,
): Uint8Array {
  const { byteStart, byteEnd } = location;
  if (!(0 <= byteStart && byteStart <= byteEnd && byteEnd <= original.length)) {
    throw new RangeError("The field's byte range is outside the file");
  }
  const insert = UTF8.encode(newText);
  const out = new Uint8Array(original.length - (byteEnd - byteStart) + insert.length);
  out.set(original.subarray(0, byteStart), 0);
  out.set(insert, byteStart);
  out.set(original.subarray(byteEnd), byteStart + insert.length);
  return out;
}

/** Several splices at once (ranges of the same original, non-overlapping), applied last first. */
export function spliceFields(
  original: Uint8Array,
  edits: readonly {
    readonly location: Pick<Mt101Location, "byteStart" | "byteEnd">;
    readonly text: string;
  }[],
): Uint8Array {
  const sorted = [...edits].sort((a, b) => b.location.byteStart - a.location.byteStart);
  for (let i = 1; i < sorted.length; i++) {
    const later = sorted[i - 1];
    const earlier = sorted[i];
    if (later && earlier && earlier.location.byteEnd > later.location.byteStart) {
      throw new RangeError("Field byte ranges overlap");
    }
  }
  return sorted.reduce((bytes, e) => spliceField(bytes, e.location, e.text), original);
}

export interface RewriteResult {
  /** The new file, or the original bytes unchanged when the render was refused. */
  readonly bytes: Uint8Array;
  readonly findings: readonly Mt101Finding[];
}

/** Splice a rendered field into the file; a refused render keeps the original field (and file). */
export function rewriteField(
  original: Uint8Array,
  location: Pick<Mt101Location, "byteStart" | "byteEnd">,
  rendered: RenderResult,
): RewriteResult {
  if (!rendered.ok) return { bytes: original, findings: rendered.findings };
  return { bytes: spliceField(original, location, rendered.text), findings: [] };
}
