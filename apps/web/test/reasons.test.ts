// Every stored batch failure reason the server writes has copy (BL-01 7259029917, 7260025240,
// 7271016456): the codes below are the server's (`apps/server/src/ingest/{csv,xlsx,pain001,mt101}.ts`,
// `security/quota.ts`, `parse-worker.ts`).
import { describe, expect, it } from "vitest";
import { i18n } from "../src/i18n";
import { REASON_KEYS, reasonCopy } from "../src/lib/reasons";

const SERVER_REASONS = [
  "csv.no_address_columns",
  "csv.decode_error",
  "csv.encoding_ambiguous",
  "csv.delimiter_ambiguous",
  "csv.quote_ambiguous",
  "csv.eol_mixed",
  "csv.nul_character",
  "csv.unpaired_surrogate",
  "csv.malformed_quotes",
  "csv.empty",
  "rows.limit",
  "parse.timeout",
  "parse.crashed",
  "quota.rows_per_day",
  "xlsx.unreadable",
  "xlsx.no_header",
  "xlsx.format_unsupported",
  "xlsx.no_address_columns",
  "mt101.malformed",
  "mt101.decode_error",
  "pain001.doctype_forbidden",
  "pain001.encoding_unsupported",
  "pain001.decode_error",
  "pain001.not_well_formed",
  "pain001.not_pain001",
  "pain001.unsupported_version",
  "pain001.no_parties",
];

describe("batch failure reasons", () => {
  it("each server reason maps to copy that exists in en.json", () => {
    for (const code of SERVER_REASONS) {
      const key = reasonCopy(code);
      expect(key, code).toBeDefined();
      expect(typeof i18n.getResource("en", "translation", key ?? ""), code).toBe("string");
    }
    expect(Object.values(REASON_KEYS).every((k) => i18n.exists(k))).toBe(true);
    expect(reasonCopy("something.new")).toBeUndefined();
    expect(i18n.exists("upload.error.workbook")).toBe(true);
  });
});
