/**
 * `structure_address`: one free-text address -> the deterministic core pipeline -> placement into
 * the requested pain.001 version and form -> the pack's rules (M3-02, ADR 0007, 0008, 0009).
 *
 * - No dataset port and no LLM port: the reference datasets live in Postgres (architecture §9
 *   degradation rule), so no value here can have `dataset` provenance, and nothing calls a model.
 * - Every output value is a placed element whose provenance is the Proposal field it came from;
 *   `buildProposal` replays each provenance, so a value cannot be invented (P-MCP-1).
 * - `place()` never truncates: an over-length value is left out with `length.exceeded` (P-MCP-1).
 * - `countryHint` never becomes a value: it only marks an input line that names that country.
 * - Pure given the input and the pack: same input + same pack version -> same output (P-MCP-2).
 */
import {
  CORE_MINIMAL_CLASSIFY_PACK,
  checkedAgainst,
  classify,
  DEFAULT_AUTO_APPROVE_THRESHOLD,
  type Element,
  evaluate,
  type Finding,
  isElement,
  type PartyRole,
  type PlacementFinding,
  type ProposalField,
  place,
  type RuleAddress,
  type RuleFinding,
  resolveCountry,
  runPipeline,
  STRUCTURED_ELEMENTS,
  type StructuredElement,
} from "@4x35/core";
import type { ResolvedPack } from "@4x35/rulepacks";
import type { PackStore } from "../packs.js";
import { ToolError } from "./errors.js";
import type { FindingOut, StructureAddressInput, StructureAddressOutput } from "./schemas.js";

/** The party role pack rules are evaluated for: an address to structure is a payee's. */
export const STRUCTURE_PARTY: PartyRole = "creditor";

export const HINT_NOT_IN_INPUT = "country_hint.unmatched";
export const HINT_CONFLICT = "country_hint.conflict";

/** The id `buildProposal` needs; the tool keeps no record. */
const RECORD_ID = "mcp-input";

const isStructured = (e: string): e is StructuredElement =>
  (STRUCTURED_ELEMENTS as readonly string[]).includes(e);

export function checkedAgainstText(pack: { id: string; version: string }): string {
  const { params } = checkedAgainst(pack);
  return `checked against ${params.pack}@${params.version}`;
}

export function declaredVersion(pack: ResolvedPack, version: string): void {
  if (!(version in pack.messageVersions)) {
    throw new ToolError(
      "pack.version_not_declared",
      `${pack.id}@${pack.version} does not declare ${version}.`,
    );
  }
}

export function ruleFindingOut(pack: ResolvedPack, f: RuleFinding): FindingOut {
  return {
    stage: "rules",
    code: f.ruleId,
    severity: f.severity,
    element: f.element ?? null,
    messageKey: f.messageKey,
    params: { ...f.params },
    message: pack.rules.find((r) => r.id === f.ruleId)?.note ?? null,
  };
}

const placementOut = (f: PlacementFinding): FindingOut => ({
  stage: "placement",
  code: f.code,
  severity: f.severity,
  element: f.element,
  messageKey: f.messageKey,
  params: { ...f.params },
  message: null,
});

const structuringOut = (f: Finding): FindingOut => ({
  stage: "structuring",
  code: f.ruleId,
  severity: f.severity,
  element: f.target?.element ?? null,
  messageKey: null,
  params: {},
  message: f.message,
});

const inputFinding = (code: string, hint: string, message: string): FindingOut => ({
  stage: "input",
  code,
  severity: "warn",
  element: "Ctry",
  messageKey: null,
  params: { countryHint: hint },
  message,
});

function rejectedElement(candidate: unknown): string | null {
  if (typeof candidate !== "object" || candidate === null) return null;
  const e = (candidate as { element?: unknown }).element;
  if (isElement(e)) return e;
  if (typeof e === "object" && e !== null && isElement((e as { element?: unknown }).element)) {
    return (e as { element: Element }).element;
  }
  return null;
}

