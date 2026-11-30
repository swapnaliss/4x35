/**
 * ISO 9:1995 transliteration of Cyrillic to Latin (transform `iso9-cyrillic@1`, ADR 0018).
 *
 * The table covers the Slavic Cyrillic alphabets (Russian, Ukrainian, Belarusian, Bulgarian,
 * Serbian, Macedonian) and the historic letters ѣ ѫ ѳ ѵ: one Latin letter, with diacritics, per
 * Cyrillic letter. Targets are written in NFC; five of them have no precomposed form and stay a
 * base letter plus one combining mark (G̀ L̂ N̂ D̂ F̀, and J̌). Every other character, including
 * Cyrillic letters of non-Slavic alphabets, passes through unchanged, so a value that still holds
 * Cyrillic after this step is outside a Latin charset and stays for review.
 *
 * ISO 9 maps upper- and lower-case hard and soft signs (Ъ ъ, Ь ь) to the same characters ʺ and ʹ,
 * so `decodeIso9` restores their case from the neighbouring letters: upper case when the letter
 * before is upper case and the next letter is too, or, at the end of a word, when the two letters
 * before are upper case. P-STR-4 states the inputs this round-trips: words in lower, Title or UPPER
 * case whose signs are not first, not doubled, and not the end of a two-letter word.
 */

/** Cyrillic letter -> ISO 9:1995 Latin (NFC). Upper case first, then lower case. */
const PAIRS: readonly (readonly [string, string])[] = [
  ["А", "A"],
  ["Б", "B"],
  ["В", "V"],
  ["Г", "G"],
  ["Ґ", "G̀"],
  ["Д", "D"],
  ["Ѓ", "Ǵ"], // Ǵ
  ["Ђ", "Đ"], // Đ
  ["Е", "E"],
  ["Ё", "Ë"], // Ë
  ["Є", "Ê"], // Ê
  ["Ж", "Ž"], // Ž
  ["З", "Z"],
  ["Ѕ", "Ẑ"], // Ẑ
  ["И", "I"],
  ["І", "Ì"], // Ì
  ["Ї", "Ï"], // Ï
  ["Й", "J"],
  ["Ј", "J̌"], // J̌
  ["К", "K"],
  ["Ќ", "Ḱ"], // Ḱ
  ["Л", "L"],
  ["Љ", "L̂"], // L̂
  ["М", "M"],
  ["Н", "N"],
  ["Њ", "N̂"], // N̂
  ["О", "O"],
  ["П", "P"],
  ["Р", "R"],
  ["С", "S"],
  ["Т", "T"],
  ["Ћ", "Ć"], // Ć
  ["У", "U"],
  ["Ў", "Ǔ"], // Ǔ
  ["Ф", "F"],
  ["Х", "H"],
  ["Ц", "C"],
  ["Ч", "Č"], // Č
  ["Џ", "D̂"], // D̂
  ["Ш", "Š"], // Š
  ["Щ", "Ŝ"], // Ŝ
  ["Ъ", "ʺ"], // ʺ (same as ъ)
  ["Ы", "Y"],
  ["Ь", "ʹ"], // ʹ (same as ь)
  ["Ѣ", "Ě"], // Ě
  ["Э", "È"], // È
  ["Ю", "Û"], // Û
  ["Я", "Â"], // Â
  ["Ѫ", "Ǎ"], // Ǎ
  ["Ѳ", "F̀"], // F̀
  ["Ѵ", "Ỳ"], // Ỳ
  ["а", "a"],
  ["б", "b"],
  ["в", "v"],
  ["г", "g"],
  ["ґ", "g̀"],
  ["д", "d"],
  ["ѓ", "ǵ"], // ǵ
  ["ђ", "đ"], // đ
  ["е", "e"],
  ["ё", "ë"], // ë
  ["є", "ê"], // ê
  ["ж", "ž"], // ž
  ["з", "z"],
  ["ѕ", "ẑ"], // ẑ
  ["и", "i"],
  ["і", "ì"], // ì
  ["ї", "ï"], // ï
  ["й", "j"],
  ["ј", "ǰ"], // ǰ
  ["к", "k"],
  ["ќ", "ḱ"], // ḱ
  ["л", "l"],
  ["љ", "l̂"], // l̂
  ["м", "m"],
  ["н", "n"],
  ["њ", "n̂"], // n̂
  ["о", "o"],
  ["п", "p"],
  ["р", "r"],
  ["с", "s"],
  ["т", "t"],
  ["ћ", "ć"], // ć
  ["у", "u"],
  ["ў", "ǔ"], // ǔ
  ["ф", "f"],
  ["х", "h"],
  ["ц", "c"],
  ["ч", "č"], // č
  ["џ", "d̂"], // d̂
  ["ш", "š"], // š
  ["щ", "ŝ"], // ŝ
  ["ъ", "ʺ"], // ʺ
  ["ы", "y"],
  ["ь", "ʹ"], // ʹ
  ["ѣ", "ě"], // ě
  ["э", "è"], // è
  ["ю", "û"], // û
  ["я", "â"], // â
  ["ѫ", "ǎ"], // ǎ
  ["ѳ", "f̀"], // f̀
  ["ѵ", "ỳ"], // ỳ
];

