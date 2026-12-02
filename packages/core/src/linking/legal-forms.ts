// Legal-form tokens removed from a party name for matching only (M2-20, ADR 0022,
// `.kiro/specs/payment-file-link/`). The list is closed and versioned: a change bumps
// `LEGAL_FORMS_VERSION`. Each token is in normalised form (case-folded, no punctuation), so "GmbH",
// "Ltd." and "K.K." match "gmbh", "ltd" and "kk". The name shown and stored is never changed.

export const LEGAL_FORMS_VERSION = "1";

export const LEGAL_FORMS: readonly string[] = Object.freeze([
  // German-speaking countries
  "gmbh",
  "ag",
  "kg",
  "ohg",
  "ug",
  "ev",
  // UK, Ireland, Commonwealth
  "ltd",
  "limited",
  "plc",
  "llp",
  // United States
  "llc",
  "inc",
  "corp",
  "incorporated",
  // India, Singapore, Australia, Malaysia
  "pvt",
  "private",
  "pte",
  "pty",
  "bhd",
  "sdn",
  // Japan (kabushiki kaisha, godo kaisha)
  "kk",
  "gk",
  // France, Spain, Portugal, Latin America
  "sa",
  "sas",
  "sarl",
  "sl",
  "lda",
  "ltda",
  // Benelux
  "bv",
  "nv",
  // Nordics
  "ab",
  "oy",
  "oyj",
  "asa",
  "aps",
  // Italy
  "spa",
  "srl",
  // Russia
  "ooo",
]);

const SET = new Set(LEGAL_FORMS);

/** Whether `token` (already normalised) is a legal-form token of the current list. */
export function isLegalForm(token: string): boolean {
  return SET.has(token);
}
