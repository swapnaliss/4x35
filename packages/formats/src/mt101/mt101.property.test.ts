/**
 * The MT101 codec properties of `.kiro/specs/ingest-mt101/design.md` (M2-04, AC 2), each ≥ 500 runs
 * over generated MT101 files (1–2 messages, sequence A and 1–4 sequences B, every option of 50a and
 * 59a, CRLF or LF, optional BOM, non-X text, lengths 34/35/36). Each property catches a planted bug.
 *   P1 (P-MT-1)  bytes outside a replaced field are unchanged
 *   P2 (P-MT-2)  re-emitting every field unchanged returns the original bytes
 *   P3 (P-MT-3)  every emitted line is ≤ 35 characters and in SWIFT X, or the write is refused
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isXLine, MT_LINE_MAX } from "./charset.js";
import { readMt101 } from "./read.js";
import {
  type GenFile,
  generatedParties,
  mt101File,
  NUM_RUNS,
  serialiseMt101,
  writerInput,
  xLine,
} from "./test-support.js";
import { MT101_FINDINGS, type Mt101Eol, type Mt101Location } from "./types.js";
import {
  type Mt101AddressFields,
  type RenderResult,
  renderField,
  renderField50F,
  renderField59F,
  rewriteField,
  spliceField,
  spliceFields,
} from "./write.js";

const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

function expectCaught<T>(name: string, property: fc.IProperty<T>, seed: number) {
  const result = fc.check(property, { numRuns: NUM_RUNS, seed });
  expect(result.failed, `${name}: the planted bug was not caught`).toBe(true);
  console.log(
    `${name}: planted bug caught after ${result.numRuns} runs; seed=${result.seed}; counterexample=${JSON.stringify(result.counterexample).slice(0, 200)}`,
  );
}

function read(f: GenFile) {
  const r = readMt101(serialiseMt101(f));
  if (!r.ok) throw new Error(`generated file not read: ${JSON.stringify(r.findings)}`);
  return r;
}

// Reader model check (not one of P-MT-1..3): the reader sees exactly the generated party fields.
describe("readMt101 on generated files", () => {
  it(`returns every generated 50F/50H/59/59F with its message, transaction and lines (${NUM_RUNS} runs)`, () => {
    fc.assert(
      fc.property(mt101File, (f) => {
        const r = read(f);
        const expected = generatedParties(f);
        expect(r.eol).toBe(f.eol);
        expect(
          r.parties.map((p) => [
            p.location.message,
            p.location.txIndex,
            p.location.tag,
            p.location.option,
            p.lines,
          ]),
        ).toEqual(
          expected.map((e) => [e.message, e.txIndex, e.field.tag, e.field.option, e.field.lines]),
        );
      }),
      { numRuns: NUM_RUNS },
    );
  }, 300_000);
});

// P1 ───────────────────────────────────────────────────────────────────────────────────────────
type Splice = typeof spliceField;

const p1 = (splice: Splice) =>
  fc.property(
    mt101File,
    fc.nat(),
    fc.array(xLine, { minLength: 1, maxLength: 5 }),
    (f, pick, newLines) => {
      const bytes = serialiseMt101(f);
      const r = read(f);
      fc.pre(r.parties.length > 0);
      const party = r.parties[pick % r.parties.length];
      if (!party) return;
      const { byteStart, byteEnd } = party.location;
      const newText = `:59F:${newLines.join(r.eol)}`;
      const out = splice(bytes, party.location, newText);
      const inserted = new TextEncoder().encode(newText);
      expect(same(out.subarray(0, byteStart), bytes.subarray(0, byteStart))).toBe(true);
      expect(same(out.subarray(byteStart, byteStart + inserted.length), inserted)).toBe(true);
      expect(same(out.subarray(byteStart + inserted.length), bytes.subarray(byteEnd))).toBe(true);
    },
  );

/** Planted bug: the splice also swallows the EOL after the field. */
const spliceEatingEol: Splice = (original, location, newText) => {
  const eolLength = original[location.byteEnd] === 0x0d ? 2 : 1;
  return spliceField(original, { ...location, byteEnd: location.byteEnd + eolLength }, newText);
};

describe("P1 (P-MT-1): bytes outside a replaced field are unchanged", () => {
  it(`P-MT-1 holds (${NUM_RUNS} runs)`, () => {
    fc.assert(p1(spliceField), { numRuns: NUM_RUNS });
  }, 300_000);
  it("P-MT-1 catches a planted bug (the splice swallows the EOL after the field)", () => {
    expectCaught("P-MT-1", p1(spliceEatingEol), 2041);
  }, 300_000);
});

// P2 ───────────────────────────────────────────────────────────────────────────────────────────
type Render = (
  location: Pick<Mt101Location, "tag" | "option">,
  lines: readonly string[],
  eol: Mt101Eol,
) => string;

const p2 = (render: Render) =>
  fc.property(mt101File, (f) => {
    const bytes = serialiseMt101(f);
    const r = read(f);
    const edits = r.messages.flatMap((m) =>
      m.fields.map((field) => ({
        location: field.location,
        text: render(field.location, field.lines, m.eol),
      })),
    );
    expect(same(spliceFields(bytes, edits), bytes)).toBe(true);
    // The parties alone, too: the fields an export would rewrite.
    const partyEdits = r.parties.map((p) => ({
      location: p.location,
      text: render(p.location, p.lines, r.eol),
    }));
    expect(same(spliceFields(bytes, partyEdits), bytes)).toBe(true);
  });

