/**
 * Character sets as data with their source. A pack names one by id (`charset`); the `charset`
 * check reports characters outside it. Each set lists characters only (no guide text).
 *
 * `verified` is true only when the list was checked against a captured copy of its source in
 * `docs/evidence/sources.json`. `swift-x` and `cbpr-plus` are not yet (swift.com refuses automated
 * fetches; BL-01): a pack must not rely on them as evidence until they are.
 */

export const CHARSET_IDS = ["cbpr-plus", "sepa-latin", "swift-x"] as const;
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
      evidenceId: null,
      reference: "Swift Standards MT General Information, X character set (copy not captured)",
    }),
    verified: false,
  }),
  "cbpr-plus": Object.freeze({
    id: "cbpr-plus",
    title: "CBPR+ extended character set",
    characters: `${LATIN}/-?:().,'+ !#$%&*=^_\`{|}~";<>@[\\]`,
    source: Object.freeze({
      evidenceId: null,
      reference: "Swift CBPR+ usage guidelines, extended character set (copy not captured)",
    }),
    verified: false,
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
