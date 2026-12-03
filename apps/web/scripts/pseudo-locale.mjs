// The en-XA pseudo-locale (M3-10, `.kiro/specs/accessibility-i18n/` R2): every en.json string with
// each ASCII letter accented, `{{placeholders}}` and `<tags>` kept, wrapped in brackets and padded
// to at least 135 % of its length, so a layout that cuts or overflows longer copy shows it.
// Usage (from apps/web): node scripts/pseudo-locale.mjs   writes src/i18n/en-XA.json
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** One accented form per ASCII letter (all in Latin-1 Supplement / Latin Extended-A). */
export const ACCENTS = {
  a: "à",
  b: "ƀ",
  c: "ç",
  d: "ð",
  e: "é",
  f: "ƒ",
  g: "ĝ",
  h: "ĥ",
  i: "î",
  j: "ĵ",
  k: "ķ",
  l: "ļ",
  m: "ɱ",
  n: "ñ",
  o: "ö",
  p: "þ",
  q: "ǫ",
  r: "ŕ",
  s: "š",
  t: "ţ",
  u: "û",
  v: "ṽ",
  w: "ŵ",
  x: "ẋ",
  y: "ý",
  z: "ž",
  A: "Å",
  B: "Ɓ",
  C: "Ç",
  D: "Ð",
  E: "É",
  F: "Ƒ",
  G: "Ĝ",
  H: "Ĥ",
  I: "Î",
  J: "Ĵ",
  K: "Ķ",
  L: "Ļ",
  M: "Ṁ",
  N: "Ñ",
  O: "Ö",
  P: "Þ",
  Q: "Ǫ",
  R: "Ŕ",
  S: "Š",
  T: "Ţ",
  U: "Û",
  V: "Ṽ",
  W: "Ŵ",
  X: "Ẋ",
  Y: "Ý",
  Z: "Ž",
};
/** The padding character (not a letter, so the i18n check and readers treat it as filler). */
export const FILLER = "·";
export const GROWTH = 1.35;

// Interpolations, nestings and tags pass through unchanged.
const PROTECTED = /(\{\{[^}]*\}\}|\$t\([^)]*\)|<\/?[a-zA-Z][^>]*>)/;

/** The pseudo form of one message. */
export function pseudo(text) {
  if (text === "") return text;
  const body = text
    .split(PROTECTED)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/[A-Za-z]/g, (c) => ACCENTS[c])))
    .join("");
  const target = Math.ceil(text.length * GROWTH);
  const pad = Math.max(1, target - text.length - 3);
  return `[${body} ${FILLER.repeat(pad)}]`;
}

/** The whole catalogue, same keys and nesting. */
export function pseudoCatalogue(node) {
  if (typeof node === "string") return pseudo(node);
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, pseudoCatalogue(v)]));
}

export const CATALOGUE = join(import.meta.dirname, "..", "src", "i18n", "en.json");
export const PSEUDO_CATALOGUE = join(import.meta.dirname, "..", "src", "i18n", "en-XA.json");

/** The generated file's exact text, for the up-to-date test. */
export function generate() {
  const en = JSON.parse(readFileSync(CATALOGUE, "utf8"));
  return `${JSON.stringify(pseudoCatalogue(en), null, 2)}\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  writeFileSync(PSEUDO_CATALOGUE, generate());
  console.log(`en-XA.json written from ${CATALOGUE}`);
}
