/**
 * Feature: structuring-core. P-STR-1, P-STR-2, P-STR-3 and P-STR-5 (M2-10 AC 2) over generated
 * multi-script 4 x 35 records (Latin, accented Latin in NFC and NFD, Cyrillic, CJK, Devanagari,
 * Arabic, whitespace runs, lines up to ~80 characters), with country lines (codes, names, aliases,
 * postcodes) mixed in. A probe dataset port offers span and transform candidates (single entries and
 * chains) over random substrings, plus deliberately wrong ones, so every stage is exercised. Each
 * property also runs against one planted bug and must fail on it.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { addressLine } from "../../test/arbitraries.js";
import { ELEMENT_MAX_LENGTH, type Element, valueLength } from "../elements.js";
import { type Candidate, LENGTH_EXCEEDED, type Proposal, proposalToJson } from "../proposal.js";
import { nfc, type Provenance, recordInput } from "../provenance.js";
import { CHARSET_IDS, type CharsetId, charactersOutside } from "../rules/charsets.js";
import { ISO_3166_ALPHA2 } from "../rules/country-codes.js";
import {
  getTransform,
  TRANSFORMS,
  type TransformRef,
  transformChain,
} from "../transforms/table.js";
import {
  CHARSET_NO_TRANSFORM,
  type DatasetPort,
  type PipelineResult,
  runPipeline,
  transliterate,
} from "./pipeline.js";

const PACK = { id: "cbpr-plus-generic", version: "1.0.0" };

const countryLine = fc.constantFrom(
  "DE",
  "fr",
  "P.R. CHINA",
  "UK",
  "Deutschland",
  "РОССИЯ",
  "日本",
  "भारत",
  "UAE",
  "D-10115 Berlin",
  "1012 AB Amsterdam",
  "75002 PARIS, FRANCE",
  "Москва",
  "Щёлково",
  "東京都",
  "München",
);

/** 1..4 address lines, sometimes ending in a country, town or postcode line. */
const record = fc
  .tuple(
    fc.array(addressLine, { minLength: 1, maxLength: 4 }),
    fc.option(countryLine, { nil: undefined }),
  )
  .map(([lines, tail]) => (tail === undefined ? lines : [...lines.slice(0, 3), tail]));

const ELEMENTS_PROBED: readonly Element[] = ["StrtNm", "TwnNm", "PstCd", "BldgNm", "AdrLine"];
const CHAINS: readonly (readonly TransformRef[])[] = [
  [],
  [{ id: "whitespace.collapse", version: 1 }],
  [{ id: "case.upper", version: 1 }],
  [
    { id: "whitespace.collapse", version: 1 },
    { id: "case.upper", version: 1 },
  ],
  [{ id: "latin-ascii", version: 1 }],
  [
    { id: "iso9-cyrillic", version: 1 },
    { id: "latin-ascii", version: 1 },
  ],
];

interface ProbePick {
  readonly line: number;
  readonly from: number;
  readonly len: number;
  readonly element: Element;
  readonly index: number;
  readonly chain: number;
  /** A deliberately wrong candidate: the value is changed after it is derived. */
  readonly corrupt: boolean;
}

const pick: fc.Arbitrary<ProbePick> = fc.record({
  line: fc.nat(3),
  from: fc.nat(40),
  len: fc.integer({ min: 1, max: 80 }),
  element: fc.constantFrom(...ELEMENTS_PROBED),
  index: fc.nat(2),
  chain: fc.nat(CHAINS.length - 1),
  corrupt: fc.boolean(),
});

const picks = fc.array(pick, { maxLength: 6 });

function replay(members: readonly TransformRef[], s: string): string {
  // Independent of getTransform's composition: apply each table entry in order.
  return members.reduce((acc, m) => {
    const e = TRANSFORMS.find((t) => t.id === m.id && t.version === m.version);
    if (!e) throw new Error(`unknown member ${m.id}@${m.version}`);
    return e.apply(acc);
  }, s);
}

