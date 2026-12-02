/**
 * Fault `non-unique-substring` (M2-25 AC 3): a regressed locator. It behaves like core's
 * `locateLabels` except that a substring found more than once binds to its first occurrence instead
 * of leaving the element empty. Only the eval loads it, through the module hook in `./hooks.ts`;
 * product code has no such switch. The eval must fail on it (the invented gate: an LLM span that is
 * not unique in the input).
 */
import type { Candidate, Finding } from "../../packages/core/dist/src/proposal.js";
import { nfc, type Span } from "../../packages/core/dist/src/provenance.js";
import {
  type LlmLabel,
  type Located,
  locateLabels as realLocateLabels,
  unmaskedOccurrences,
} from "../../packages/core/dist/src/structuring/locate.js";

export * from "../../packages/core/dist/src/structuring/locate.js";

export function locateLabels(
  originalLines: readonly string[],
  labels: readonly LlmLabel[],
  existing: readonly Candidate[],
  masked: readonly Span[] = [],
): Located {
  const text = nfc(originalLines.join("\n"));
  const candidates: Candidate[] = [];
  const findings: Finding[] = [];
  for (const label of labels) {
    const one = realLocateLabels(originalLines, [label], [...existing, ...candidates], masked);
    const needle = typeof label.substring === "string" ? nfc(label.substring) : "";
    const { count, first } = unmaskedOccurrences(text, needle, masked);
    if (one.findings.length > 0 && count > 1) {
      // The regression: take the first hit.
      candidates.push({
        element: label.element as Candidate["element"],
        value: text.slice(first, first + needle.length),
        provenance: { kind: "span", span: { start: first, end: first + needle.length } },
        origin: "llm",
      });
      continue;
    }
    candidates.push(...one.candidates);
    findings.push(...one.findings);
  }
  return { candidates, findings };
}
