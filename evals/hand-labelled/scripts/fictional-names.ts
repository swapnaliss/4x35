/**
 * Fictional words for party names and street names of the hand-labelled candidates (M3-06).
 *
 * Every word is coined for this set; none is taken from a real person or company. A party name is
 * one or two coined words plus a legal-form suffix, so the synthetic-data check (AC 5) can assert
 * that every name token comes from this file. Written by the M3-06 worker, separately from the
 * M2-24 synthetic generator.
 */

/** Coined words, capitalised. Used for party names and as street-name roots. */
export const FICTIONAL_WORDS: readonly string[] = Object.freeze([
  "Quorvane",
  "Telvix",
  "Brandomir",
  "Ostravel",
  "Kelmora",
  "Vintrasse",
  "Pellucor",
  "Zandrith",
  "Morvelle",
  "Strathquin",
  "Halvorine",
  "Druvesta",
  "Ellistrom",
  "Corvantis",
  "Feldmoor",
  "Gantrella",
  "Islavern",
  "Jorvette",
  "Lumbrisk",
  "Nashquell",
  "Orrindale",
  "Plentavo",
  "Quillbrent",
  "Rosmerin",
  "Savelline",
  "Tirravon",
  "Ulmstead",
  "Varkoshi",
  "Wendralo",
  "Yarrowick",
  "Zephrona",
  "Aldervex",
  "Bexmoor",
  "Calvenna",
  "Dorrimac",
  "Estravin",
  "Fennoquay",
  "Glimmerot",
  "Hessaline",
  "Ivandrel",
  "Kastovar",
  "Lindqvane",
  "Merrowind",
  "Norvassa",
  "Ottergrim",
  "Pavrelli",
  "Rudmerax",
  "Sollentar",
  "Tavishmoor",
  "Vellastro",
]);

/** Legal-form suffixes (generic terms, not names). Multi-word forms are listed as one entry. */
export const LEGAL_SUFFIXES: readonly string[] = Object.freeze([
  "GmbH",
  "AG",
  "Ltd",
  "Limited",
  "Inc",
  "LLC",
  "SARL",
  "SAS",
  "BV",
  "SL",
  "SA",
  "Srl",
  "SpA",
  "Ltda",
  "KK",
  "Pvt Ltd",
  "Pte Ltd",
  "FZ-LLC",
  "Co",
  "Pty Ltd",
  "AB",
  "Sp. z o.o.",
]);

/** Legal-form suffix customary in each candidate country. */
export const SUFFIX_BY_COUNTRY: Readonly<Record<string, readonly string[]>> = Object.freeze({
  DE: ["GmbH", "AG"],
  AT: ["GmbH"],
  CH: ["AG", "SA"],
  GB: ["Ltd", "Limited"],
  US: ["Inc", "LLC"],
  CA: ["Inc", "Ltd"],
  AU: ["Pty Ltd"],
  FR: ["SARL", "SAS"],
  BE: ["BV", "SA"],
  NL: ["BV"],
  ES: ["SL", "SA"],
  IT: ["Srl", "SpA"],
  BR: ["Ltda"],
  JP: ["KK", "Co"],
  CN: ["Co", "Ltd"],
  IN: ["Pvt Ltd"],
  SG: ["Pte Ltd"],
  HK: ["Limited", "Co"],
  AE: ["FZ-LLC", "LLC"],
  SE: ["AB"],
  PL: ["Sp. z o.o."],
});

/** Split a party name into the tokens AC 5 checks: suffixes first (they may contain spaces). */
export function nameTokens(name: string): string[] {
  let rest = name.trim();
  const out: string[] = [];
  const bySuffixLength = [...LEGAL_SUFFIXES].sort((a, b) => b.length - a.length);
  for (const suffix of bySuffixLength) {
    if (rest.endsWith(` ${suffix}`)) {
      out.push(suffix);
      rest = rest.slice(0, -suffix.length - 1);
      break;
    }
  }
  return [...rest.split(/\s+/u).filter((t) => t.length > 0), ...out.reverse()];
}

/** Whether every token of a party name is a fictional word or a legal-form suffix (AC 5). */
export function isFictionalName(name: string): boolean {
  const words = new Set(FICTIONAL_WORDS);
  const suffixes = new Set(LEGAL_SUFFIXES);
  const tokens = nameTokens(name);
  return tokens.length > 0 && tokens.every((t) => words.has(t) || suffixes.has(t));
}
