// Domain arbitraries for the MT101 property tests (M2-04). Test-only: excluded from the build.
// Messages have a sequence A and 1..4 sequences B with every option of 50a and 59a, CRLF or LF, an
// optional BOM and 1..2 messages per file. Line text mixes SWIFT X characters with tabs, non-breaking
// spaces, whitespace runs, NFC and NFD Latin with diacritics, CJK, Devanagari, Arabic and Cyrillic,
// and lengths around the 35-character line (34, 35, 36).
import fc from "fast-check";
import type { Mt101AddressFields } from "./write.js";

export const NUM_RUNS = Math.max(500, Number(process.env.FC_NUM_RUNS ?? 0) || 0);

const X = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789/-?:().,'+ ";
const OTHER = ["\t", " ", "   ", "é", "é", "Ø", "ß", "東", "京", "ह", "ि", "ع", "Ж", "ж"];

const xChar = fc.constantFrom(...Array.from(X));
const anyChar = fc.oneof(
  { weight: 5, arbitrary: xChar },
  { weight: 1, arbitrary: fc.constantFrom(...OTHER) },
);

/** Lengths around the line limit, plus short ones. */
const lineLength = fc.oneof(fc.integer({ min: 1, max: 12 }), fc.constantFrom(33, 34, 35, 36));

const textOf = (char: fc.Arbitrary<string>, length = lineLength) =>
  length.chain((n) => fc.array(char, { minLength: n, maxLength: n }).map((cs) => cs.join("")));

/**
 * A continuation line: never starts with `:` (that would be a new field), `-` (`-}` closes the
 * block) or `/` (an account line), and holds no `{`, `}`, CR or LF.
 */
export const contentLine = textOf(anyChar).map((s) => (/^[:/-]/.test(s) ? `X${s}` : s));
/** X characters only (for values the writer must accept when they fit). */
export const xLine = textOf(xChar).map((s) => (/^[:-]/.test(s) ? `X${s}` : s));

const account = textOf(xChar, fc.integer({ min: 4, max: 34 })).map(
  (s) => `/${s.replace(/^[:/-]/, "A")}`,
);
const bic = fc.constantFrom("EXMPGB2L", "EXMPDEFFXXX", "EXMPNL2A");
const country = fc.constantFrom("DE", "FR", "GB", "JP", "IN", "AE", "RU", "ZZ");

export interface GenField {
  readonly tag: string;
  readonly option: string;
  readonly lines: readonly string[];
}

const field = (tag: string, option: string, lines: fc.Arbitrary<readonly string[]>) =>
  lines.map((l): GenField => ({ tag, option, lines: l }));

const coded = (code: number) => contentLine.map((s) => `${code}/${s}`);
const fLines = fc
  .tuple(
    fc.array(coded(1), { minLength: 1, maxLength: 2 }),
    fc.array(coded(2), { maxLength: 2 }),
    fc.tuple(country, contentLine).map(([c, t]) => `3/${c}/${t}`),
    fc.array(coded(4), { maxLength: 1 }),
  )
  .map(([n, a, t, o]) => [...n, ...a, t, ...o]);
const freeLines = fc.array(contentLine, { minLength: 1, maxLength: 4 });

const orderingCustomer = fc.oneof(
  field(
    "50",
    "F",
    fc
      .tuple(fc.oneof(account, fc.constant("IDNO/DE/SYNTH0001")), fLines)
      .map(([a, l]) => [a, ...l]),
  ),
  field(
    "50",
    "G",
    fc.tuple(account, bic).map(([a, b]) => [a, b]),
  ),
  field(
    "50",
    "H",
    fc.tuple(account, freeLines).map(([a, l]) => [a, ...l]),
  ),
);
const instructingParty = fc.oneof(
  field(
    "50",
    "C",
    bic.map((b) => [b]),
  ),
  field("50", "L", fc.constant(["SYNTHPARTY01"])),
);
const beneficiary = fc.oneof(
  field(
    "59",
    "",
    fc
      .tuple(fc.option(account, { nil: undefined }), freeLines)
      .map(([a, l]) => (a ? [a, ...l] : l)),
  ),
  field(
    "59",
    "A",
    fc.tuple(fc.option(account, { nil: undefined }), bic).map(([a, b]) => (a ? [a, b] : [b])),
  ),
  field(
    "59",
    "F",
    fc.tuple(fc.option(account, { nil: undefined }), fLines).map(([a, l]) => (a ? [a, ...l] : l)),
  ),
);
const simple = (tag: string, option: string, value: string): GenField => ({
  tag,
  option,
  lines: [value],
});

