/**
 * Hand-labelled accuracy set (M3-06): the candidate row and the gold record, as zod schemas.
 *
 * The gold file is `v1/gold.jsonl`, one `GoldRecord` per line. A relabelling is a new version
 * directory (`v2`), never an in-place edit (M3-07 handoff).
 */
import { z } from "zod";
import { ERROR_TYPES } from "./scripts/templates.js";

export const GOLD_VERSION = "v1";

/** Gold values are labelled against this message version's lengths (PostalAddress24). */
export const LABEL_VERSION = "pain.001.001.09";

/** The structured elements a label may carry (PostalAddress24, ISO 20022 order). */
export const LABEL_ELEMENTS = [
  "StrtNm",
  "BldgNb",
  "BldgNm",
  "Flr",
  "PstBx",
  "Room",
  "PstCd",
  "TwnNm",
  "TwnLctnNm",
  "DstrctNm",
  "CtrySubDvsn",
  "Ctry",
] as const;
export type LabelElement = (typeof LABEL_ELEMENTS)[number];

/** Input lines are MT-era free text: at most 4 lines of at most 35 characters. */
export const MAX_LINES = 4;
export const MAX_LINE_LENGTH = 35;

/** Code points, as the XSD and the 4 × 35 limit count them. */
export function codePoints(value: string): number {
  return [...value].length;
}

const line = z
  .string()
  .refine(
    (s) => codePoints(s) <= MAX_LINE_LENGTH,
    `a line has at most ${MAX_LINE_LENGTH} characters`,
  );

const value = z
  .string()
  .min(1)
  .refine((s) => s === s.trim(), "no leading or trailing whitespace");

export const LabelElementSchema = z.enum(LABEL_ELEMENTS);
export const FieldsSchema = z.partialRecord(LabelElementSchema, value);

/** One row of `v1/candidates.csv`. */
export const CandidateRowSchema = z.strictObject({
  id: z.string().regex(/^c-\d{4}$/u),
  country: z.string().regex(/^[A-Z]{2}$/u),
  template_id: z.string().regex(/^t-[a-z]{2}-\d{2}$/u),
  error_types: z.string().min(1),
  name: z.string().min(1),
  line1: line.pipe(z.string().min(1)),
  line2: line,
  line3: line,
  line4: line,
});
export type CandidateRow = z.infer<typeof CandidateRowSchema>;

export const CANDIDATE_COLUMNS = Object.keys(CandidateRowSchema.shape) as (keyof CandidateRow)[];

export const GoldRecordSchema = z.strictObject({
  /** The candidate id the record was labelled from. */
  id: z.string().regex(/^c-\d{4}$/u),
  version: z.literal(GOLD_VERSION),
  /** The address's country (ISO 3166-1 alpha-2), as drafted. */
  country: z.string().regex(/^[A-Z]{2}$/u),
  templateId: z.string().regex(/^t-[a-z]{2}-\d{2}$/u),
  errorTypes: z.array(z.enum(ERROR_TYPES)).min(1),
  /** Party name (fictional); not part of the address labels. */
  name: z.string().min(1),
  /** The input lines, trailing empty lines removed. */
  lines: z.array(line).min(1).max(MAX_LINES),
  /** Expected structured form. A missing element is expected empty. */
  structured: FieldsSchema,
  /** Expected hybrid form: structured elements plus `AdrLine`. */
  hybrid: z.strictObject({
    fields: FieldsSchema,
    adrLine: z.array(value).max(7),
  }),
  /** Elements the labeller asserts must stay empty because any value would be invented. */
  mustStayEmpty: z.array(LabelElementSchema),
  /** Elements whose expected value is a dataset value (GeoNames, Japan Post), not read off the input. */
  datasetElements: z.array(LabelElementSchema),
  /** Who labelled the record (`owner` for v1). */
  labelledBy: z.string().min(1),
  labelledAt: z.iso.date(),
  note: z.string().min(1).optional(),
});
export type GoldRecord = z.infer<typeof GoldRecordSchema>;

/** Flag codes raised by `check-gold.ts`. */
export const FLAG_CODES = [
  "length.exceeded",
  "v03.unavailable",
  "hybrid.twnnm_missing",
  "hybrid.ctry_missing",
  "hybrid.adrline_limit",
  "hybrid.adrline_duplicates",
  "trace.untraceable",
  "input.duplicate",
  "empty.conflict",
] as const;
export type FlagCode = (typeof FLAG_CODES)[number];

export interface Flag {
  /** Stable id: `<recordId>:<code>[:<detail>]`. */
  readonly id: string;
  readonly recordId: string;
  readonly code: FlagCode;
  readonly message: string;
}