/** The probe's candidates for a record, in the given order. */
function probeCandidates(lines: readonly string[], ps: readonly ProbePick[]): Candidate[] {
  const text = nfc(recordInput(lines));
  const starts: number[] = [];
  let at = 0;
  for (const l of lines) {
    starts.push(at);
    at += nfc(l).length + 1;
  }
  const out: Candidate[] = [];
  for (const p of ps) {
    const li = p.line % Math.max(1, lines.length);
    const lineText = nfc(lines[li] ?? "");
    const s = (starts[li] ?? 0) + Math.min(p.from, lineText.length);
    const e = Math.min(s + p.len, (starts[li] ?? 0) + lineText.length);
    if (e <= s || !text.slice(s, e).isWellFormed()) continue;
    const members = CHAINS[p.chain] ?? [];
    let value = replay(members, text.slice(s, e));
    if (value.length === 0) continue;
    if (p.corrupt) value = `${value}X`;
    const element =
      p.element === "AdrLine" ? { element: "AdrLine" as const, index: p.index } : p.element;
    const source = { start: s, end: e };
    const provenance: Provenance =
      members.length === 0
        ? { kind: "span", span: source }
        : members.length === 1 && members[0]
          ? { kind: "transform", transform: members[0], source }
          : {
              kind: "transform",
              transform: {
                id: members.map((m) => `${m.id}@${m.version}`).join(">"),
                version: 2,
              },
              source,
            };
    out.push({ element, value, provenance });
  }
  return out;
}

const probe = (cands: readonly Candidate[]): DatasetPort => ({ lookup: async () => cands });

async function run(
  lines: readonly string[],
  cands: readonly Candidate[],
  charset: CharsetId | null,
): Promise<PipelineResult> {
  return runPipeline(
    { id: "rec-1", originalLines: lines },
    { pack: PACK, charset, dataset: probe(cands) },
  );
}

/** P-STR-1's check: every field is the input or its declared chain applied to an input span. */
function neverInvents(lines: readonly string[], proposal: Checked): boolean {
  const text = nfc(recordInput(lines));
  return proposal.fields.every((f) => {
    const p = f.provenance;
    if (p.kind === "span") return text.slice(p.span.start, p.span.end) === f.value;
    if (p.kind === "transform") {
      const members = transformChain(p.transform);
      return (
        members !== undefined &&
        replay(members, text.slice(p.source.start, p.source.end)) === f.value
      );
    }
    if (p.kind === "inferred") {
      const from = "span" in p.from ? p.from.span : null;
      return (
        p.ruleId === "country.postcode-shape" &&
        f.element === "Ctry" &&
        ISO_3166_ALPHA2.has(f.value) &&
        from !== null &&
        from.end > from.start &&
        from.end <= text.length
      );
    }
    return false;
  });
}

type Checked = Pick<Proposal, "fields" | "findings" | "rejected">;

/** P-STR-2's check: no value is shortened; an over-length value is kept with a finding. */
function neverTruncates(
  cands: readonly Candidate[],
  proposal: Checked,
  lines: readonly string[],
): boolean {
  if (!neverInvents(lines, proposal)) return false;
  for (const f of proposal.fields) {
    if (valueLength(f.value) > ELEMENT_MAX_LENGTH[f.element]) {
      const flagged = proposal.findings.some(
        (x) =>
          x.ruleId === LENGTH_EXCEEDED &&
          x.target?.element === f.element &&
          x.target.index === f.index,
      );
      if (!flagged) return false;
    }
  }
  // Every valid candidate is proposed whole, or emptied by a conflict; never cut.
  const text = nfc(recordInput(lines));
  for (const c of cands) {
    const p = c.provenance;
    const src = p.kind === "span" ? p.span : p.kind === "transform" ? p.source : null;
    if (!src) continue;
    const members = p.kind === "transform" ? (transformChain(p.transform) ?? []) : [];
    if (replay(members, text.slice(src.start, src.end)) !== c.value) continue;
    // A whitespace-only value is no value (BL-01 7183591795): rejected whole, never shortened.
    if (c.value.trim() === "") {
      if (!proposal.rejected.some((r) => r.reason === "value.empty")) return false;
      continue;
    }
    const ref = typeof c.element === "string" ? { element: c.element, index: 0 } : c.element;
    const field = proposal.fields.find((f) => f.element === ref.element && f.index === ref.index);
    const conflicted = proposal.rejected.some((r) => r.reason === "field.conflict");
    if (field && field.value !== c.value && !conflicted) return false;
    if (!field && !conflicted) return false;
  }
  return true;
}

