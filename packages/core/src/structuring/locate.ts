/**
 * Locate the LLM's labels in the record (M2-14, ADR 0014, `.kiro/specs/llm-labeller/`). Pure.
 *
 * The optional LLM step returns labels and substrings only, never values. This module is the only
 * way a label becomes a candidate: the substring is NFC-normalised and searched in the record's NFC
 * input (the original lines joined with "\n", the text every provenance span indexes). Exactly one
 * occurrence gives a `span` candidate whose value is that slice of the input (P1, P2). Zero, several
 * (overlapping ones count) or an empty substring give no candidate and the finding
 * `llm.substring_not_unique`, so the element stays empty for review. The Proposal constructor then
 * checks every span as for any other field.
 *
 * Two more rules keep the LLM from changing what the deterministic stages decided: a label for an
 * element outside `LLM_ELEMENTS` (Ctry, AdrLine) is ignored, and so is a label for an element that
 * already has a candidate. Finding messages carry the element and a count, never address content.
 */
import type { Element } from "../elements.js";
import type { Candidate, Finding } from "../proposal.js";
import { nfc, type Span } from "../provenance.js";

/** The PostalAddress24 elements the LLM may label (closed). Ctry belongs to country detection. */
export const LLM_ELEMENTS = [
  "StrtNm",
  "BldgNb",
  "BldgNm",
  "Flr",
  "PstBx",
  "Room",
  "PstCd",
  "TwnNm",
  "TwnLctnNm",
  "DstrctNm",
  "CtrySubDvsn",
] as const satisfies readonly Element[];

export type LlmElement = (typeof LLM_ELEMENTS)[number];

export function isLlmElement(e: unknown): e is LlmElement {
  return typeof e === "string" && (LLM_ELEMENTS as readonly string[]).includes(e);
}

/** One label as the LLM returned it: an element name and a substring of the input. */
export interface LlmLabel {
  readonly element: string;
  readonly substring: string;
}

export const LLM_SUBSTRING_NOT_UNIQUE = "llm.substring_not_unique";
export const LLM_UNAVAILABLE = "llm.unavailable";

/** Why the LLM stage gave no labels for a record. Names only: no content, no provider message. */
export const LLM_UNAVAILABLE_REASONS = [
  "not_configured",
  "cap.batch_tokens",
  "cap.daily_spend",
  "timeout",
  "provider_error",
  "invalid_response",
  // The spend could not be checked (the usage store did not answer), so no call was made.
  "usage_unavailable",
] as const;
export type LlmUnavailableReason = (typeof LLM_UNAVAILABLE_REASONS)[number];

/** How often `needle` occurs in `text`, overlapping occurrences included; the first start too. */
export function occurrences(text: string, needle: string): { count: number; first: number } {
  if (needle.length === 0) return { count: 0, first: -1 };
  let count = 0;
  let first = -1;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
    if (first < 0) first = at;
    count += 1;
  }
  return { count, first };
}

export interface Located {
  readonly candidates: readonly Candidate[];
  readonly findings: readonly Finding[];
}

function elementOf(c: Candidate): Element {
  return typeof c.element === "string" ? c.element : c.element.element;
}

/** Occurrences of `needle` in `text` that overlap no masked range (overlapping ones count). */
export function unmaskedOccurrences(
  text: string,
  needle: string,
  masked: readonly Span[],
): { count: number; first: number } {
  if (needle.length === 0) return { count: 0, first: -1 };
  let count = 0;
  let first = -1;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
    const end = at + needle.length;
    if (masked.some((m) => at < m.end && m.start < end)) continue;
    if (first < 0) first = at;
    count += 1;
  }
  return { count, first };
}

/**
 * Turn LLM labels into span candidates (exactly one occurrence) or findings. `originalLines` are
 * the record's lines as stored; `existing` are the candidates the deterministic stages produced.
 * `masked` are ranges of the NFC input the model never saw as address text (lines not sent, MT101
 * option F codes such as `2/` and `3/DE/`): an occurrence touching one is not counted, so a label
 * can only bind to text that was sent as address data.
 */
export function locateLabels(
  originalLines: readonly string[],
  labels: readonly LlmLabel[],
  existing: readonly Candidate[],
  masked: readonly Span[] = [],
): Located {
  const text = nfc(originalLines.join("\n"));
  const taken = new Set<Element>(existing.map(elementOf));
  const candidates: Candidate[] = [];
  const findings: Finding[] = [];
  for (const label of labels) {
    if (!isLlmElement(label.element) || taken.has(label.element)) continue;
    if (typeof label.substring !== "string") continue;
    const needle = nfc(label.substring);
    // A value never spans two lines and is never blank: such a substring is not located.
    const { count, first } =
      /[\n\r]/.test(needle) || needle.trim() === ""
        ? { count: 0, first: -1 }
        : unmaskedOccurrences(text, needle, masked);
    if (count !== 1) {
      findings.push({
        ruleId: LLM_SUBSTRING_NOT_UNIQUE,
        severity: "warn",
        target: { element: label.element, index: 0 },
        message: `The LLM's text for ${label.element} occurs ${count} times within one line of the input (exactly 1 is needed); the field is left empty for review.`,
      });
      continue;
    }
    candidates.push({
      element: label.element,
      value: text.slice(first, first + needle.length),
      provenance: { kind: "span", span: { start: first, end: first + needle.length } },
      origin: "llm",
    });
  }
  return { candidates, findings };
}

/** The finding an `unavailable` LLM outcome adds: the reason only, never a provider message. */
export function llmUnavailableFinding(reason: LlmUnavailableReason): Finding {
  return {
    ruleId: LLM_UNAVAILABLE,
    severity: "warn",
    target: null,
    message: `The optional LLM step gave no labels (${reason}); the record keeps its deterministic fields and needs review.`,
  };
}
