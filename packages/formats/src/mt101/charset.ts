// The SWIFT X character set for MT101 line content (M2-04). The set is core's `swift-x` charset
// (`packages/core/src/rules/charsets.ts`) without CR and LF, which only separate lines. A character
// outside it is reported (`mt101.charset`), never replaced.
import { CHARSETS } from "@4x35/core";
import { MT101_FINDINGS, type Mt101Finding } from "./types.js";

/** Maximum characters per line of an MT field (`35x`). */
export const MT_LINE_MAX = 35;

const X_LINE = new Set(
  Array.from(CHARSETS["swift-x"].characters).filter((c) => c !== "\r" && c !== "\n"),
);

/** The distinct characters of `value` outside the X set (line content), in order of appearance. */
export function nonXCharacters(value: string): string[] {
  const out: string[] = [];
  for (const c of value) if (!X_LINE.has(c) && !out.includes(c)) out.push(c);
  return out;
}

/** True when every character of `value` is in the X set for line content. */
export function isXLine(value: string): boolean {
  for (const c of value) if (!X_LINE.has(c)) return false;
  return true;
}

/** A `mt101.charset` finding for `value`, or undefined when it is all X characters. */
export function charsetFinding(target: string, value: string): Mt101Finding | undefined {
  const characters = nonXCharacters(value);
  return characters.length === 0 ? undefined : { code: MT101_FINDINGS.charset, target, characters };
}
