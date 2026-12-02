/**
 * Corrected payment file (M2-22, ADR 0010, `.kiro/specs/export/`). Pure: it plans the byte splices
 * of the parties' `PstlAdr` ranges from the latest pre-flight run's applied ("after") addresses and
 * hands them to the M2-03 byte-splice writer, which the caller injects (core does no I/O and does not
 * import `@4x35/formats`). The XSD check of the result is the caller's (I/O).
 *
 * E1: every byte outside the spliced ranges (and the `MsgId` text, when the user asked for a new one)
 * is identical to the original, in order.
 */

/** pain.001 versions a corrected file is written for; `.12` is read-only (no file is offered). */
export const PAYMENT_FILE_WRITABLE = ["pain.001.001.03", "pain.001.001.09"] as const;

/** One party of the run: its `PstlAdr` byte range in the original, and the rendered "after" XML. */
export interface PartySplice {
  readonly partyId: string;
  readonly byteStart: number;
  readonly byteEnd: number;
  /** The rendered `PstlAdr` (applied parties only); null keeps the original bytes. */
  readonly afterXml: string | null;
}

export interface SpliceEditPlan {
  readonly byteStart: number;
  readonly byteEnd: number;
  readonly xml: string;
}

/** The M2-03 writer functions the build calls (`@4x35/formats` `splice` and `replaceMsgId`). */
export interface PaymentFileWriter {
  splice(original: Uint8Array, edits: readonly SpliceEditPlan[]): Uint8Array;
  replaceMsgId(bytes: Uint8Array, newMsgId: string): Uint8Array;
}

export type PaymentFileRefusal =
  /** pain.001.001.12 (or any other version) is read-only: no corrected file is offered. */
  | "version_read_only"
  /** The file carries `ds:Signature` and the user has not confirmed that the edit invalidates it. */
  | "signature_unconfirmed";

export interface PaymentFileRequest {
  readonly version: string;
  readonly signed: boolean;
  /** The user confirmed the signature warning. */
  readonly confirmSignature: boolean;
  /** A new `GrpHdr/MsgId` the user chose (the only non-address change), or null. */
  readonly newMsgId: string | null;
}

/** Why a corrected file cannot be built for this request, or null when it can. */
export function paymentFileRefusal(r: PaymentFileRequest): PaymentFileRefusal | null {
  if (!(PAYMENT_FILE_WRITABLE as readonly string[]).includes(r.version)) {
    return "version_read_only";
  }
  if (r.signed && !r.confirmSignature) return "signature_unconfirmed";
  return null;
}

/** The splice edits: one per applied party, in byte order. Unapplied parties keep their bytes. */
export function paymentFileEdits(parties: readonly PartySplice[]): SpliceEditPlan[] {
  return parties
    .flatMap((p) =>
      p.afterXml === null ? [] : [{ byteStart: p.byteStart, byteEnd: p.byteEnd, xml: p.afterXml }],
    )
    .sort((a, b) => a.byteStart - b.byteStart);
}

export interface PaymentFileBuild {
  readonly bytes: Uint8Array;
  readonly edits: readonly SpliceEditPlan[];
  /** Address blocks changed (applied parties). */
  readonly changed: number;
  readonly total: number;
  readonly newMsgId: string | null;
}

/**
 * Builds the corrected file: the address splice first (ranges of the original), then the optional
 * `MsgId` replacement on the result. Throws when the request is refused (call
 * `paymentFileRefusal` first) or when the writer refuses an edit.
 */
export function buildPaymentFile(
  original: Uint8Array,
  parties: readonly PartySplice[],
  request: PaymentFileRequest,
  writer: PaymentFileWriter,
): PaymentFileBuild {
  const refusal = paymentFileRefusal(request);
  if (refusal !== null) throw new Error(`payment file export refused: ${refusal}`);
  const edits = paymentFileEdits(parties);
  const spliced = writer.splice(original, edits);
  const bytes =
    request.newMsgId === null ? spliced : writer.replaceMsgId(spliced, request.newMsgId);
  return {
    bytes,
    edits,
    changed: edits.length,
    total: parties.length,
    newMsgId: request.newMsgId,
  };
}

/**
 * The bytes outside the edited ranges, in order (E1's invariant): for the original, the gaps between
 * the edits' ranges; for an output built from the same edits, the same gaps at shifted offsets.
 */
export function unchangedSegments(
  original: Uint8Array,
  output: Uint8Array,
  edits: readonly { byteStart: number; byteEnd: number; length: number }[],
): { readonly original: Uint8Array[]; readonly output: Uint8Array[] } {
  const sorted = [...edits].sort((a, b) => a.byteStart - b.byteStart);
  const before: Uint8Array[] = [];
  const after: Uint8Array[] = [];
  let from = 0;
  let shift = 0;
  for (const e of sorted) {
    before.push(original.subarray(from, e.byteStart));
    after.push(output.subarray(from + shift, e.byteStart + shift));
    shift += e.length - (e.byteEnd - e.byteStart);
    from = e.byteEnd;
  }
  before.push(original.subarray(from));
  after.push(output.subarray(from + shift));
  return { original: before, output: after };
}
