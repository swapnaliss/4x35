// XLSX codec (M2-02, ADR 0011, `.kiro/specs/ingest-xlsx/`): pure functions, no DB access, no I/O.
// SheetJS 0.20.3 (cdn.sheetjs.com tarball, pinned integrity) is loaded only by `sheet.ts`.
export { classifyWorkbook, readZipEntry } from "./detect.js";
export { ACCOUNT_HEADER, leadingZeroFindings, POSTCODE_HEADER } from "./leading-zero.js";
export { type ParseXlsxOptions, parseXlsx } from "./parse.js";
export { CHROMIUM_POSTCODE_DIGITS } from "./postcode-digits.js";
export * from "./types.js";
export { encodeXstring, writeXlsx } from "./write.js";
