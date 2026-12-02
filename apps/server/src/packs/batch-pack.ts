// The batch's pack (M2-16, BL-01 7309124368): the pack the mapping screen stored on the batch
// (`batches.pack_id`, `pack_version`), resolved once per process. `core-minimal@0.1.0` keeps its two
// structural checks; every other id is a rule pack of `@4x35/rulepacks`, evaluated with core's
// `evaluate`. Structuring stores the pack's findings on each Proposal ("after"); the health report
// evaluates the same pack over the persisted original lines ("before"). Everything here except the
// loader is pure. Wording stays "checked against <pack>@<version>", never a bank's acceptance.
import {
  type CharsetId,
  type ClassifyPack,
  CORE_MINIMAL,
  CORE_MINIMAL_CLASSIFY_PACK,
  CORE_MINIMAL_REF,
  checkCoreMinimal,
  ELEMENTS,
  type Element,
  type EvaluationContext,
  evaluate,
  type Finding,
  isMessageVersion,
  MESSAGE_VERSIONS,
  type MessageVersion,
  PARTY_ROLES,
  type PartyRole,
  type RecordLocation,
  type RuleAddress,
  type RuleForm,
  STRUCTURED_ELEMENTS,
  type StructuredElement,
  type TargetForm,
} from "@4x35/core";
import { loadPack, type ResolvedPack } from "@4x35/rulepacks";

export interface BatchPackSource {
  readonly title: string;
  readonly url: string;
  readonly retrieved: string;
}

/** What structuring and the report need from the batch's pack. */
export interface BatchPack {
  readonly id: string;
  readonly version: string;
  /** `<id>@<version>`. */
  readonly ref: string;
  readonly title: string;
  /** The pack's character set; null for core-minimal (nothing is transliterated). */
  readonly charset: CharsetId | null;
  readonly classify: ClassifyPack;
  /** The resolved rule pack; null for core-minimal. */
  readonly rules: ResolvedPack | null;
  /** ISO date, or null when the pack states none ("not set"). */
  readonly effectiveFrom: string | null;
  /** The pack's own sources first (`ResolvedPack.sources`); empty for core-minimal. */
  readonly sources: readonly BatchPackSource[];
  readonly ruleCount: number;
}

/** One finding as the report counts it. */
export interface HealthFinding {
  readonly ruleId: string;
  readonly severity: "reject" | "strip" | "warn";
  /** The check id of a rule-pack finding; null for core-minimal and pipeline findings. */
  readonly check: string | null;
  /** i18n key: `rules.check.<check>` for rule packs, else the rule id itself. */
  readonly messageKey: string;
}

const cache = new Map<string, BatchPack>();

/** Resolves a batch's pack; throws `PackError` when a rule pack is unknown or invalid. */
export function batchPack(id: string, version: string): BatchPack {
  const ref = `${id}@${version}`;
  const hit = cache.get(ref);
  if (hit) return hit;
  const bp = ref === CORE_MINIMAL_REF ? coreMinimal() : fromRules(loadPack({ id, version }));
  cache.set(ref, bp);
  return bp;
}

function coreMinimal(): BatchPack {
  return Object.freeze({
    id: CORE_MINIMAL.id,
    version: CORE_MINIMAL.version,
    ref: CORE_MINIMAL_REF,
    title: CORE_MINIMAL.description,
    charset: null,
    classify: CORE_MINIMAL_CLASSIFY_PACK,
    rules: null,
    effectiveFrom: null,
    sources: [],
    ruleCount: 2,
  });
}

function fromRules(pack: ResolvedPack): BatchPack {
  return Object.freeze({
    id: pack.id,
    version: pack.version,
    ref: `${pack.id}@${pack.version}`,
    title: pack.title,
    charset: pack.charset,
    classify: classifyPackOf(pack),
    rules: pack,
    effectiveFrom: pack.effective_from === "not_set" ? null : pack.effective_from,
    sources: pack.sources.map((s) => ({ title: s.title, url: s.url, retrieved: s.retrieved })),
    ruleCount: pack.rules.length,
  });
}

const ELEMENT_SET: ReadonlySet<string> = new Set(ELEMENTS);
const isElement = (e: string): e is Element => ELEMENT_SET.has(e);

