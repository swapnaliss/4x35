// The batch resource as the API returns it (M1-07). Never the bytes: size and sha256 instead.
import { BATCH_STATES, TARGET_FORMS } from "@4x35/core";
import type { BatchRow, BatchSummaryRow } from "@4x35/db";
import { z } from "@hono/zod-openapi";

export const BatchSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(BATCH_STATES),
    form: z.enum(TARGET_FORMS),
    pack: z.object({ id: z.string(), version: z.string() }),
    sha256: z.string(),
    /** The uploaded file's name as sent, or null (batches before M2-01, or none sent). */
    fileName: z.string().nullable(),
    size: z.number().int(),
    recordCount: z.number().int(),
    /** A reason code such as `csv.no_address_columns` when the batch failed. */
    failureReason: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi("Batch");
export type BatchJson = z.infer<typeof BatchSchema>;

export function batchJson(
  row: Omit<BatchRow, "original"> & { size: number; recordCount: number },
): BatchJson {
  return {
    id: row.id,
    status: row.status as BatchJson["status"],
    form: row.form as BatchJson["form"],
    pack: { id: row.packId, version: row.packVersion },
    sha256: row.sha256,
    fileName: row.fileName,
    size: row.size,
    recordCount: row.recordCount,
    failureReason: row.failureReason,
    createdAt: row.createdAt.toISOString(),
  };
}

/** A full row (with bytes) as JSON; `recordCount` passed by the caller. */
export function batchRowJson(row: BatchRow, recordCount: number): BatchJson {
  const { original, ...rest } = row;
  return batchJson({ ...rest, size: original.byteLength, recordCount });
}

export type { BatchSummaryRow };