const transaction = fc
  .tuple(
    fc.integer({ min: 1, max: 9999 }),
    fc.option(orderingCustomer, { nil: undefined }),
    beneficiary,
  )
  .map(([n, oc, b]): GenField[] => [
    simple("21", "", `TX-${n}`),
    simple("32B", "", "EUR1,"),
    ...(oc ? [oc] : []),
    b,
    simple("71A", "", "SHA"),
  ]);

export interface GenMessage {
  readonly header: string;
  readonly trailer: string;
  /** Fields per sequence: [A, B1, B2, …]. */
  readonly sequences: readonly (readonly GenField[])[];
}

const message = fc
  .tuple(
    fc.option(instructingParty, { nil: undefined }),
    fc.option(orderingCustomer, { nil: undefined }),
    fc.array(transaction, { minLength: 1, maxLength: 4 }),
    fc.boolean(),
    fc.boolean(),
  )
  .map(
    ([ip, oc, txs, b3, b5]): GenMessage => ({
      header: `{1:F01EXMPGB2LAXXX0000000001}{2:I101EXMPDEFFXXXXN}${b3 ? "{3:{108:SYNTH}}" : ""}`,
      trailer: b5 ? "{5:{CHK:000000000000}}" : "",
      sequences: [
        [
          simple("20", "", "SYNTH-REF"),
          simple("28D", "", "1/1"),
          ...(ip ? [ip] : []),
          ...(oc ? [oc] : []),
          simple("30", "", "261201"),
        ],
        ...txs,
      ],
    }),
  );

export interface GenFile {
  readonly eol: "\r\n" | "\n";
  readonly bom: boolean;
  readonly messages: readonly GenMessage[];
}

export const mt101File: fc.Arbitrary<GenFile> = fc.record({
  eol: fc.constantFrom("\r\n" as const, "\n" as const),
  bom: fc.boolean(),
  messages: fc.array(message, { minLength: 1, maxLength: 2 }),
});

export function serialiseMt101(f: GenFile): Uint8Array {
  const body = f.messages
    .map((m) => {
      const fields = m.sequences.flat().map((g) => `:${g.tag}${g.option}:${g.lines.join(f.eol)}`);
      return `${m.header}{4:${f.eol}${fields.join(f.eol)}${f.eol}-}${m.trailer}`;
    })
    .join(f.eol);
  return new TextEncoder().encode(`${f.bom ? "﻿" : ""}${body}`);
}

/** Party fields (50F, 50H, 59, 59F) in file order, with their message and transaction index. */
export function generatedParties(
  f: GenFile,
): { message: number; txIndex: number; field: GenField }[] {
  return f.messages.flatMap((m, message) =>
    m.sequences.flatMap((seq, txIndex) =>
      seq
        .filter(
          (g) =>
            (g.tag === "50" && (g.option === "F" || g.option === "H")) ||
            (g.tag === "59" && (g.option === "" || g.option === "F")),
        )
        .map((field) => ({ message, txIndex, field })),
    ),
  );
}

/** A value for the writer: X text or not, around the 33-character value limit. */
const value = fc.oneof(
  { weight: 8, arbitrary: textOf(xChar, fc.integer({ min: 1, max: 20 })) },
  { weight: 2, arbitrary: textOf(xChar, fc.constantFrom(32, 33, 34, 35, 36)) },
  { weight: 1, arbitrary: textOf(anyChar, fc.integer({ min: 1, max: 36 })) },
);

/** Town and country always (rarely empty); street, number, postcode often; at most one more line. */
const writerFields: fc.Arbitrary<Mt101AddressFields> = fc
  .tuple(
    fc.record(
      {
        StrtNm: value,
        BldgNb: textOf(xChar, fc.integer({ min: 1, max: 5 })),
        PstCd: textOf(xChar, fc.integer({ min: 4, max: 10 })),
        TwnNm: value,
        Ctry: fc.oneof(
          { weight: 9, arbitrary: country },
          { weight: 1, arbitrary: fc.constant("") },
        ),
      },
      { requiredKeys: ["TwnNm", "Ctry"] },
    ),
    fc.oneof(
      fc.constant({}),
      value.map((v) => ({ BldgNm: v })),
      value.map((v) => ({ PstBx: v })),
      value.map((v) => ({ CtrySubDvsn: v })),
      fc.array(value, { minLength: 1, maxLength: 2 }).map((AdrLine) => ({ AdrLine })),
    ),
  )
  .map(([base, extra]) => ({ ...base, ...extra }));

export const writerInput = fc.record({
  tag: fc.constantFrom("50" as const, "59" as const),
  account: fc.option(textOf(xChar, fc.constantFrom(5, 12, 20, 33, 34, 35, 36)), { nil: null }),
  nameLines: fc.array(value, { minLength: 1, maxLength: 2 }),
  fields: writerFields,
});
