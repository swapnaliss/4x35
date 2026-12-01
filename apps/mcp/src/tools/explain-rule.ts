/**
 * `explain_rule`: a pack rule's own note (our paraphrase, never guide text), what it checks, and the
 * public source it cites with that source's URL and retrieved date.
 */
import { conditionSchema } from "@4x35/rulepacks";
import type { PackStore } from "../packs.js";
import { ToolError } from "./errors.js";
import type { ExplainRuleInput, ExplainRuleOutput } from "./schemas.js";

export function explainRuleTool(input: ExplainRuleInput, store: PackStore): ExplainRuleOutput {
  const pack = store.resolve(input.packId);
  const rule = pack.rules.find((r) => r.id === input.ruleId);
  if (rule === undefined) {
    throw new ToolError(
      "rule.not_found",
      `${pack.id}@${pack.version} has no rule "${input.ruleId}".`,
    );
  }
  const hash = rule.sourceRef.indexOf("#");
  const sourceId = hash < 0 ? rule.sourceRef : rule.sourceRef.slice(0, hash);
  // The loader refuses a pack whose rule cites a missing source, so this always finds one.
  const source = pack.sources.find((s) => s.id === sourceId);
  if (source === undefined) throw new Error(`rule ${rule.id}: source ${sourceId} missing`);
  return {
    pack: { id: pack.id, version: pack.version },
    rule: {
      id: rule.id,
      check: rule.check,
      severity: rule.severity,
      parties: [...rule.parties],
      // The loader parsed `when` with `conditionSchema`, so it parses again (as a mutable copy).
      when: rule.when === undefined ? null : conditionSchema.parse(rule.when),
      note: rule.note,
      sourceRef: rule.sourceRef,
      origin: rule.origin,
    },
    source: {
      id: source.id,
      title: source.title,
      url: source.url,
      docVersion: source.docVersion,
      retrieved: source.retrieved,
      locator: hash < 0 ? null : rule.sourceRef.slice(hash + 1),
    },
  };
}