const ENCODE: ReadonlyMap<string, string> = new Map(PAIRS);

/** Latin -> Cyrillic. The case-less signs ʺ ʹ decode to lower case here; see `decodeIso9`. */
const DECODE: ReadonlyMap<string, string> = new Map(
  PAIRS.filter(([cyr]) => cyr !== "Ъ" && cyr !== "Ь").map(([cyr, lat]) => [lat, cyr]),
);

const SIGNS = new Set(["ʺ", "ʹ"]);

/** The Cyrillic letters the table covers (upper and lower case). */
export const ISO9_LETTERS: readonly string[] = Object.freeze(PAIRS.map(([c]) => c));

/** The Cyrillic block (U+0400..U+04FF) and its supplement (U+0500..U+052F). */
export const CYRILLIC = /[Ѐ-ԯ]/u;

/** ISO 9:1995 Cyrillic -> Latin; characters outside the table pass through. Output is NFC. */
export function encodeIso9(text: string): string {
  let out = "";
  for (const ch of text.normalize("NFC")) out += ENCODE.get(ch) ?? ch;
  return out.normalize("NFC");
}

const isLetter = (c: string | undefined): c is string => c !== undefined && /\p{L}/u.test(c);
const isUpper = (c: string): boolean => c !== c.toLowerCase() && c === c.toUpperCase();

/**
 * ISO 9 Latin -> Cyrillic (longest match; two-code-point targets first). Used to check
 * reversibility (P-STR-4) and to show reviewers the source letters; never to make a value.
 */
export function decodeIso9(text: string): string {
  const out: string[] = [];
  const cps = [...text.normalize("NFC")];
  for (let i = 0; i < cps.length; i++) {
    const two = (cps[i] ?? "") + (cps[i + 1] ?? "");
    const hit2 = cps[i + 1] !== undefined ? DECODE.get(two) : undefined;
    if (hit2 !== undefined) {
      out.push(hit2);
      i++;
      continue;
    }
    const c = cps[i] ?? "";
    out.push(DECODE.get(c) ?? c);
  }
  // Restore the case of the signs from the letters around them.
  for (let i = 0; i < out.length; i++) {
    const c = out[i];
    if (c !== "ъ" && c !== "ь") continue;
    if (!SIGNS.has(ENCODE.get(c) ?? "")) continue;
    const prev = out[i - 1];
    const next = out[i + 1];
    let upper: boolean;
    if (isLetter(next)) upper = isLetter(prev) && isUpper(prev) && isUpper(next);
    else {
      const prev2 = out[i - 2];
      upper = isLetter(prev) && isUpper(prev) && isLetter(prev2) && isUpper(prev2);
    }
    if (upper) out[i] = c === "ъ" ? "Ъ" : "Ь";
  }
  return out.join("");
}
