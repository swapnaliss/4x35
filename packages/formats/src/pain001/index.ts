// pain.001 codec (M2-03, ADR 0010, `.kiro/specs/ingest-pain001/`): pure functions, no DB access,
// no file or network I/O.
export * from "./postal-address-order.js";
export * from "./preflight-input.js";
export * from "./read.js";
export {
  checkXmlText,
  escapeText,
  RENDER_ERRORS,
  RenderError,
  type RenderErrorCode,
  type RenderLayout,
  renderPostalAddress,
  WRITABLE_VERSIONS,
} from "./render.js";
export {
  ByteOffsets,
  containsDoctype,
  PAIN001_FINDINGS,
  Pain001Error,
  type Pain001Finding,
  type Pain001FindingCode,
} from "./scan.js";
export { detectSignature, MSG_ID_MAX, replaceMsgId } from "./signature.js";
export {
  type ByteRange as SplicedRange,
  type SpliceEdit,
  SpliceError,
  splice,
  splicedRanges,
} from "./splice.js";
export { validateXsd, XSD_FILES, type XsdResult } from "./xsd.js";