/**
 * The elements a rule pack requires for a form: every `required-elements` rule for a creditor that
 * states no condition other than the form. `classify` adds Ctry itself.
 */
export function classifyPackOf(pack: ResolvedPack): ClassifyPack {
  const forForm = (form: TargetForm): readonly Element[] => {
    const out = new Set<Element>();
    for (const rule of pack.rules) {
      if (rule.check !== "required-elements" || !rule.parties.includes("creditor")) continue;
      const { form: when, ...rest } = rule.when ?? {};
      if (Object.values(rest).some((v) => v !== undefined)) continue;
      if (when !== undefined && !when.includes(form)) continue;
      const elements = (rule.params as { elements?: readonly string[] }).elements ?? [];
      for (const e of elements) if (isElement(e)) out.add(e);
    }
    return [...out];
  };
  const memo = { structured: forForm("structured"), hybrid: forForm("hybrid") };
  return Object.freeze({
    id: pack.id,
    version: pack.version,
    mandatory: (f: TargetForm) => memo[f],
  });
}

/** The message version a record is checked in: the file's own when the pack declares it, else the pack's newest. */
export function messageVersionFor(pack: ResolvedPack, location: RecordLocation): MessageVersion {
  const own = location.kind === "xml" ? location.context?.version : undefined;
  if (own !== undefined && isMessageVersion(own) && pack.messageVersions[own]) return own;
  const declared = MESSAGE_VERSIONS.filter((v) => pack.messageVersions[v] !== undefined);
  const newest = declared.at(-1);
  if (newest === undefined) throw new TypeError(`${pack.id}@${pack.version} declares no version`);
  return newest;
}

const ROLE_SET: ReadonlySet<string> = new Set(PARTY_ROLES);

/** The party a record is checked as: its pain.001 role, else creditor (a supplier master list). */
export function partyFor(partyRole: string, location: RecordLocation): PartyRole {
  const role = location.kind === "xml" ? (location.partyRole ?? partyRole) : partyRole;
  return ROLE_SET.has(role) ? (role as PartyRole) : "creditor";
}

/** The payment context a pain.001 record carries; empty for master lists and MT101. */
export function contextFor(location: RecordLocation, form?: RuleForm): EvaluationContext {
  const c = location.kind === "xml" ? location.context : undefined;
  return {
    ...(form ? { form } : {}),
    ...(c?.serviceLevel ? { serviceLevel: c.serviceLevel } : {}),
    ...(c?.debtorCountry ? { debtorCountry: c.debtorCountry } : {}),
    ...(c?.creditorCountry ? { creditorCountry: c.creditorCountry } : {}),
    ...(c?.currencies.length === 1 ? { currency: c.currencies[0] } : {}),
  };
}

const STRUCTURED_SET: ReadonlySet<string> = new Set(STRUCTURED_ELEMENTS);

/** Element/value pairs as a rule address: structured elements become fields, the rest AdrLine. */
function toAddress(
  pairs: readonly { element: string | null; value: string }[],
  name?: string | null,
): RuleAddress {
  const fields: Partial<Record<StructuredElement, string>> = {};
  const adrLine: string[] = [];
  for (const { element, value } of pairs) {
    if (element !== null && STRUCTURED_SET.has(element)) {
      const e = element as StructuredElement;
      fields[e] = fields[e] === undefined ? value : `${fields[e]} ${value}`;
    } else adrLine.push(value);
  }
  return { ...(name ? { name } : {}), fields, adrLine };
}

/** The original address as the file holds it: pain.001 elements as elements, other lines as AdrLine. */
export function originalAddress(record: {
  originalLines: readonly string[];
  location: RecordLocation;
  name?: string | null;
}): RuleAddress {
  const loc = record.location;
  const elements =
    loc.kind === "xml" && loc.lineElements?.length === record.originalLines.length
      ? loc.lineElements
      : null;
  return toAddress(
    record.originalLines.map((value, i) => ({ element: elements?.[i] ?? null, value })),
    record.name,
  );
}

/** A Proposal's fields as a rule address. */
export function proposalAddress(
  fields: readonly { element: string; value: string }[],
  name?: string | null,
): RuleAddress {
  return toAddress(
    fields.filter((f) => f.value.length > 0),
    name,
  );
}

