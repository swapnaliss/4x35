/**
 * P-PACK-2 (.kiro/specs/rule-packs/design.md, "CBPR+ generic pack"): a pack that `extends` another
 * yields the parent's findings minus the rules it overrides, plus its own rules' findings, checked
 * with fast-check over generated addresses, versions, parties and contexts. Shared by the bank packs
 * (M2-08, M2-09): `checkInheritance("<child id>@<ver>")`.
 *
 * The expected side does not use the resolver it checks: it evaluates each parent rule and each of
 * the child's own rules (read from the child's JSON) as a one-rule pack, under the child's charset
 * and message versions (the child's metadata wins), and compares multisets of findings.
 */
import {
  type EvaluablePack,
  type EvaluationContext,
  evaluate,
  MESSAGE_VERSIONS,
  type MessageVersion,
  type PartyRole,
  type ResolvedRule,
  RULE_FORMS,
  type RuleAddress,
  type RuleFinding,
} from "@4x35/core";
import fc from "fast-check";
import {
  fileReader,
  loadPack,
  PACKS_DIR,
  type PackReader,
  type PackRef,
  parsePack,
  parseRef,
  type ResolvedPack,
  refString,
  resolvePack,
} from "../../src/index.js";
import { context, NUM_RUNS, party, ruleAddress } from "../arbitraries.js";

/** Resolves a pack from a reader; the real one is `resolvePack` (planted-bug tests pass another). */
export type Resolver = (ref: PackRef, read: PackReader) => ResolvedPack;

const key = (f: RuleFinding) => JSON.stringify(f, Object.keys(f).sort());
const multiset = (fs: readonly RuleFinding[]) => fs.map(key).sort();

function onePack(base: EvaluablePack, rule: ResolvedRule): EvaluablePack {
  return { ...base, rules: [rule] };
}

/** The child's own rules, as written in its file (not through the resolver). */
export function ownRules(childRef: string, packsDir: string = PACKS_DIR): ResolvedRule[] {
  const ref = parseRef(childRef);
  const pack = parsePack(fileReader(packsDir)(ref), childRef);
  return pack.rules.map((r) => ({
    id: r.id,
    check: r.check,
    params: r.params,
    parties: r.parties,
    ...(r.when === undefined ? {} : { when: r.when }),
    severity: r.severity,
    sourceRef: r.sourceRef,
    note: r.note,
    origin: childRef,
  }));
}

export interface InheritanceCase {
  readonly version: MessageVersion;
  readonly party: PartyRole;
  readonly address: RuleAddress;
  readonly context: EvaluationContext;
}

/** Expected child findings: parent's (minus overridden ids) plus the child's own, as multisets. */
export function expectedFindings(
  parent: ResolvedPack,
  own: readonly ResolvedRule[],
  child: EvaluablePack,
  c: InheritanceCase,
): string[] {
  const overridden = new Set(own.map((r) => r.id));
  const kept = parent.rules.filter((r) => !overridden.has(r.id));
  const run = (r: ResolvedRule) =>
    evaluate(onePack(child, r), c.version, c.party, c.address, c.context);
  return multiset([...kept.flatMap(run), ...own.flatMap(run)]);
}

export interface InheritanceOptions {
  readonly resolve?: Resolver;
  readonly numRuns?: number;
  readonly seed?: number;
  readonly packsDir?: string;
}

/**
 * fast-check P-PACK-2 for `childRef`. Throws (fc.assert) with the seed and counterexample when the
 * resolved child differs from parent-minus-overrides-plus-own.
 */
export function checkInheritance(childRef: string, options: InheritanceOptions = {}): void {
  const packsDir = options.packsDir ?? PACKS_DIR;
  const resolve = options.resolve ?? resolvePack;
  const child = resolve(parseRef(childRef), fileReader(packsDir));
  if (child.extends === undefined) throw new Error(`${childRef} does not extend a pack`);
  const parent = loadPack(child.extends, packsDir);
  const own = ownRules(childRef, packsDir);
  const versions = MESSAGE_VERSIONS.filter((v) => child.messageVersions[v] !== undefined);
  if (versions.length === 0) throw new Error(`${refString(child)} declares no version`);

  const caseArb: fc.Arbitrary<InheritanceCase> = fc.record({
    version: fc.constantFrom(...versions),
    party,
    address: ruleAddress,
    context: fc
      .tuple(context, fc.option(fc.constantFrom(...RULE_FORMS), { nil: undefined }))
      .map(([ctx, form]) => (form === undefined ? ctx : { ...ctx, form })),
  });

  fc.assert(
    fc.property(caseArb, (c) => {
      const actual = multiset(evaluate(child, c.version, c.party, c.address, c.context));
      const expected = expectedFindings(parent, own, child, c);
      return actual.join("\n") === expected.join("\n");
    }),
    {
      numRuns: options.numRuns ?? NUM_RUNS,
      ...(options.seed === undefined ? {} : { seed: options.seed }),
    },
  );
}
