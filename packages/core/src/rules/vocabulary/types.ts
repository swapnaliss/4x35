/**
 * The rule vocabulary's shared types. A check is pure: it reads an address and its params and
 * returns violations; `evaluate` turns them into findings with the rule's id and severity.
 */
import type { z } from "zod";
import type { CharsetId } from "../charsets.js";
import type { MapElement, MessageVersion, RuleAddress } from "../element-map.js";

export interface CheckInput {
  readonly address: RuleAddress;
  readonly version: MessageVersion;
  /** The pack's charset, the default for the `charset` check. */
  readonly packCharset: CharsetId;
}

export interface Violation {
  readonly element?: MapElement;
  readonly params: Readonly<Record<string, string | number>>;
}

export interface VocabularyCheck<P = unknown> {
  readonly id: string;
  /** i18n key in `apps/web/src/i18n/en.json` (under `rules.*`). */
  readonly messageKey: string;
  /** Validates a rule's `params` (the loader rejects a pack whose params fail it). */
  readonly params: z.ZodType<P>;
  run(input: CheckInput, params: P): Violation[];
}

export function defineCheck<P>(check: VocabularyCheck<P>): VocabularyCheck<P> {
  return Object.freeze(check);
}
