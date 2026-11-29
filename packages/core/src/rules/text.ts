/**
 * Text comparison shared by the vocabulary and the element map, so "duplicated" and "contains"
 * mean the same thing everywhere (DRY). Pure.
 */
import { valueLength } from "../elements.js";

/** Tokens of a value: NFC, split on whitespace (any `\s`, incl. NBSP and U+3000), commas and semicolons. */
export function tokens(value: string): string[] {
  return value
    .normalize("NFC")
    .split(/[\s,;]+/u)
    .filter((t) => t.length > 0);
}

/** A value is blank when it is empty or whitespace only. */
export function isBlank(value: string | undefined): boolean {
  return value === undefined || value.trim().length === 0;
}

/**
 * Whether `text` contains `value` as a contiguous run of whole tokens. Tokens compare without case,
 * except a value that is one token of at most 2 code points (a country code such as `DE`), which
 * must match exactly, so "Rue de la Paix" does not contain `DE`.
 */
export function containsValue(text: string, value: string): boolean {
  const needle = tokens(value);
  if (needle.length === 0) return false;
  const exact = needle.length === 1 && valueLength(needle[0] ?? "") <= 2;
  const fold = (t: string) => (exact ? t : t.toLowerCase());
  const hay = tokens(text).map(fold);
  const n = needle.map(fold);
  for (let i = 0; i + n.length <= hay.length; i++) {
    if (n.every((t, j) => hay[i + j] === t)) return true;
  }
  return false;
}
