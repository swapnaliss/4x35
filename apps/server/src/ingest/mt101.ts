// MT101 ingest glue (M2-04, `.kiro/specs/ingest-mt101/`): the server side of the `@4x35/formats`
// MT101 codec. The same reader serves the upload check and the parse job, so a record's byte range
// always points at the same field of the original bytes. Loaded by the parse worker (`parse-worker.ts`)
// with its own extension, so it imports packages only (no relative module).
import { ROWS_LIMIT_REASON } from "@4x35/core";
import {
  inspectMt101,
  MT101_EOL_KIND,
  MT101_FINDINGS,
  type Mt101Eol,
  type Mt101Finding,
  type Mt101Party,
} from "@4x35/formats";

/** The batch's `encoding` for an MT101 file: lines are read as UTF-8 (X characters are ASCII). */
export const MT101_ENCODING = "utf-8";

export type Mt101Check =
  | { readonly ok: true; readonly eol: Mt101Eol; readonly parties: readonly Mt101Party[] }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly findings: readonly Mt101Finding[];
      /** Present when the file was read (a `rows.limit` failure). */
      readonly eol?: Mt101Eol;
    };

/** The batch failure reason of a reader finding: `mt101.decode_error`, `mt101.malformed`. */
const reasonOf = (f: Mt101Finding | undefined): string => f?.code ?? MT101_FINDINGS.malformed;

/** Read the file and check the batch limit (≤ 20,000 parties, `rows.limit`). */
export function checkMt101(bytes: Uint8Array): Mt101Check {
  const r = inspectMt101(bytes);
  if (r.ok) return { ok: true, eol: r.eol, parties: r.parties };
  if (r.tooMany) {
    return { ok: false, reason: ROWS_LIMIT_REASON, findings: [], ...(r.eol ? { eol: r.eol } : {}) };
  }
  return { ok: false, reason: reasonOf(r.findings[0]), findings: r.findings };
}

/** The batch's `eol` column value. */
export const eolColumn = (eol: Mt101Eol): string => MT101_EOL_KIND[eol];
