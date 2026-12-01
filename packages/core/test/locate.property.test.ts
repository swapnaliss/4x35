/**
 * Properties P1 and P2 of `.kiro/specs/llm-labeller/design.md` (M2-14), each also run against a
 * planted bug the property must catch.
 *
 * P1: every accepted label maps to a substring that occurs exactly once in the NFC input.
 * P2: no accepted value is anything other than that substring: provenance `span`, and the offsets
 *     reproduce the value from the NFC input; the Proposal constructor accepts it unchanged.
 *
 * Inputs mix NFD and NFC spellings (so normalisation matters) over a small alphabet (so tokens
 * repeat). Labels are slices of the input (often repeated), paraphrases, absent words, multi-line
 * slices, empty strings, Ctry and AdrLine labels, and labels for elements a deterministic stage
 * already filled.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  buildProposal,
  type Candidate,
  isLlmElement,
  LLM_ELEMENTS,
  LLM_SUBSTRING_NOT_UNIQUE,
  type LlmLabel,
  type Located,
  locateLabels,
  nfc,
  occurrences,
} from "../src/index.js";

const NUM_RUNS = 500;
const PACK = { id: "test-pack", version: "1.0.0" };

/** Tokens with NFD/NFC twins and repeats: "é" vs "é", "Lyon" twice, digits. */
const TOKEN = fc.constantFrom(
  "Lyon",
  "Rue",
  "de",
  "12",
  "69003",
  "Café",
  "Café",
  "STR.",
  "Grün",
  "Grün",
  "A",
  "B",
  "4",
  "Ålesund",
  "Ålesund",
);
const LINE = fc.array(TOKEN, { minLength: 1, maxLength: 5 }).map((t) => t.join(" "));
const LINES = fc.array(LINE, { minLength: 1, maxLength: 4 });
const ELEMENT = fc.constantFrom<string>(...LLM_ELEMENTS, "Ctry", "AdrLine", "Nonsense");

/** A label: a slice of the (raw, not normalised) input, a word, a paraphrase, or noise. */
function labelArb(lines: readonly string[]): fc.Arbitrary<LlmLabel> {
  const raw = lines.join("\n");
  const slice = fc
    .tuple(fc.nat(raw.length), fc.nat(raw.length))
    .map(([a, b]) => raw.slice(Math.min(a, b), Math.max(a, b)));
  const substring = fc.oneof(
    slice,
    TOKEN,
    fc.constantFrom("STRASSE", "LONDON", "", " ", "Lyon\n69003"),
  );
  return fc.record({ element: ELEMENT, substring });
}

const SCENARIO = LINES.chain((lines) =>
  fc.record({
    lines: fc.constant(lines),
    labels: fc.array(labelArb(lines), { maxLength: 8 }),
    // An element a deterministic stage already filled (the LLM must not override it).
    taken: fc.option(fc.constantFrom(...LLM_ELEMENTS), { nil: undefined }),
  }),
);

function existingFor(lines: readonly string[], taken: string | undefined): Candidate[] {
  if (taken === undefined) return [];
  const text = nfc(lines.join("\n"));
  const end = text.indexOf("\n") < 0 ? text.length : text.indexOf("\n");
  return end > 0
    ? [
        {
          element: taken as Candidate["element"],
          value: text.slice(0, end),
          provenance: { kind: "span", span: { start: 0, end } },
        },
      ]
    : [];
}

type Locate = typeof locateLabels;

function p1(locate: Locate) {
  return fc.property(SCENARIO, ({ lines, labels, taken }) => {
    const text = nfc(lines.join("\n"));
    const existing = existingFor(lines, taken);
    const out: Located = locate(lines, labels, existing);
    for (const c of out.candidates) {
      // Exactly one occurrence of the accepted substring in the NFC input.
      if (occurrences(text, c.value).count !== 1) return false;
      // It answers a label for an LLM element whose NFC substring is this value.
      const el = typeof c.element === "string" ? c.element : c.element.element;
      if (!isLlmElement(el)) return false;
      if (!labels.some((l) => l.element === el && nfc(l.substring) === c.value)) return false;
      // Never an element a deterministic stage already filled.
      if (existing.some((e) => e.element === el)) return false;
    }
    // Every label for a free LLM element is either located or reported: nothing is silent.
    const free = labels.filter(
      (l) => isLlmElement(l.element) && !existing.some((e) => e.element === l.element),
    );
    return out.candidates.length + out.findings.length === free.length;
  });
}

