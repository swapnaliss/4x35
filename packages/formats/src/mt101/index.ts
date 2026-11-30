// MT101 codec (M2-04, `.kiro/specs/ingest-mt101/`): pure functions, no DB access, no I/O.
import { MAX_DATA_ROWS } from "@4x35/core";
import { readMt101 } from "./read.js";
import type { Mt101Eol, Mt101Finding, Mt101ReadResult } from "./types.js";

export { charsetFinding, isXLine, MT_LINE_MAX, nonXCharacters } from "./charset.js";
export { isPartyField, partyOf, readMt101 } from "./read.js";
export * from "./types.js";
export {
  F_MAX_CODED_LINES,
  F_VALUE_MAX,
  linesAreValid,
  type Mt101AddressFields,
  type RenderOptions,
  type RenderResult,
  type RewriteResult,
  renderField,
  renderField50F,
  renderField59F,
  rewriteField,
  spliceField,
  spliceFields,
} from "./write.js";

/** The batch's `eol` column value for an MT101 EOL. */
export const MT101_EOL_KIND = { "\r\n": "crlf", "\n": "lf" } as const;

/** The read and the batch limit: more than `maxRows` parties is `tooMany` (the batch fails `rows.limit`). */
export type InspectMt101Result =
  | Extract<Mt101ReadResult, { ok: true }>
  | {
      readonly ok: false;
      readonly findings: readonly Mt101Finding[];
      /** Set when the file was read but holds more than `maxRows` parties. */
      readonly tooMany?: true;
      readonly eol?: Mt101Eol;
    };

/** Read the file and check the batch limit: at most `MAX_DATA_ROWS` parties. */
export function inspectMt101(
  bytes: Uint8Array,
  maxRows: number = MAX_DATA_ROWS,
): InspectMt101Result {
  const r = readMt101(bytes);
  if (!r.ok) return r;
  if (r.parties.length > maxRows) return { ok: false, findings: [], tooMany: true, eol: r.eol };
  return r;
}
