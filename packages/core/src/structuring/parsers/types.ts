/**
 * The parser interface (ADR 0007 step 3). A parser is pure: given a record's NFC lines, its country
 * and the country's chromium-i18n format, it returns candidates whose provenance cites the input
 * (`span`, or `transform` from the closed table). It never returns a value without provenance; the
 * Proposal constructor rejects one anyway. Parsers are added only under `parsers/asia-mideast-brazil/`
 * (M2-12) and `parsers/europe-us/` (M2-13); the registry and the pipeline are not edited.
 */
import type { Candidate, Finding } from "../../proposal.js";
import type { CountryFormat } from "../chromium.js";

export interface ParserLine {
  /** Index into the record's `originalLines`. */
  readonly index: number;
  /** The NFC line, untrimmed. */
  readonly text: string;
  /** Offset of the line's first character in the NFC record input. */
  readonly start: number;
}

export interface ParserInput {
  /** `nfc(recordInput(originalLines))`: the text every span indexes. */
  readonly text: string;
  readonly lines: readonly ParserLine[];
  /** ISO alpha-2 the country stage settled on. */
  readonly country: string;
  readonly format: CountryFormat;
  /** Index of the line the file labels as the country, or null. */
  readonly countryLine: number | null;
  /** MT101 option F: lines carry `1/`, `2/`, `3/` codes. */
  readonly mtOptionF: boolean;
}

export interface Parser {
  /** Stable id, e.g. `parser.jp`; recorded in docs and evals. */
  readonly id: string;
  readonly version: number;
  /** ISO alpha-2 codes the parser handles. */
  readonly countries: readonly string[];
  readonly parse: (input: ParserInput) => readonly Candidate[];
  /**
   * Optional: the same candidates as `parse`, plus the parser's findings (e.g.
   * `parser.hk.placeholder_postcode`). When present, the pipeline reads this instead of `parse`
   * and stores the findings on the Proposal (BL-01 7301365866).
   */
  readonly analyse?: (input: ParserInput) => {
    readonly candidates: readonly Candidate[];
    readonly findings: readonly Finding[];
  };
}
