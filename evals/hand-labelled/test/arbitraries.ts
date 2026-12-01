/**
 * Domain arbitraries for the hand-labelled set's property tests (`.kiro/steering/specs.md`): address
 * words from the scripts in scope (CJK, Devanagari, Arabic, Cyrillic, Latin with diacritics) in NFC
 * and NFD, separators with whitespace runs, tabs, NBSP and U+3000, and lengths around field limits.
 */
import fc from "fast-check";
import {
  codePoints,
  type GoldRecord,
  LABEL_ELEMENTS,
  type LabelElement,
  MAX_LINE_LENGTH,
} from "../schema.js";
import { FICTIONAL_WORDS } from "../scripts/fictional-names.js";
import { ERROR_TYPES } from "../scripts/templates.js";

const range = (from: number, to: number) =>
  fc.integer({ min: from, max: to }).map((c) => String.fromCodePoint(c));

const letter = fc.oneof(
  fc.constantFrom(
    ..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZéèêëñüöäçøåßÉÖ".split(""),
  ),
  range(0x4e00, 0x4fff), // CJK
  range(0x0905, 0x0939), // Devanagari letters
  range(0x0627, 0x064a), // Arabic letters
  range(0x0410, 0x044f), // Cyrillic
);

/** A word of 1–8 letters, in NFC or NFD form. */
export const scriptWord = fc
  .array(letter, { minLength: 1, maxLength: 8 })
  .map((ls) => ls.join(""))
  .chain((w) => fc.constantFrom(w.normalize("NFC"), w.normalize("NFD")));

/** A separator: one space, a run of 3+ spaces, a tab, an NBSP or an ideographic space. */
export const gap = fc.constantFrom(" ", "   ", "     ", "\t", " ", "　");

/** An input line: words joined by gaps, 1–35 code points, not whitespace-only. */
export const addressLine = fc
  .tuple(fc.array(fc.tuple(scriptWord, gap), { minLength: 0, maxLength: 4 }), scriptWord)
  .map(([pairs, last]) => pairs.map(([w, g]) => w + g).join("") + last)
  .filter((l) => codePoints(l) <= MAX_LINE_LENGTH && l.trim().length > 0);

/** 1–4 input lines. */
export const inputLines = fc.array(addressLine, { minLength: 1, maxLength: 4 });

/** Lengths around a limit: limit-1, limit, limit+1 (16 -> 15/16/17, 35 -> 34/35/36, 70 -> 69/70/71). */
export const lengthAround = (limit: number) => fc.constantFrom(limit - 1, limit, limit + 1);

/**
 * A value of exactly `n` code points made of Latin words separated by single spaces, plus the input
 * lines (each ≤ 35) that carry it, so the value is a span of the lines joined by one space.
 */
export const spanOfLength = (n: number) =>
  fc.array(fc.integer({ min: 3, max: 12 }), { minLength: 1, maxLength: 20 }).map((sizes) => {
    let value = "";
    let i = 0;
    while (codePoints(value) < n) {
      const size = sizes[i++ % sizes.length] ?? 5;
      const word = "k".repeat(size);
      value = value.length === 0 ? word : `${value} ${word}`;
    }
    value = [...value].slice(0, n).join("").trimEnd();
    while (codePoints(value) < n) value += "k";
    const lines: string[] = [];
    let current = "";
    for (const word of value.split(" ")) {
      const next = current.length === 0 ? word : `${current} ${word}`;
      if (codePoints(next) <= MAX_LINE_LENGTH) current = next;
      else {
        lines.push(current);
        current = word;
      }
    }
    if (current.length > 0) lines.push(current);
    return { value, lines };
  });

/** A label value: no leading/trailing whitespace, may contain whitespace runs, tabs and NBSP inside. */
export const labelValue = fc
  .tuple(scriptWord, fc.array(fc.tuple(gap, scriptWord), { maxLength: 3 }))
  .map(([first, rest]) => first + rest.map(([g, w]) => g + w).join(""));

const elementSubset = fc
  .subarray([...LABEL_ELEMENTS])
  .map((els) => LABEL_ELEMENTS.filter((el) => els.includes(el)) as LabelElement[]);

const fields = fc
  .array(fc.tuple(fc.constantFrom(...LABEL_ELEMENTS), labelValue), { maxLength: 6 })
  .map((pairs) => {
    const out: Partial<Record<LabelElement, string>> = {};
    for (const [el, v] of pairs) out[el] = v;
    return out;
  });

/** Schema-valid gold records with distinct ids (for the P3 round trip). */
export const goldRecords = fc
  .array(
    fc.record({
      lines: fc.array(addressLine, { minLength: 1, maxLength: 4 }),
      name: fc
        .tuple(fc.constantFrom(...FICTIONAL_WORDS), fc.constantFrom("GmbH", "Ltd", "KK"))
        .map(([w, s]) => `${w} ${s}`),
      errorTypes: fc.subarray([...ERROR_TYPES], { minLength: 1 }),
      structured: fields,
      hybrid: fc.record({ fields, adrLine: fc.array(labelValue, { maxLength: 2 }) }),
      mustStayEmpty: elementSubset,
      datasetElements: elementSubset,
      note: fc.option(labelValue, { nil: undefined }),
    }),
    { minLength: 1, maxLength: 6 },
  )
  // A row with no label at all is "not labelled yet" and skipped by the importer, so every
  // generated record carries at least one value.
  .filter((rs) =>
    rs.every(
      (r) =>
        Object.keys(r.structured).length +
          Object.keys(r.hybrid.fields).length +
          r.hybrid.adrLine.length >
        0,
    ),
  )
  .map((rs) =>
    rs.map((r, i): GoldRecord => {
      const { note, ...rest } = r;
      return {
        id: `c-${String(i + 1).padStart(4, "0")}`,
        version: "v1",
        country: "DE",
        templateId: "t-de-01",
        ...rest,
        labelledBy: "test",
        labelledAt: "2026-12-01",
        ...(note === undefined ? {} : { note }),
      };
    }),
  );