/** P-STR-5's check over one candidate's transliteration. */
function charsetOrEmpty(
  candidate: Candidate,
  charset: CharsetId,
  result: ReturnType<typeof transliterate>,
): boolean {
  if ("candidate" in result) return charactersOutside(result.candidate.value, charset).length === 0;
  const target =
    typeof candidate.element === "string" ? candidate.element : candidate.element.element;
  return (
    result.finding.ruleId === CHARSET_NO_TRANSFORM && result.finding.target?.element === target
  );
}

const charsetArb = fc.constantFrom<CharsetId | null>(null, ...CHARSET_IDS);

describe("P-STR-1 never invent", () => {
  it("P-STR-1: every value is an NFC input span or its declared chain applied to one (1000 runs)", async () => {
    const seen = { span: 0, transform: 0, chain: 0, inferred: 0, rejected: 0, charset: 0, long: 0 };
    await fc.assert(
      fc.asyncProperty(record, picks, charsetArb, async (lines, ps, charset) => {
        const r = await run(lines, probeCandidates(lines, ps), charset);
        expect(neverInvents(lines, r.proposal)).toBe(true);
        for (const f of r.proposal.fields) {
          if (f.provenance.kind === "span") seen.span++;
          if (f.provenance.kind === "inferred") seen.inferred++;
          if (f.provenance.kind === "transform") {
            seen.transform++;
            if (f.provenance.transform.id.includes(">")) seen.chain++;
          }
        }
        seen.rejected += r.proposal.rejected.length;
        seen.charset += r.proposal.findings.filter((x) => x.ruleId === CHARSET_NO_TRANSFORM).length;
        seen.long += r.proposal.findings.filter((x) => x.ruleId === LENGTH_EXCEEDED).length;
      }),
      { numRuns: 1000 },
    );
    // The generator reaches every kind of outcome the property is about.
    for (const n of Object.values(seen)) expect(n).toBeGreaterThan(0);
    console.log(`P-STR-1 coverage over 1000 runs: ${JSON.stringify(seen)}`);
  });

  it("P-STR-1 catches planted bug: a value built by concatenating two unrelated spans", async () => {
    const out = await fc.check(
      fc.asyncProperty(record, picks, async (lines, ps) => {
        const r = await run(lines, probeCandidates(lines, ps), null);
        const fs = r.proposal.fields;
        const planted =
          fs.length >= 2
            ? fs.map((f, i) => (i === 0 ? { ...f, value: f.value + (fs[1]?.value ?? "") } : f))
            : fs;
        return neverInvents(lines, { ...r.proposal, fields: planted });
      }),
      { numRuns: 1000, seed: 2010 },
    );
    expect(out.failed).toBe(true);
    console.log(`P-STR-1: planted bug caught after ${out.numRuns} runs; seed=2010`);
  });
});

