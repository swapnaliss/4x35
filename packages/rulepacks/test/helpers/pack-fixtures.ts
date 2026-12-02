/**
 * P-PACK-1 (.kiro/specs/rule-packs/design.md, "CBPR+ generic pack"): every rule of a pack has, for
 * every message version the pack declares and every form the rule applies to, a passing and a
 * failing fixture; and evaluating the resolved pack over each fixture yields exactly the rule ids the
 * fixture expects. Shared by the bank packs (M2-08, M2-09): call `checkPackFixtures("<id>@<ver>")`.
 *
 * Fixtures: `packs/<id>/fixtures/*.json`, each `{ pack, cases: [...] }` (see `fixtureFileSchema`).
 * Every version of a pack keeps its own files there; the `pack` field, not the file name, says which
 * version a file is written for (by convention `forms.json` for 1.0.0, `forms-1.1.0.json` for 1.1.0).
 * A version's check reads only its own files, so an older version stays checkable.
 * `expect` is the exact multiset of rule ids the whole pack yields for the case, on every version.
 * `context` takes `partyBic` and `debtorAgentCountry` too (M2-09).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type EvaluationContext,
  evaluate,
  formOf,
  MESSAGE_VERSIONS,
  type MessageVersion,
  PARTY_ROLES,
  RULE_FORMS,
  type RuleAddress,
  type RuleForm,
  STRUCTURED_ELEMENTS,
} from "@4x35/core";
import { z } from "zod";
import { loadPack, PACKS_DIR, parseRef, type ResolvedPack, refString } from "../../src/index.js";

const fixtureCaseSchema = z.strictObject({
  /** Unique within the pack, e.g. `country-in-town.fail.france`. */
  id: z.string().min(1),
  /** The rule this case is a passing or failing example of. */
  rule: z.string().min(1),
  /** Default: every version the pack declares. */
  versions: z.array(z.enum(MESSAGE_VERSIONS)).min(1).optional(),
  party: z.enum(PARTY_ROLES),
  /** Sets `context.form`; when absent the form is derived from the address (`formOf`). */
  form: z.enum(RULE_FORMS).optional(),
  context: z
    .strictObject({
      serviceLevel: z.string().min(1).optional(),
      debtorCountry: z.string().min(1).optional(),
      creditorCountry: z.string().min(1).optional(),
      currency: z.string().min(1).optional(),
      partyBic: z.boolean().optional(),
      debtorAgentCountry: z.string().min(1).optional(),
    })
    .optional(),
  address: z.strictObject({
    name: z.string().optional(),
    fields: z.partialRecord(z.enum(STRUCTURED_ELEMENTS), z.string()),
    adrLine: z.array(z.string()),
  }),
  expect: z.array(z.string().min(1)),
});

export const fixtureFileSchema = z.strictObject({
  /** `<id>@<version>` of the pack the cases are written for. */
  pack: z.string().min(1),
  cases: z.array(fixtureCaseSchema).min(1),
});

export type FixtureCase = z.infer<typeof fixtureCaseSchema>;

export interface LoadedCase extends FixtureCase {
  readonly file: string;
}

/** Every fixture case of a pack, validated: shape, pack identity, unique ids, known rule ids. */
export function loadFixtures(pack: ResolvedPack, packsDir: string = PACKS_DIR): LoadedCase[] {
  const dir = join(packsDir, pack.id, "fixtures");
  if (!existsSync(dir)) throw new Error(`${refString(pack)}: no fixtures directory ${dir}`);
  const ruleIds = new Set(pack.rules.map((r) => r.id));
  const seen = new Set<string>();
  const out: LoadedCase[] = [];
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    const parsed = fixtureFileSchema.safeParse(JSON.parse(readFileSync(join(dir, file), "utf8")));
    if (!parsed.success) {
      throw new Error(`${file}: ${parsed.error.issues[0]?.path.join(".")}: invalid fixture`);
    }
    if (parsed.data.pack !== refString(pack)) {
      // Another version of the same pack: its own check reads this file. Any other pack is an error.
      if (parsed.data.pack.startsWith(`${pack.id}@`)) continue;
      throw new Error(`${file}: written for ${parsed.data.pack}, not ${refString(pack)}`);
    }
    for (const c of parsed.data.cases) {
      if (seen.has(c.id)) throw new Error(`${file}: duplicate case id ${c.id}`);
      seen.add(c.id);
      for (const id of [c.rule, ...c.expect]) {
        if (!ruleIds.has(id)) throw new Error(`${file}: case ${c.id} names unknown rule ${id}`);
      }
      out.push({ ...c, file });
    }
  }
  if (out.length === 0) throw new Error(`${refString(pack)}: no fixture file is written for it`);
  return out;
}

export function caseAddress(c: FixtureCase): RuleAddress {
  return {
    ...(c.address.name === undefined ? {} : { name: c.address.name }),
    fields: c.address.fields,
    adrLine: c.address.adrLine,
  };
}