/** Planted bug: the re-emit joins lines with LF whatever the message's EOL. */
const renderLf: Render = (location, lines) => renderField(location, lines, "\n");

describe("P2 (P-MT-2): re-emitting every field unchanged returns the original bytes", () => {
  it(`P-MT-2 holds (${NUM_RUNS} runs)`, () => {
    fc.assert(p2(renderField), { numRuns: NUM_RUNS });
  }, 300_000);
  it("P-MT-2 catches a planted bug (EOL normalised to LF)", () => {
    expectCaught("P-MT-2", p2(renderLf), 2042);
  }, 300_000);
});

// P3 ───────────────────────────────────────────────────────────────────────────────────────────
type RenderF = (
  tag: "50" | "59",
  account: string | null,
  nameLines: readonly string[],
  fields: Mt101AddressFields,
) => RenderResult;

const renderF: RenderF = (tag, account, nameLines, fields) =>
  tag === "59"
    ? renderField59F(account, nameLines, fields)
    : renderField50F(`/${account ?? "SYNTHACC"}`, nameLines, fields);

const REFUSALS = new Set<string>([
  MT101_FINDINGS.valueTooLong,
  MT101_FINDINGS.charset,
  MT101_FINDINGS.townCountryRequired,
]);

/** The values the caller asked for, as they must appear (whole) in a rendered field. */
function wanted(nameLines: readonly string[], fields: Mt101AddressFields): string[] {
  const { AdrLine, Ctry, TwnNm, PstCd, StrtNm, BldgNb, ...rest } = fields;
  return [
    ...nameLines,
    ...Object.values(rest),
    ...(AdrLine ?? []),
    ...[StrtNm, BldgNb, Ctry, TwnNm, PstCd].filter((v): v is string => v !== undefined),
  ].filter((v) => v !== "");
}

const ORIGINAL = new TextEncoder().encode(
  "{1:F01X}{2:I101X}{4:\r\n:20:R\r\n:21:T\r\n:59:NAME\r\n-}",
);
const LOCATION = (() => {
  const byteStart = new TextDecoder().decode(ORIGINAL).indexOf(":59:NAME");
  return { byteStart, byteEnd: byteStart + ":59:NAME".length };
})();

const p3 = (render: RenderF) =>
  fc.property(writerInput, ({ tag, account, nameLines, fields }) => {
    const r = render(tag, account, nameLines, fields);
    if (r.ok) {
      // Every line (the first without its `:<tag>F:`) is ≤ 35 characters, all in SWIFT X.
      const head = `:${tag}F:`;
      expect(r.text.startsWith(head)).toBe(true);
      const lines = r.text.slice(head.length).split("\r\n");
      for (const line of lines) {
        expect(Array.from(line).length).toBeLessThanOrEqual(MT_LINE_MAX);
        expect(isXLine(line)).toBe(true);
      }
      // Never shortened: every value stands whole on some line.
      for (const v of wanted(nameLines, fields))
        expect(lines.some((l) => l.includes(v))).toBe(true);
    } else {
      expect(r.findings.length).toBeGreaterThan(0);
      for (const f of r.findings) expect(REFUSALS.has(f.code)).toBe(true);
      const out = rewriteField(ORIGINAL, LOCATION, r);
      expect(same(out.bytes, ORIGINAL)).toBe(true);
    }
  });

/** Planted bug: values are cut to 33 characters instead of refused. */
const cut = (v: string) => Array.from(v).slice(0, 33).join("");
const renderCutting: RenderF = (tag, account, nameLines, fields) =>
  renderF(
    tag,
    account,
    nameLines.map(cut),
    Object.fromEntries(
      Object.entries(fields).map(([k, v]) => [k, Array.isArray(v) ? v.map(cut) : cut(v as string)]),
    ) as Mt101AddressFields,
  );

describe("P3 (P-MT-3): every emitted line is ≤ 35 characters and in SWIFT X, or the write is refused", () => {
  it(`P-MT-3 holds (${NUM_RUNS} runs)`, () => {
    expect(new TextDecoder().decode(ORIGINAL.subarray(LOCATION.byteStart, LOCATION.byteEnd))).toBe(
      ":59:NAME",
    );
    // Both outcomes are exercised: count the renders that succeed.
    let rendered = 0;
    const counting: RenderF = (...args) => {
      const r = renderF(...args);
      if (r.ok) rendered++;
      return r;
    };
    fc.assert(p3(counting), { numRuns: NUM_RUNS });
    console.log(`P-MT-3: ${rendered} of ${NUM_RUNS} renders succeeded, the rest were refused`);
    expect(rendered).toBeGreaterThan(NUM_RUNS / 10);
    expect(rendered).toBeLessThan(NUM_RUNS);
  }, 300_000);
  it("P-MT-3 catches a planted bug (values cut to 33 characters)", () => {
    expectCaught("P-MT-3", p3(renderCutting), 2043);
  }, 300_000);
});
