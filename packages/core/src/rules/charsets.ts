/**
 * Character sets as data with their source. A pack names one by id (`charset`); the `charset`
 * check reports characters outside it. Each set lists characters only (no guide text).
 *
 * `verified` is true only when the list was checked against a captured copy of its source in
 * `docs/evidence/sources.json`. swift.com refuses automated fetches, so `swift-x` and `cbpr-plus`
 * were checked (M2-07) against two public captures that state the lists: Bank of America's camt.052
 * reference guide (FIN X, and the extra characters for names, addresses and remittance) and the
 * Clearstream-hosted CBPR+ camt.052 usage guideline (the same 22 extra characters; its PDF renders
 * the backtick as a typographic apostrophe). `nordea-latin` was checked (BL-01 7312310331) against
 * Nordea's captured MIG pain.001.001.09 v1.4, section 5: Latin letters plus å ä ö æ ø (both cases),
 * digits, the FIN X punctuation, `@` and space. Of the CBPR+ extra characters it has only `@`.
 */

export const CHARSET_IDS = ["cbpr-plus", "sepa-latin", "swift-x", "nordea-latin"] as const;
export type CharsetId = (typeof CHARSET_IDS)[number];

export interface Charset {
  readonly id: CharsetId;
  readonly title: string;
  /** Every permitted character (code points). Space is included where the set has it. */
  readonly characters: string;
  readonly source: {
    /** An id in `docs/evidence/sources.json`, or null when no copy is captured yet. */
    readonly evidenceId: string | null;
    readonly reference: string;
  };
  readonly verified: boolean;
}

const LATIN = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export const CHARSETS: Readonly<Record<CharsetId, Charset>> = Object.freeze({
  "sepa-latin": Object.freeze({
    id: "sepa-latin",
    title: "SEPA basic Latin character set",
    characters: `${LATIN}/-?:().,'+ `,
    source: Object.freeze({
      evidenceId: "boi-pain001-09-structure",
      reference:
        "Bank of Ireland PAIN.001.001.09 XML File Structure V3.0, section 2 (character list)",
    }),
    verified: true,
  }),
  "swift-x": Object.freeze({
    id: "swift-x",
    title: "Swift FIN X character set",
    characters: `${LATIN}/-?:().,'+ \r\n`,
    source: Object.freeze({
      evidenceId: "bofa-camt052-reference-guide",
      reference: "Bank of America camt.052 reference guide, MT character set panel (FIN X)",
    }),
    verified: true,
  }),
  "cbpr-plus": Object.freeze({
    id: "cbpr-plus",
    title: "CBPR+ extended character set",
    characters: `${LATIN}/-?:().,'+ !#$%&*=^_\`{|}~";<>@[\\]`,
    source: Object.freeze({
      evidenceId: "bofa-camt052-reference-guide",
      reference:
        "Bank of America camt.052 reference guide, FIN X for ISO plus the extra characters; " +
        "same extra list in clearstream-cbpr-camt052-usage-guideline (usage rule 5)",
    }),
    verified: true,
  }),
  "nordea-latin": Object.freeze({
    id: "nordea-latin",
    title: "Nordea Latin character set with Scandinavian letters",
    characters: `${LATIN}åäöæøÅÄÖÆØ/-?:().,'+@ `,
    source: Object.freeze({
      evidenceId: "nordea-mig-pain001-09",
      reference:
        "Nordea Corporate Access Payables MIG pain.001.001.09 v1.4, section 5 (character set)",
    }),
    verified: true,
  }),
});

export function isCharsetId(value: unknown): value is CharsetId {
  return typeof value === "string" && (CHARSET_IDS as readonly string[]).includes(value);
}

/** The distinct characters of `value` outside the set, in first-seen order. */
export function charactersOutside(value: string, charset: CharsetId): string[] {
  const allowed = new Set(CHARSETS[charset].characters);
  const out: string[] = [];
  for (const c of value.normalize("NFC")) if (!allowed.has(c) && !out.includes(c)) out.push(c);
  return out;
}
