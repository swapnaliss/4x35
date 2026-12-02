// Shared builders for the eval tests (M2-25). Synthetic values only.
import type { AdversarialResult, Baseline, Metrics, RunBlock } from "../score.js";
import { rate } from "../score.js";

export function metricsOf(o: Partial<Metrics> & { exactPct?: number } = {}): Metrics {
  const of = 1000;
  const count = Math.round(((o.exactPct ?? 50) / 100) * of);
  return {
    n: 500,
    fieldExact: o.fieldExact ?? rate(count, of),
    allMandatoryCorrect: rate(100, 500),
    autoApprovable: rate(100, 500),
    wrongAutoApprovable: o.wrongAutoApprovable ?? 0,
    incompleteAutoApprovable: o.incompleteAutoApprovable ?? 0,
    invented: o.invented ?? 0,
  };
}

export function blockOf(mode: RunBlock["mode"], m: Metrics): RunBlock {
  return {
    mode,
    overall: m,
    countries: { DE: m },
    elements: {},
    wrongAutoApprovableIds: [],
    inventedIds: [],
  };
}

export const passingCase = (name = "case"): AdversarialResult => ({
  case: name,
  description: "synthetic",
  llm: "response",
  llmCalled: true,
  outcome: "labels:0",
  status: "needs_review",
  invented: [],
  pass: true,
});

export function baselineOf(detPct: number, llmPct: number): Baseline {
  return {
    schemaVersion: 1,
    note: "test",
    deterministic: { fieldExactPct: detPct, overall: metricsOf({ exactPct: detPct }) },
    llmAssisted: { fieldExactPct: llmPct, overall: metricsOf({ exactPct: llmPct }) },
  };
}