function p2(locate: Locate) {
  return fc.property(SCENARIO, ({ lines, labels, taken }) => {
    const text = nfc(lines.join("\n"));
    const existing = existingFor(lines, taken);
    const out = locate(lines, labels, existing);
    for (const c of out.candidates) {
      if (c.provenance.kind !== "span") return false;
      const { start, end } = c.provenance.span;
      if (text.slice(start, end) !== c.value) return false;
      if (c.origin !== "llm") return false;
    }
    // The constructor accepts each located value unchanged (or empties a field two labels contest).
    const proposal = buildProposal({ id: "r", originalLines: lines }, PACK, out.candidates);
    for (const f of proposal.fields) {
      const ok = out.candidates.some((x) => x.element === f.element && x.value === f.value);
      if (!ok || f.origin !== "llm") return false;
    }
    // Blank substrings are never candidates, so the only rejection left is two labels contesting
    // one element.
    return proposal.rejected.every((r) => r.reason === "field.conflict");
  });
}

/** Planted bug for P1: takes the first hit instead of requiring exactly one. */
const firstHit: Locate = (lines, labels, existing) => {
  const text = nfc(lines.join("\n"));
  const candidates: Candidate[] = [];
  const findings: Located["findings"][number][] = [];
  for (const l of labels) {
    if (!isLlmElement(l.element) || existing.some((e) => e.element === l.element)) continue;
    const n = nfc(l.substring);
    const at = n.length > 0 && !n.includes("\n") ? text.indexOf(n) : -1;
    if (at < 0) {
      findings.push({
        ruleId: LLM_SUBSTRING_NOT_UNIQUE,
        severity: "warn",
        target: null,
        message: "",
      });
      continue;
    }
    const span = { start: at, end: at + n.length };
    candidates.push({
      element: l.element,
      value: n,
      provenance: { kind: "span", span },
      origin: "llm",
    });
  }
  return { candidates, findings };
};

/** Planted bug for P2: returns the model's text (not NFC) as the value, with the located span. */
const modelText: Locate = (lines, labels, existing) => {
  const real = locateLabels(lines, labels, existing);
  return {
    findings: real.findings,
    candidates: real.candidates.map((c) => {
      const label = labels.find((l) => l.element === c.element && nfc(l.substring) === c.value);
      return { ...c, value: label?.substring ?? c.value };
    }),
  };
};

describe("locateLabels (M2-14)", () => {
  it("P1: every accepted label maps to a substring that occurs exactly once in the NFC input", () => {
    fc.assert(p1(locateLabels), { numRuns: NUM_RUNS });
  });

  it("P2: every accepted value is that substring, by span, and the constructor accepts it", () => {
    fc.assert(p2(locateLabels), { numRuns: NUM_RUNS });
  });

  it("P1 catches the planted bug: the first hit is taken when a substring repeats", () => {
    const r = fc.check(p1(firstHit), { numRuns: NUM_RUNS, seed: 1401 });
    expect(r.failed).toBe(true);
  });

  it("P2 catches the planted bug: the model's (non-NFC) text is returned as the value", () => {
    const r = fc.check(p2(modelText), { numRuns: NUM_RUNS, seed: 1402 });
    expect(r.failed).toBe(true);
  });

  it("examples: repeated, absent and paraphrased substrings leave the element empty with a finding", () => {
    const lines = ["12 Rue de Lyon", "69003 Lyon", "Musterstr. 4"];
    const out = locateLabels(
      lines,
      [
        { element: "TwnNm", substring: "Lyon" }, // twice
        { element: "PstCd", substring: "75001" }, // absent
        { element: "StrtNm", substring: "MUSTERSTRASSE" }, // paraphrase of "Musterstr."
        { element: "BldgNb", substring: "12" }, // once
      ],
      [],
    );
    expect(out.candidates).toEqual([
      {
        element: "BldgNb",
        value: "12",
        provenance: { kind: "span", span: { start: 0, end: 2 } },
        origin: "llm",
      },
    ]);
    expect(out.findings.map((f) => [f.ruleId, f.target?.element])).toEqual([
      [LLM_SUBSTRING_NOT_UNIQUE, "TwnNm"],
      [LLM_SUBSTRING_NOT_UNIQUE, "PstCd"],
      [LLM_SUBSTRING_NOT_UNIQUE, "StrtNm"],
    ]);
    // Messages carry the element and a count, never address content.
    for (const f of out.findings) for (const l of lines) expect(f.message).not.toContain(l);
    expect(out.findings[0]?.message).not.toContain("Lyon");
  });

  it("an NFD substring is located in NFC input and the value is the NFC slice", () => {
    const out = locateLabels(["Café Grün"], [{ element: "BldgNm", substring: "Café" }], []);
    expect(out.candidates[0]?.value).toBe("Café");
  });
});
