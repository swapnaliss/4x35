// Party-name normalisation for linking (M2-20, ADR 0022, property L3). Pure.
//   NFC → full case fold (upper then lower, final sigma folded) → NFC → punctuation removed →
//   whitespace collapsed and trimmed → whole-token legal forms removed (unless that removes every
//   token). The result is compared, never shown or stored as a value.
import { isLegalForm } from "./legal-forms.js";

const PUNCTUATION = /\p{P}/gu;
const WHITESPACE = /[\s​⁠﻿]+/gu;

function foldOnce(s: string): string {
  const folded = s
    .normalize("NFC")
    .toUpperCase()
    .toLowerCase()
    .replace(/ς/g, "σ")
    .normalize("NFC")
    .replace(PUNCTUATION, "")
    .replace(WHITESPACE, " ")
    .trim();
  return folded;
}

/** Case fold, NFC, punctuation and whitespace, repeated until stable (at most a few passes). */
function fold(s: string): string {
  let cur = foldOnce(s);
  for (let i = 0; i < 4; i++) {
    const next = foldOnce(cur);
    if (next === cur) return cur;
    cur = next;
  }
  return cur;
}

/**
 * The matching form of a party name, or null when the name is null or has nothing left after
 * folding. Idempotent: `normaliseName(normaliseName(x)) === normaliseName(x)` (L3).
 */
export function normaliseName(name: string | null | undefined): string | null {
  if (name === null || name === undefined) return null;
  const folded = fold(name);
  if (folded === "") return null;
  const tokens = folded.split(" ");
  const kept = tokens.filter((t) => !isLegalForm(t));
  return kept.length === 0 ? folded : kept.join(" ");
}
