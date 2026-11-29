/**
 * Signatures (M2-03, ADR 0010). A pain.001 file signed with XML-DSig is invalidated by any edit;
 * the export warns and offers a new `MsgId` (M2-22). Both answers are derived from the immutable
 * original bytes at export time, so nothing is stored.
 */
import { valueLength } from "@4x35/core";
import { readPain001 } from "./read.js";
import { checkXmlText, escapeText } from "./render.js";
import { Pain001Error } from "./scan.js";
import { splice } from "./splice.js";

/** True when the file holds a `Signature` element in `http://www.w3.org/2000/09/xmldsig#`. */
export function detectSignature(bytes: Uint8Array): boolean {
  const r = readPain001(bytes);
  if (!r.ok) throw new Pain001Error(r.findings[0] ?? { code: "ingest.pain001.not_well_formed" });
  return r.document.signed;
}

/** `GrpHdr/MsgId` is Max35Text. */
export const MSG_ID_MAX = 35;

/**
 * Replace the text of `GrpHdr/MsgId` and nothing else: every other byte is unchanged and in order
 * (P-XML-1 applied). The new id is 1–35 characters and escaped; it is refused, never shortened.
 */
export function replaceMsgId(bytes: Uint8Array, newMsgId: string): Uint8Array {
  const length = valueLength(newMsgId);
  if (length === 0 || length > MSG_ID_MAX) {
    throw new RangeError(`MsgId must be 1–${MSG_ID_MAX} characters (got ${length})`);
  }
  checkXmlText("MsgId", newMsgId);
  const r = readPain001(bytes);
  if (!r.ok) throw new Pain001Error(r.findings[0] ?? { code: "ingest.pain001.not_well_formed" });
  const msgId = r.document.msgId;
  if (msgId === null) throw new RangeError("the file has no GrpHdr/MsgId");
  return splice(bytes, [
    { byteStart: msgId.byteStart, byteEnd: msgId.byteEnd, xml: escapeText(newMsgId) },
  ]);
}
