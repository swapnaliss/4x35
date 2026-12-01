/**
 * P-GOLD-1 traceability: can a human read a gold value off the input lines?
 *
 * - `span`: after NFC and whitespace collapse, the value is a substring of an input line, or of the
 *   lines joined by one space.
 * - `transform`: some contiguous token run of one input line (edge punctuation trimmed) maps to the
 *   value through one entry of the core transform table (`transform-table@2`).
 * - `dataset`: the labeller listed the element as a dataset value. Accepted as labelled; never a span.
 * - otherwise `untraceable`.
 */
import { TRANSFORMS } from "../../../../packages/core/src/transforms/table.js";

export type Trace =
  | { readonly kind: "span" }
  | { readonly kind: "transform"; readonly id: string }
  | { readonly kind: "dataset" }
  | { readonly kind: "untraceable" };

export function normalise(text: string): string {
  return text.normalize("NFC").replace(/\s+/gu, " ").trim();
}

/** Longest token run tried for a transform (a country name such as "People's Rep. of China" is 4). */
const MAX_WINDOW = 6;
const EDGE_PUNCTUATION = /^[\s,;:.()[\]"'#/-]+|[\s,;:()[\]"'#/-]+$/gu;

/** Every contiguous token run of each line, raw and with edge punctuation trimmed. */
export function windows(lines: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const line of lines) {
    const tokens = normalise(line)
      .split(" ")
      .filter((t) => t.length > 0);
    for (let i = 0; i < tokens.length; i++) {
      for (let n = 1; n <= MAX_WINDOW && i + n <= tokens.length; n++) {
        const run = tokens.slice(i, i + n).join(" ");
        out.add(run);
        const trimmed = run.replace(EDGE_PUNCTUATION, "");
        if (trimmed.length > 0) out.add(trimmed);
      }
    }
  }
  return out;
}

export function isSpan(value: string, lines: readonly string[]): boolean {
  const v = normalise(value);
  if (v.length === 0) return false;
  const hay = lines.map(normalise);
  return hay.some((l) => l.includes(v)) || hay.join(" ").includes(v);
}

export function transformOf(value: string, lines: readonly string[]): string | undefined {
  const v = normalise(value);
  for (const w of windows(lines)) {
    for (const t of TRANSFORMS) {
      if (t.apply(w) === v) return `${t.id}@${t.version}`;
    }
  }
  return undefined;
}

export function traceValue(value: string, lines: readonly string[], dataset: boolean): Trace {
  if (isSpan(value, lines)) return { kind: "span" };
  const id = transformOf(value, lines);
  if (id !== undefined) return { kind: "transform", id };
  if (dataset) return { kind: "dataset" };
  return { kind: "untraceable" };
}