describe("P-STR-2 never truncate", () => {
  it("P-STR-2: no value is shortened; over-length values carry length.exceeded (1000 runs)", async () => {
    await fc.assert(
      fc.asyncProperty(record, picks, async (lines, ps) => {
        const cands = probeCandidates(lines, ps);
        const r = await run(lines, cands, null);
        expect(neverTruncates(cands, r.proposal, lines)).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });

  it("P-STR-2 catches planted bug: values sliced to the element's max length, not flagged", async () => {
    const out = await fc.check(
      fc.asyncProperty(record, picks, async (lines, ps) => {
        const cands = probeCandidates(lines, ps);
        const r = await run(lines, cands, null);
        const fields = r.proposal.fields.map((f) => ({
          ...f,
          value: [...f.value].slice(0, ELEMENT_MAX_LENGTH[f.element]).join(""),
        }));
        const findings = r.proposal.findings.filter((x) => x.ruleId !== LENGTH_EXCEEDED);
        return neverTruncates(cands, { ...r.proposal, fields, findings }, lines);
      }),
      { numRuns: 1000, seed: 2020 },
    );
    expect(out.failed).toBe(true);
    console.log(`P-STR-2: planted bug caught after ${out.numRuns} runs; seed=2020`);
  });
});

describe("P-STR-3 determinism", () => {
  it("P-STR-3: same record, pack and transform table -> byte-identical Proposal, in any candidate order (500 runs)", async () => {
    await fc.assert(
      fc.asyncProperty(record, picks, charsetArb, async (lines, ps, charset) => {
        const cands = probeCandidates(lines, ps);
        const a = await run(lines, cands, charset);
        const b = await run(lines, [...cands].reverse(), charset);
        expect(proposalToJson(a.proposal)).toBe(proposalToJson(b.proposal));
        expect(a.transformTable).toBe("transform-table@2");
      }),
      { numRuns: 500 },
    );
  });

  it("P-STR-3 catches planted bug: a stage with hidden state across runs", async () => {
    let calls = 0;
    const stateful: DatasetPort = {
      lookup: async (req) => {
        calls++;
        const line = req.lines[0] ?? "";
        return calls % 2 === 1 && line.length > 0
          ? [
              {
                element: "AdrLine",
                value: line,
                provenance: { kind: "span", span: { start: 0, end: line.length } },
              },
            ]
          : [];
      },
    };
    const out = await fc.check(
      fc.asyncProperty(record, async (lines) => {
        const go = () =>
          runPipeline(
            { id: "rec-1", originalLines: lines },
            { pack: PACK, charset: null, dataset: stateful },
          );
        const first = proposalToJson((await go()).proposal);
        const second = proposalToJson((await go()).proposal);
        return first === second;
      }),
      { numRuns: 500, seed: 2030 },
    );
    expect(out.failed).toBe(true);
    console.log(`P-STR-3: planted bug caught after ${out.numRuns} runs; seed=2030`);
  });
});

describe("P-STR-5 charset or empty", () => {
  const charset = fc.constantFrom(...CHARSET_IDS);

  it("P-STR-5: after the charset chain a value is inside the charset, or empty with the finding (500 runs)", async () => {
    await fc.assert(
      fc.asyncProperty(record, picks, charset, async (lines, ps, cs) => {
        const text = nfc(recordInput(lines));
        const cands = probeCandidates(lines, ps);
        for (const c of cands) expect(charsetOrEmpty(c, cs, transliterate(text, c, cs))).toBe(true);
        const r = await run(lines, cands, cs);
        for (const f of r.proposal.fields) expect(charactersOutside(f.value, cs)).toEqual([]);
        // An occurrence the stage emptied is reported (unless another candidate fills it).
        for (const c of cands) {
          const res = transliterate(text, c, cs);
          if ("finding" in res) {
            expect(r.proposal.findings.some((x) => x.ruleId === CHARSET_NO_TRANSFORM)).toBe(true);
          }
        }
      }),
      { numRuns: 500 },
    );
  });

  it("P-STR-5 catches planted bug: Latin-ASCII only (no iso9-cyrillic) and no charset check", async () => {
    const planted = (text: string, c: Candidate): ReturnType<typeof transliterate> => {
      const p = c.provenance;
      const src = p.kind === "span" ? p.span : p.kind === "transform" ? p.source : null;
      if (!src) return { candidate: c };
      const t = getTransform("latin-ascii", 1);
      return {
        candidate: {
          element: c.element,
          value: t ? t.apply(text.slice(src.start, src.end)) : c.value,
          provenance: {
            kind: "transform",
            transform: { id: "latin-ascii", version: 1 },
            source: src,
          },
        },
      };
    };
    const out = await fc.check(
      fc.property(record, picks, charset, (lines, ps, cs) => {
        const text = nfc(recordInput(lines));
        return probeCandidates(lines, ps).every((c) => charsetOrEmpty(c, cs, planted(text, c)));
      }),
      { numRuns: 500, seed: 2050 },
    );
    expect(out.failed).toBe(true);
    console.log(`P-STR-5: planted bug caught after ${out.numRuns} runs; seed=2050`);
  });
});
