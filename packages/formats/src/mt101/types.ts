// MT101 codec types (M2-04, `.kiro/specs/ingest-mt101/`). Pure data, no I/O.

/** Finding codes of the MT101 codec. */
export const MT101_FINDINGS = {
  /** The file is not valid UTF-8 (the X character set is ASCII; anything else is a broken file). */
  decodeError: "mt101.decode_error",
  /** No MT101 message, a message without block 4, or block 4 not closed by `-}`. */
  malformed: "mt101.malformed",
  /** A value does not fit the field's 35-character lines (or its line count): never shortened. */
  valueTooLong: "mt101.value_too_long",
  /** A new value holds characters outside the SWIFT X character set: never replaced. */
  charset: "mt101.charset",
  /** An F option needs a country and a town for its `3/` line. */
  townCountryRequired: "mt101.town_country_required",
} as const;
export type Mt101FindingCode = (typeof MT101_FINDINGS)[keyof typeof MT101_FINDINGS];

/**
 * A finding. It names the element or line and counts, never the value itself (findings travel into
 * logs and reports).
 */
export interface Mt101Finding {
  readonly code: Mt101FindingCode;
  /** The element (`StrtNm`, `TwnNm`, …), `account`, `name` or `lines` the finding is about. */
  readonly target?: string;
  /** The length in characters of the value or line that does not fit. */
  readonly length?: number;
  /** The limit it was checked against (characters or lines). */
  readonly limit?: number;
  /** The distinct characters outside the X set, in order of first appearance. */
  readonly characters?: readonly string[];
  /** 0-based message index, for reader findings. */
  readonly message?: number;
}

/** The options of fields 50a and 59a in MT101 ("" is 59 with no letter). */
export const MT101_OPTIONS = ["", "A", "C", "F", "G", "H", "L"] as const;
export type Mt101Option = (typeof MT101_OPTIONS)[number];

/** Where a field sits in the original bytes. Byte offsets include a BOM, if any. */
export interface Mt101Location {
  readonly kind: "mt";
  /** 0-based index of the message in the file. */
  readonly message: number;
  /** 0 = sequence A; 1..n = the n-th sequence B (transaction). */
  readonly txIndex: number;
  /** The tag's two digits, e.g. "50" or "59". */
  readonly tag: string;
  /** The option letter, "" when there is none. */
  readonly option: string;
  /** Offset of the field's leading `:`. */
  readonly byteStart: number;
  /** Offset just after its last line (the EOL is not part of the field). */
  readonly byteEnd: number;
}

/** One field of block 4, with every line verbatim. */
export interface Mt101Field {
  readonly location: Mt101Location;
  /** The content lines: the first is the text after `:tag:`. */
  readonly lines: readonly string[];
}

export type Mt101Eol = "\r\n" | "\n";

export interface Mt101Message {
  readonly index: number;
  readonly eol: Mt101Eol;
  /** Every field of block 4, in order. */
  readonly fields: readonly Mt101Field[];
  /** Number of sequence B (transactions). */
  readonly transactions: number;
}

/** A party with an address: 50F, 50H, 59 or 59F. */
export interface Mt101Party {
  readonly location: Mt101Location;
  /** 50a: `debtor` (ordering customer); 59a: `creditor` (beneficiary). */
  readonly partyRole: "debtor" | "creditor";
  /** The first line without its leading `/`, when the first line is an account; else null. */
  readonly account: string | null;
  /** 50F only: the first line when it is a party identifier (`CODE/CC/id`), verbatim. */
  readonly partyIdentifier: string | null;
  /** Option F: the `1/` lines with their code. Free format: the first line after the account. */
  readonly nameLines: readonly string[];
  /** The name: the name lines' text (F: without `1/`), joined by `\n`; null when there is none. */
  readonly name: string | null;
  /** Option F: the `2/` and `3/` lines with their codes. Free format: the lines after the name. */
  readonly addressLines: readonly string[];
  /** Every line of the field, verbatim. */
  readonly lines: readonly string[];
  /** Option F: the country code of the first `3/CC/` line when it is a known ISO code; else null. */
  readonly countryHint: string | null;
}

export type Mt101ReadResult =
  | {
      readonly ok: true;
      readonly eol: Mt101Eol;
      readonly messages: readonly Mt101Message[];
      readonly parties: readonly Mt101Party[];
    }
  | { readonly ok: false; readonly findings: readonly Mt101Finding[] };
