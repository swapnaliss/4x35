/**
 * The span labeller contract (M2-14, ADR 0014, `.kiro/specs/llm-labeller/`).
 *
 * A `SpanLabeller` sends a record's address lines to a model and returns labels and substrings
 * only, never values: `{element, substring}`, where `element` is a closed set of PostalAddress24
 * names (Ctry is not labelled: country detection owns it). Core's `locateLabels` decides whether a
 * substring becomes a value (exactly one occurrence in the NFC input), so nothing here can invent.
 *
 * Input guardrail: `labellerInput` keeps the address lines only. A party name is never part of the
 * input, and MT101 option F name lines (`1/…`) are dropped.
 */
import { LLM_ELEMENTS } from "@4x35/core";
import { z } from "zod";

/** The closed label set (PostalAddress24 element names the LLM may use). */
export const LlmElementSchema = z.enum(LLM_ELEMENTS);
export type LabelElement = z.infer<typeof LlmElementSchema>;

/** One label. A substring is bounded: no PostalAddress24 element is longer than 70 characters. */
export const LabelSchema = z.object({ element: LlmElementSchema, substring: z.string().max(140) });
export type Label = z.infer<typeof LabelSchema>;

/** The model's output, as the v1 JSON schema asks for it: `{fields: [{label, substring}]}`. */
export const ModelOutputSchema = z
  .object({
    fields: z
      .array(z.object({ label: LlmElementSchema, substring: z.string().max(140) }).strict())
      .max(20),
  })
  .strict();

export interface LabelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly latencyMs: number;
}

export interface LabelResult {
  readonly labels: readonly Label[];
  readonly usage: LabelUsage;
}

export interface LabelInput {
  /** The record's address lines (names already removed). */
  readonly lines: readonly string[];
  /** ISO alpha-2 of the detected country, when there is one. */
  readonly countryHint?: string;
}

export interface SpanLabeller {
  /** The provider and model, for usage rows and the cache key. */
  readonly model: string;
  /** Rejects with an `LlmError` on a timeout, a provider failure or an invalid response. */
  label(input: LabelInput): Promise<LabelResult>;
}

export type LlmErrorKind = "timeout" | "provider_error" | "invalid_response";

/**
 * A labeller failure. `message` is fixed text and a status code at most: never a provider message
 * (it can echo the request) and never address content.
 */
export class LlmError extends Error {
  readonly kind: LlmErrorKind;
  /** Usage of a call that completed but whose output was invalid (tokens were still billed). */
  readonly usage: LabelUsage | null;
  constructor(kind: LlmErrorKind, message: string, usage: LabelUsage | null = null) {
    super(message);
    this.name = "LlmError";
    this.kind = kind;
    this.usage = usage;
  }
}

/** MT101 option F codes the name `1/`: such lines never reach the model. */
const OPTION_F_NAME = /^1\//;

/**
 * The labeller input for a stored record: its address lines only. `name` is accepted so callers
 * can pass a whole record, and is dropped; option F name lines are dropped too.
 */
export function labellerInput(record: {
  readonly name?: string | null;
  readonly lines: readonly string[];
  readonly mtOptionF?: boolean;
  readonly countryHint?: string | null;
}): LabelInput {
  const lines = (
    record.mtOptionF === true ? record.lines.filter((l) => !OPTION_F_NAME.test(l)) : record.lines
  ).map((l) => l.normalize("NFC"));
  return record.countryHint ? { lines, countryHint: record.countryHint } : { lines };
}
