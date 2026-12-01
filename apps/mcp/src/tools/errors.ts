/**
 * A tool failure the caller can act on (unknown pack, unknown rule, unreadable file, a DOCTYPE).
 * The server returns it as a tool result with `isError: true` and `{error: {code, message}}`; the
 * message is fixed text plus the caller's own identifiers, never file content.
 */
export const TOOL_ERROR_CODES = [
  "pack.not_found",
  "pack.version_not_declared",
  "rule.not_found",
  "file.not_found",
  "file.not_a_file",
  "file.too_large",
  "file.unreadable",
  "pain001.doctype_forbidden",
  "pain001.encoding_unsupported",
  "pain001.decode_error",
  "pain001.not_well_formed",
  "pain001.not_pain001",
  "pain001.unsupported_version",
  "pain001.no_parties",
  "internal.error",
] as const;
export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number];

export class ToolError extends Error {
  override readonly name = "ToolError";
  constructor(
    readonly code: ToolErrorCode,
    message: string,
  ) {
    super(message);
  }
}