export function caseContext(c: FixtureCase): EvaluationContext {
  const ctx: { -readonly [K in keyof EvaluationContext]: EvaluationContext[K] } = {};
  if (c.form !== undefined) ctx.form = c.form;
  const x = c.context;
  if (x?.serviceLevel !== undefined) ctx.serviceLevel = x.serviceLevel;
  if (x?.debtorCountry !== undefined) ctx.debtorCountry = x.debtorCountry;
  if (x?.creditorCountry !== undefined) ctx.creditorCountry = x.creditorCountry;
  if (x?.currency !== undefined) ctx.currency = x.currency;
  if (x?.partyBic !== undefined) ctx.partyBic = x.partyBic;
  if (x?.debtorAgentCountry !== undefined) ctx.debtorAgentCountry = x.debtorAgentCountry;
  return ctx;
}

export function caseVersions(pack: ResolvedPack, c: FixtureCase): MessageVersion[] {
  const declared = MESSAGE_VERSIONS.filter((v) => pack.messageVersions[v] !== undefined);
  return c.versions === undefined ? declared : c.versions.filter((v) => declared.includes(v));
}

/** The rule ids the pack yields for one case on one version, sorted (a multiset). */
export function ruleIdsFor(
  pack: ResolvedPack,
  c: FixtureCase,
  version: MessageVersion,
  extra: Partial<EvaluationContext> = {},
): string[] {
  return evaluate(pack, version, c.party, caseAddress(c), { ...caseContext(c), ...extra })
    .map((f) => f.ruleId)
    .sort();
}

export interface FixtureMismatch {
  readonly caseId: string;
  readonly file: string;
  readonly version: MessageVersion;
  readonly expected: readonly string[];
  readonly actual: readonly string[];
}

export interface CoverageGap {
  readonly rule: string;
  readonly version: MessageVersion;
  readonly form: RuleForm;
  readonly missing: "pass" | "fail";
}

export interface FixtureReport {
  readonly label: string;
  readonly cases: number;
  readonly evaluations: number;
  readonly mismatches: readonly FixtureMismatch[];
  readonly gaps: readonly CoverageGap[];
}

export interface CheckOptions {
  /** Evaluate this pack instead of loading `ref` (planted-bug tests pass a modified copy). */
  readonly pack?: ResolvedPack;
  /** `own` (default): cover only the rules the pack itself defines; ancestors cover theirs. */
  readonly cover?: "own" | "all";
  readonly packsDir?: string;
}

/**
 * The forms a rule must be shown passing and failing in, for one version: its `when.form`, else the
 * forms the pack declares for that version.
 */
export function formsFor(pack: ResolvedPack, ruleId: string, version: MessageVersion): RuleForm[] {
  const rule = pack.rules.find((r) => r.id === ruleId);
  const declared = pack.messageVersions[version]?.forms ?? [];
  return [...(rule?.when?.form ?? declared)];
}

/** P-PACK-1 over a pack's fixtures. Clean when `mismatches` and `gaps` are both empty. */
export function checkPackFixtures(ref: string, options: CheckOptions = {}): FixtureReport {
  const loaded = loadPack(parseRef(ref), options.packsDir);
  const pack = options.pack ?? loaded;
  const cases = loadFixtures(loaded, options.packsDir);
  const mismatches: FixtureMismatch[] = [];
  /** `${rule}|${version}|${form}|pass|fail` keys seen. */
  const seen = new Set<string>();
  let evaluations = 0;

  for (const c of cases) {
    const form = c.form ?? formOf(caseAddress(c));
    const expected = [...c.expect].sort();
    for (const version of caseVersions(pack, c)) {
      evaluations++;
      const actual = ruleIdsFor(pack, c, version);
      if (actual.join("\n") !== expected.join("\n")) {
        mismatches.push({ caseId: c.id, file: c.file, version, expected, actual });
        continue;
      }
      if (!actual.includes(c.rule)) seen.add(`${c.rule}|${version}|${form}|pass`);
      for (const id of new Set(actual)) seen.add(`${id}|${version}|${form}|fail`);
    }
  }

  const origin = refString(pack);
  const rules = pack.rules.filter((r) => options.cover === "all" || r.origin === origin);
  const gaps: CoverageGap[] = [];
  for (const r of rules) {
    for (const version of MESSAGE_VERSIONS.filter((v) => pack.messageVersions[v] !== undefined)) {
      for (const form of formsFor(pack, r.id, version)) {
        for (const missing of ["pass", "fail"] as const) {
          if (!seen.has(`${r.id}|${version}|${form}|${missing}`)) {
            gaps.push({ rule: r.id, version, form, missing });
          }
        }
      }
    }
  }
  return {
    label: `checked against ${refString(pack)}`,
    cases: cases.length,
    evaluations,
    mismatches,
    gaps,
  };
}
