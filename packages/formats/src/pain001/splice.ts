/**
 * Byte splice (M2-03, ADR 0010): replace byte ranges of the original file with new XML text
 * (UTF-8) and nothing else. Every byte outside the edited ranges is copied unchanged and in order
 * (P-XML-1). Edits must lie inside the file and must not overlap; adjacent edits are allowed.
 */
export interface SpliceEdit {
  readonly byteStart: number;
  /** Exclusive. */
  readonly byteEnd: number;
  /** The replacement, encoded as UTF-8. */
  readonly xml: string;
}

export interface ByteRange {
  readonly byteStart: number;
  readonly byteEnd: number;
}

export class SpliceError extends RangeError {
  constructor(
    readonly code: "range.invalid" | "range.overlap",
    readonly index: number,
  ) {
    super(`${code} (edit ${index})`);
    this.name = "SpliceError";
  }
}

const encoder = new TextEncoder();

function ordered(length: number, edits: readonly SpliceEdit[]) {
  const sorted = edits
    .map((edit, index) => ({ edit, index }))
    .sort((a, b) => a.edit.byteStart - b.edit.byteStart || a.edit.byteEnd - b.edit.byteEnd);
  let cursor = 0;
  for (const { edit, index } of sorted) {
    const { byteStart, byteEnd } = edit;
    if (
      !Number.isInteger(byteStart) ||
      !Number.isInteger(byteEnd) ||
      byteStart < 0 ||
      byteEnd < byteStart ||
      byteEnd > length
    ) {
      throw new SpliceError("range.invalid", index);
    }
    if (byteStart < cursor) throw new SpliceError("range.overlap", index);
    cursor = byteEnd;
  }
  return sorted;
}

/** The original bytes with each edit's range replaced by its XML. */
export function splice(original: Uint8Array, edits: readonly SpliceEdit[]): Uint8Array {
  const sorted = ordered(original.length, edits);
  const pieces: Uint8Array[] = [];
  let cursor = 0;
  let total = 0;
  for (const { edit } of sorted) {
    const keep = original.subarray(cursor, edit.byteStart);
    const xml = encoder.encode(edit.xml);
    pieces.push(keep, xml);
    total += keep.length + xml.length;
    cursor = edit.byteEnd;
  }
  const tail = original.subarray(cursor);
  pieces.push(tail);
  total += tail.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of pieces) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * Where each edit's XML lands in the spliced output, in the order the edits were given: each
 * range shifts by the length deltas of the edits before it (P-XML-3).
 */
export function splicedRanges(original: Uint8Array, edits: readonly SpliceEdit[]): ByteRange[] {
  const sorted = ordered(original.length, edits);
  const out: ByteRange[] = new Array(edits.length);
  let delta = 0;
  for (const { edit, index } of sorted) {
    const length = encoder.encode(edit.xml).length;
    out[index] = { byteStart: edit.byteStart + delta, byteEnd: edit.byteStart + delta + length };
    delta += length - (edit.byteEnd - edit.byteStart);
  }
  return out;
}
