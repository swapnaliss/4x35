/**
 * Prolog scan for `preflight_pain001` (M3-02 AC 5). It reads the file one byte at a time, from the
 * start, and stops at the first of: the root element's start tag, `<!DOCTYPE` (any letter case), or
 * anything that cannot be in a prolog. On `<!DOCTYPE` it stops on the `E`, so nothing beyond the
 * prolog is ever read. The XML declaration, processing instructions, comments, whitespace and a BOM
 * are skipped. NUL bytes are skipped too, so a UTF-16 file's `<!DOCTYPE` is still found.
 * The full read that follows (`readPain001`) refuses `<!DOCTYPE` anywhere as a second line.
 */

/** Reads one byte at `position`, or null at end of file. */
export type ByteAt = (position: number) => number | null;

export type PrologScan =
  /** `<!DOCTYPE` starts at `at`; `bytesRead` bytes were read. */
  | { readonly kind: "doctype"; readonly at: number; readonly bytesRead: number }
  /** The root element starts at `at` (its `<`). */
  | { readonly kind: "root"; readonly at: number; readonly bytesRead: number }
  /** End of file or bytes no prolog holds: the full reader reports the real fault. */
  | { readonly kind: "other"; readonly at: number; readonly bytesRead: number };

const DOCTYPE = "doctype";

export function scanProlog(byteAt: ByteAt): PrologScan {
  type State = "text" | "lt" | "pi" | "pi?" | "bang" | "comment";
  let state: State = "text";
  let bang = "";
  let tail = "";
  let lt = 0;
  for (let pos = 0; ; pos++) {
    const b = byteAt(pos);
    const bytesRead = pos + (b === null ? 0 : 1);
    if (b === null) return { kind: "other", at: pos, bytesRead };
    if (b === 0) continue;
    const c = b >= 0x41 && b <= 0x5a ? String.fromCharCode(b + 0x20) : String.fromCharCode(b);
    switch (state) {
      case "text":
        if (c === "<") {
          state = "lt";
          lt = pos;
        } else if (!(c === " " || c === "\t" || c === "\n" || c === "\r" || b >= 0x80)) {
          // `b >= 0x80`: a UTF-8 or UTF-16 BOM byte. Any other character cannot precede the root.
          return { kind: "other", at: pos, bytesRead };
        }
        break;
      case "lt":
        if (c === "?") state = "pi";
        else if (c === "!") {
          state = "bang";
          bang = "";
        } else return { kind: "root", at: lt, bytesRead };
        break;
      case "pi":
        if (c === "?") state = "pi?";
        break;
      case "pi?":
        if (c === ">") state = "text";
        else if (c !== "?") state = "pi";
        break;
      case "bang":
        bang += c;
        if (bang === DOCTYPE) return { kind: "doctype", at: lt, bytesRead };
        if (bang === "--") {
          state = "comment";
          tail = "";
        } else if (!DOCTYPE.startsWith(bang) && !"--".startsWith(bang)) {
          return { kind: "other", at: lt, bytesRead };
        }
        break;
      case "comment":
        tail = (tail + c).slice(-3);
        if (tail === "-->") state = "text";
        break;
    }
  }
}
