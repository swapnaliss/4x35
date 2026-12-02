/** Record: one party address in a batch (docs/architecture.md §2). Original lines are readonly. */
import { z } from "zod";
import { RECORD_STATES } from "../state/record.js";
import { CountryCodeSchema, IdSchema, NonEmptyString } from "./common.js";

/** Where the record sits in its source file. */
export const RecordLocationSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("cell"),
    sheet: z.string().nullable(),
    row: z.number().int().nonnegative(),
    columns: z.array(NonEmptyString).readonly(),
    // XLSX (M2-02): reader findings on this row, e.g. `ingest.xlsx.leading_zero_lost` with the
    // 0-based column, the digits the cell holds and the length the column expects. Never a value.
    findings: z
      .array(
        z.object({
          code: NonEmptyString,
          column: z.number().int().nonnegative().optional(),
          digits: z.number().int().nonnegative().optional(),
          expected: z.number().int().nonnegative().optional(),
        }),
      )
      .readonly()
      .optional(),
    // M2-20: the row's IBAN and account cells exactly as read, for linking (never an address line).
    account: z.object({ iban: z.string().nullable(), other: z.string().nullable() }).optional(),
  }),
  z.object({
    kind: z.literal("xml"),
    xpath: NonEmptyString,
    byteStart: z.number().int().nonnegative(),
    byteEnd: z.number().int().nonnegative(),
    // pain.001 (M2-03): where the party sits and what the packs and linking need. Optional so a
    // location written before M2-03 still parses.
    /** 0-based `PmtInf` index; null for the initiating party. */
    pmtInfIndex: z.number().int().nonnegative().nullable().optional(),
    /** 0-based `CdtTrfTxInf` index within its `PmtInf`; null above transaction level. */
    txIndex: z.number().int().nonnegative().nullable().optional(),
    partyRole: NonEmptyString.optional(),
    /** The element name of each original line (`AdrLine`, `StrtNm`, …), parallel to them. */
    lineElements: z.array(NonEmptyString).readonly().optional(),
    account: z
      .object({
        iban: z.string().nullable(),
        other: z.string().nullable(),
        bic: z.string().nullable(),
      })
      .optional(),
    context: z
      .object({
        version: NonEmptyString,
        serviceLevel: z.string().nullable(),
        currencies: z.array(z.string()).readonly(),
        debtorCountry: z.string().nullable(),
        creditorCountry: z.string().nullable(),
      })
      .optional(),
  }),
  // An MT101 field (M2-04): 0-based message in the file; txIndex 0 = sequence A, n = n-th
  // sequence B; tag "50"/"59" and option letter ("" for none); the field's byte range from its
  // leading `:` to the end of its last line (EOL excluded).
  z.object({
    kind: z.literal("mt"),
    message: z.number().int().nonnegative(),
    txIndex: z.number().int().nonnegative(),
    tag: z.string().regex(/^\d{2}$/),
    option: z.string().regex(/^[A-Z]?$/),
    byteStart: z.number().int().nonnegative(),
    byteEnd: z.number().int().nonnegative(),
    // M2-20: the party's account (the field's first line without its "/"), or null; for linking.
    account: z.string().nullable().optional(),
  }),
]);
export type RecordLocation = z.infer<typeof RecordLocationSchema>;

export const RecordStatusSchema = z.enum(RECORD_STATES);

export const RecordSchema = z
  .object({
    id: IdSchema,
    batchId: IdSchema,
    location: RecordLocationSchema.readonly(),
    partyRole: NonEmptyString,
    name: z.string().nullable(),
    originalLines: z.array(z.string()).readonly(),
    countryHint: CountryCodeSchema.nullable(),
    status: RecordStatusSchema,
    /** Optimistic concurrency version. */
    version: z.number().int().nonnegative(),
  })
  .readonly();
export type DomainRecord = z.infer<typeof RecordSchema>;
