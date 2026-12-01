// Stored batch failure reasons → copy (docs/design/screens/batch-status.md; BL-01 7259029917,
// 7260025240, 7271016456): the batch status page and the upload form's 422 answer share it.
import type { MessageKey } from "../i18n";

export const REASON_KEYS: Readonly<Record<string, MessageKey>> = {
  "csv.no_address_columns": "batchStatus.reason.noAddressColumns",
  "csv.not_utf8": "batchStatus.reason.notUtf8",
  "csv.decode_error": "batchStatus.reason.csvDecodeError",
  "csv.encoding_ambiguous": "batchStatus.reason.csvEncodingAmbiguous",
  "csv.delimiter_ambiguous": "batchStatus.reason.csvDelimiterAmbiguous",
  "csv.quote_ambiguous": "batchStatus.reason.csvQuoteAmbiguous",
  "csv.eol_mixed": "batchStatus.reason.csvEolMixed",
  "csv.nul_character": "batchStatus.reason.csvNulCharacter",
  "csv.unpaired_surrogate": "batchStatus.reason.csvUnpairedSurrogate",
  "csv.malformed_quotes": "batchStatus.reason.csvMalformedQuotes",
  "csv.empty": "batchStatus.reason.csvEmpty",
  "rows.limit": "batchStatus.reason.rowsLimit",
  "parse.timeout": "batchStatus.reason.parseTimeout",
  "parse.crashed": "batchStatus.reason.parseCrashed",
  "quota.rows_per_day": "batchStatus.reason.quotaRowsPerDay",
  "xlsx.unreadable": "batchStatus.reason.xlsxUnreadable",
  "xlsx.no_header": "batchStatus.reason.xlsxNoHeader",
  "xlsx.format_unsupported": "batchStatus.reason.xlsxFormatUnsupported",
  "xlsx.no_address_columns": "batchStatus.reason.xlsxNoAddressColumns",
  "mt101.malformed": "batchStatus.reason.mt101Malformed",
  "mt101.decode_error": "batchStatus.reason.mt101DecodeError",
  "pain001.doctype_forbidden": "batchStatus.reason.pain001DoctypeForbidden",
  "pain001.encoding_unsupported": "batchStatus.reason.pain001EncodingUnsupported",
  "pain001.decode_error": "batchStatus.reason.pain001DecodeError",
  "pain001.not_well_formed": "batchStatus.reason.pain001NotWellFormed",
  "pain001.not_pain001": "batchStatus.reason.pain001NotPain001",
  "pain001.unsupported_version": "batchStatus.reason.pain001UnsupportedVersion",
  "pain001.no_parties": "batchStatus.reason.pain001NoParties",
};

/** The copy key of a stored reason code, if the web app knows it. */
export function reasonCopy(code: string | null | undefined): MessageKey | undefined {
  return code ? REASON_KEYS[code] : undefined;
}
