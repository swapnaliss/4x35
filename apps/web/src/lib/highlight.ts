// Source-span highlight of the record-detail ruler (M2-19, `.kiro/specs/review/design.md`
// "Highlight function and D1"). Pure: no DOM, network or clock.
//
// A field's offsets (`span`, a transform's or dataset's `source`, an inference's `from.span`) are
// code-unit offsets in core `recordInput(lines)` after NFC, that is `nfc(lines.join("\n"))`
// (`packages/core/src/provenance.ts`). The `\n` separator composes with nothing, so that text is the
// NFC lines joined by `\n`, and the ruler shows the NFC lines. A span may cross a line break; the
// separators themselves are never highlighted.

/** The part of a span on one ruler line: `[start, end)` in the NFC line, in code units. */
export interface LineRange {
  readonly line: number;
  readonly start: number;
  readonly end: number;
}

export interface Span {
  readonly start: number;
  readonly end: number;
}

/** Provenance as the record API returns it (`ProposalField.provenance`), read loosely. */
export interface ProvenanceLike {
  readonly kind: string;
  readonly [key: string]: unknown;
}

/** The lines as the ruler shows them and the offsets count them: NFC. */
export function rulerLines(originalLines: readonly string[]): string[] {
  return originalLines.map((l) => l.normalize("NFC"));
}

const isSpan = (x: unknown): x is Span =>
  typeof x === "object" &&
  x !== null &&
  Number.isInteger((x as Span).start) &&
  Number.isInteger((x as Span).end) &&
  (x as Span).start <= (x as Span).end;

/**
 * The input span a value came from: `span` → its span; `transform` and `dataset` → their source
 * span; `inferred` from a span → that span. Every other kind (human, external, inferred from a
 * field) has none.
 */
export function sourceSpan(p: ProvenanceLike): Span | null {
  switch (p.kind) {
    case "span":
      return isSpan(p.span) ? p.span : null;
    case "transform":
    case "dataset":
      return isSpan(p.source) ? p.source : null;
    case "inferred": {
      const from = p.from as { span?: unknown } | undefined;
      return isSpan(from?.span) ? from.span : null;
    }
    default:
      return null;
  }
}

/**
 * The ruler ranges of `span`, one per line it touches, in line order; empty when the span is empty
 * or lies outside the input.
 */
export function highlightRanges(originalLines: readonly string[], span: Span): LineRange[] {
  const lines = rulerLines(originalLines);
  const total = lines.reduce((n, l) => n + l.length, 0) + Math.max(0, lines.length - 1);
  if (span.start < 0 || span.end > total || span.start >= span.end) return [];
  const out: LineRange[] = [];
  let offset = 0;
  for (let line = 0; line < lines.length; line++) {
    const text = lines[line] ?? "";
    const from = Math.max(span.start, offset);
    const to = Math.min(span.end, offset + text.length);
    if (from < to) out.push({ line, start: from - offset, end: to - offset });
    offset += text.length + 1; // the "\n" separator
  }
  return out;
}

/** The highlight of a field: its source span's ruler ranges, or empty when it has no span. */
export function highlightOf(originalLines: readonly string[], p: ProvenanceLike): LineRange[] {
  const span = sourceSpan(p);
  return span === null ? [] : highlightRanges(originalLines, span);
}

/** The text a span covers, as core sees it (`nfc(lines.join("\n")).slice(start, end)`). */
export function spanText(originalLines: readonly string[], span: Span): string {
  return rulerLines(originalLines).join("\n").slice(span.start, span.end);
}