export async function structureAddressTool(
  input: StructureAddressInput,
  store: PackStore,
): Promise<StructureAddressOutput> {
  const pack = store.resolve(input.packId);
  declaredVersion(pack, input.messageVersion);
  const inputFindings: FindingOut[] = [];

  // 1. The hint marks the line that names its country, if one does; it is never a value itself.
  const hint = input.countryHint;
  let countryLine: number | null = null;
  if (hint !== undefined) {
    const at = input.lines.findIndex((l) => resolveCountry(l)?.alpha2 === hint);
    if (at >= 0) countryLine = at;
    else {
      inputFindings.push(
        inputFinding(
          HINT_NOT_IN_INPUT,
          hint,
          "No input line names the hinted country, so the hint is not used as a value; Ctry comes only from the lines.",
        ),
      );
    }
  }

  // 2. The deterministic pipeline: no dataset, no LLM.
  const { proposal, country, validators } = await runPipeline(
    { id: RECORD_ID, originalLines: input.lines, countryLine, mtOptionF: false },
    { pack: { id: pack.id, version: pack.version }, charset: pack.charset },
  );
  // Each field's confidence-table score (M2-15; core-minimal's mandatory elements, default
  // threshold). An ordinal score, not a measured accuracy.
  const scored = classify(
    proposal,
    CORE_MINIMAL_CLASSIFY_PACK,
    input.form,
    DEFAULT_AUTO_APPROVE_THRESHOLD,
    // The record input too, so the structured split signals (table v2, C7) score as in the job.
    { knownTown: validators.knownTown, input: { originalLines: input.lines } },
  );
  const scoreOf = (f: ProposalField): number | null =>
    scored.fields.find((s) => s.element === f.element && s.index === f.index)?.confidence ?? null;
  if (hint !== undefined && country.country !== null && country.country !== hint) {
    inputFindings.push(
      inputFinding(
        HINT_CONFLICT,
        hint,
        `The lines name ${country.country}, not the hinted country; the value from the lines is kept and needs review.`,
      ),
    );
  }

  // 3. Placement into the version and form: never truncates.
  const fields: Partial<Record<StructuredElement, string>> = {};
  const bySource = new Map<string, ProposalField>();
  const adrLine: ProposalField[] = [];
  for (const f of proposal.fields) {
    if (f.element === "AdrLine") adrLine.push(f);
    else if (isStructured(f.element)) {
      fields[f.element] = f.value;
      bySource.set(f.element, f);
    }
  }
  adrLine.sort((a, b) => a.index - b.index);
  const address: RuleAddress = { fields, adrLine: adrLine.map((f) => f.value) };
  const placement = place(address, input.messageVersion, input.form, pack);

  // 4. Each placed value keeps the provenance of the Proposal field it came from.
  const usedLines = new Set<ProposalField>();
  const outFields: StructureAddressOutput["fields"] = [];
  const placedFields: Partial<Record<StructuredElement, string>> = {};
  const placedLines: string[] = [];
  for (const placed of placement.elements) {
    if (placed.element !== "AdrLine") {
      const source = bySource.get(placed.element);
      if (source === undefined || !isElement(placed.element)) {
        throw new Error(`placement produced ${placed.element} with no proposal field`);
      }
      placedFields[placed.element] = placed.value;
      outFields.push({
        element: placed.element,
        index: 0,
        value: placed.value,
        provenance: structuredClone(source.provenance),
        confidence: scoreOf(source),
        placedFrom: null,
      });
      continue;
    }
    const line = adrLine.find((f) => !usedLines.has(f) && f.value === placed.value);
    const overflow =
      line === undefined
        ? [...bySource.values()].find(
            (f) =>
              !usedLines.has(f) &&
              f.value === placed.value &&
              !placement.elements.some((p) => p.element === f.element),
          )
        : undefined;
    const source = line ?? overflow;
    if (source === undefined) throw new Error("placement produced an AdrLine with no source");
    usedLines.add(source);
    outFields.push({
      element: "AdrLine",
      index: placedLines.length,
      value: placed.value,
      provenance: structuredClone(source.provenance),
      confidence: scoreOf(source),
      placedFrom: overflow === undefined ? null : overflow.element,
    });
    placedLines.push(placed.value);
  }

  // 5. The pack's rules on the address as placed.
  const rules = evaluate(
    pack,
    input.messageVersion,
    STRUCTURE_PARTY,
    { fields: placedFields, adrLine: placedLines },
    { form: input.form },
  );

  const findings: FindingOut[] = [
    ...inputFindings,
    ...proposal.findings.map(structuringOut),
    ...placement.findings.map(placementOut),
    ...rules.map((f) => ruleFindingOut(pack, f)),
  ];
  const rejected = proposal.rejected.map((r) => ({
    element: rejectedElement(r.candidate),
    reason: r.reason,
  }));
  return {
    checkedAgainst: checkedAgainstText(pack),
    pack: { id: pack.id, version: pack.version },
    messageVersion: input.messageVersion,
    form: input.form,
    party: STRUCTURE_PARTY,
    country: { outcome: country.outcome, code: country.country },
    fields: outFields,
    findings,
    rejected,
    needsReview: findings.length > 0 || rejected.length > 0,
  };
}
