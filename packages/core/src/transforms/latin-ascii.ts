/**
 * ICU-style Latin-ASCII folding (transform `latin-ascii@1`, ADR 0018), used only where the pack
 * charset requires it.
 *
 * Like ICU's `Latin-ASCII` transliterator: a closed map for Latin letters and punctuation that have
 * no decomposition (ß -> ss, Æ -> AE, Ø -> O, Đ -> D, Ł -> L, Þ -> TH, typographic quotes and
 * dashes, ...), then canonical decomposition with the combining marks removed when they sit on an
 * ASCII letter (é -> e, Ž -> Z, Ŝ -> S). Every other character passes through unchanged: a kanji,
 * a Devanagari or an Arabic letter stays as it is, so it is still outside a Latin charset and the
 * field stays for review. ASCII text is returned unchanged (P-STR-6).
 */

function byCodePoint(pairs: readonly (readonly [number, string])[]): Record<string, string> {
  return Object.fromEntries(pairs.map(([cp, to]) => [String.fromCodePoint(cp), to]));
}

const MAP: Readonly<Record<string, string>> = Object.freeze({
  // Letters without a canonical decomposition.
  Æ: "AE",
  æ: "ae",
  Ǽ: "AE",
  ǽ: "ae",
  Œ: "OE",
  œ: "oe",
  ß: "ss",
  ẞ: "SS",
  Ø: "O",
  ø: "o",
  Ǿ: "O",
  ǿ: "o",
  Đ: "D",
  đ: "d",
  Ð: "D",
  ð: "d",
  Ħ: "H",
  ħ: "h",
  ı: "i",
  Ĳ: "IJ",
  ĳ: "ij",
  ĸ: "q",
  Ŀ: "L",
  ŀ: "l",
  Ł: "L",
  ł: "l",
  Ŋ: "N",
  ŋ: "n",
  Ŧ: "T",
  ŧ: "t",
  Þ: "TH",
  þ: "th",
  ſ: "s",
  ƒ: "f",
  // ISO 9 sign letters (modifier primes).
  ...byCodePoint([
    [0x02b9, "'"],
    [0x02ba, '"'],
  ]),
  // Spaces and punctuation, by code point (several are invisible in source).
  ...byCodePoint([
    [0x00a0, " "],
    [0x2002, " "],
    [0x2003, " "],
    [0x2009, " "],
    [0x202f, " "],
    [0x2018, "'"],
    [0x2019, "'"],
    [0x201a, ","],
    [0x201b, "'"],
    [0x201c, '"'],
    [0x201d, '"'],
    [0x201e, ",,"],
    [0x2032, "'"],
    [0x2033, '"'],
    [0x00ab, "<<"],
    [0x00bb, ">>"],
    [0x2039, "<"],
    [0x203a, ">"],
    [0x2010, "-"],
    [0x2011, "-"],
    [0x2012, "-"],
    [0x2013, "-"],
    [0x2014, "-"],
    [0x2015, "-"],
    [0x2212, "-"],
    [0x2026, "..."],
    [0x00b7, "."],
    [0x00d7, "x"],
  ]),
  º: "o",
  ª: "a",
});

const COMBINING = /^\p{M}$/u;
const ASCII_LETTER = /^[A-Za-z]$/;

/** Latin-ASCII folding; total and pure. */
export function latinAscii(text: string): string {
  let out = "";
  for (const ch of text) {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the ASCII range itself
    if (/^[\u0000-\u007F]$/.test(ch)) {
      out += ch;
      continue;
    }
    const mapped = MAP[ch];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    const parts = [...ch.normalize("NFD")];
    const base = parts[0] ?? ch;
    if (
      parts.length > 1 &&
      ASCII_LETTER.test(base) &&
      parts.slice(1).every((p) => COMBINING.test(p))
    ) {
      out += base;
      continue;
    }
    out += ch;
  }
  // A base letter followed by separate combining marks (G + U+0300 from ISO 9): drop the marks
  // that follow an ASCII letter.
  return out.replace(/([A-Za-z])\p{M}+/gu, "$1");
}