const coreMinimalFindings = (
  fields: readonly { element: string; value: string }[],
  form: TargetForm,
): HealthFinding[] =>
  checkCoreMinimal(fields, form).map((f) => ({
    ruleId: f.ruleId,
    severity: "reject",
    check: null,
    messageKey: f.ruleId,
  }));

/**
 * "Before": the original lines checked against the pack as they stand, in the batch's target form
 * (the same form "after" uses), so both sides answer one question: does this address meet the
 * pack's rules for a <form> address? Lines only therefore fail the form's required elements.
 */
export function checkOriginal(
  bp: BatchPack,
  record: {
    originalLines: readonly string[];
    location: RecordLocation;
    partyRole: string;
    name?: string | null;
  },
  form: TargetForm,
): HealthFinding[] {
  const address = originalAddress(record);
  if (bp.rules === null) {
    const pairs = Object.entries(address.fields).map(([element, value]) => ({
      element,
      value: value ?? "",
    }));
    return coreMinimalFindings(pairs, form);
  }
  return evaluate(
    bp.rules,
    messageVersionFor(bp.rules, record.location),
    partyFor(record.partyRole, record.location),
    address,
    contextFor(record.location, form),
  ).map((f) => ({
    ruleId: f.ruleId,
    severity: f.severity,
    check: f.check,
    messageKey: f.messageKey,
  }));
}

/** A rule-pack finding as stored with a Proposal (core `Finding` plus the rule's check and key). */
export interface StoredPackFinding extends Finding {
  readonly check: string;
  readonly messageKey: string;
  readonly params: Readonly<Record<string, string | number>>;
  /** The pack the finding was checked against, `<id>@<version>`. */
  readonly pack: string;
}

/**
 * "After", at structuring time: the pack's findings for a Proposal's fields in the target form.
 * Empty for core-minimal (the report adds its two checks, as in M1-07).
 */
export function packFindings(
  bp: BatchPack,
  record: { location: RecordLocation; partyRole: string; name?: string | null },
  fields: readonly { element: string; value: string }[],
  form: TargetForm,
): StoredPackFinding[] {
  if (bp.rules === null) return [];
  return evaluate(
    bp.rules,
    messageVersionFor(bp.rules, record.location),
    partyFor(record.partyRole, record.location),
    proposalAddress(fields, record.name),
    contextFor(record.location, form),
  ).map((f) => {
    const line = typeof f.params.line === "number" ? f.params.line : 0;
    const target =
      f.element !== undefined && isElement(f.element)
        ? { element: f.element, index: f.element === "AdrLine" ? line : 0 }
        : null;
    return {
      ruleId: f.ruleId,
      severity: f.severity,
      target,
      message: f.messageKey,
      check: f.check,
      messageKey: f.messageKey,
      params: f.params,
      pack: bp.ref,
    };
  });
}

/**
 * "After", at report time: the findings of a stored Proposal as the report counts them. For a rule
 * pack they are stored; for core-minimal its two checks run over the fields, plus the Proposal's own.
 */
export function proposalFindings(
  bp: BatchPack,
  stored: {
    fields: readonly { element: string; value: string }[];
    findings: readonly {
      ruleId: string;
      severity: string;
      check?: unknown;
      messageKey?: unknown;
    }[];
  },
  form: TargetForm,
): HealthFinding[] {
  const own: HealthFinding[] = stored.findings.map((f) => ({
    ruleId: f.ruleId,
    severity: f.severity === "reject" || f.severity === "strip" ? f.severity : "warn",
    check: typeof f.check === "string" ? f.check : null,
    messageKey: typeof f.messageKey === "string" ? f.messageKey : f.ruleId,
  }));
  if (bp.rules !== null) return own;
  const checks = coreMinimalFindings(stored.fields, form);
  return [...checks, ...own.filter((f) => !checks.some((c) => c.ruleId === f.ruleId))];
}

/** A record fails when it has at least one reject or strip finding. */
export const fails = (findings: readonly HealthFinding[]): boolean =>
  findings.some((f) => f.severity === "reject" || f.severity === "strip");
