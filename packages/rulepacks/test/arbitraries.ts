/**
 * Domain arbitraries for the rule-pack properties (.kiro/steering/specs.md): address values with
 * whitespace runs (3+), tabs and non-breaking spaces; letters from the scripts in scope (CJK,
 * Devanagari, Arabic, Cyrillic, Latin with diacritics) in NFC and NFD; lengths around every
 * element limit (15–17, 34–36, 69–71, 139–141). Never bare `fc.string()`.
 */
import {
  type EvaluationContext,
  MESSAGE_VERSIONS,
  PARTY_ROLES,
  type RuleAddress,
  STRUCTURED_ELEMENTS,
  type StructuredElement,
} from "@4x35/core";
import fc from "fast-check";

/** numRuns for every property: FC_NUM_RUNS, never below the ticket's 500. */
export const NUM_RUNS = Math.max(500, Number(process.env.FC_NUM_RUNS ?? 0) || 0);

const chars = (s: string) => fc.constantFrom(...[...s]);
const letter = fc.oneof(
  { weight: 4, arbitrary: chars("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz") },
  { weight: 3, arbitrary: chars("ÄÖÜäöüßÉÈÊéèêÇçÑñÅåØøŁłŚśŽžĞğİıŐőŰű") },
  { weight: 1, arbitrary: chars("東京都千代田区丸の内上海市浦东新区大阪府") },
  { weight: 1, arbitrary: chars("मुंबईनगरदिल्लीमार्ग") },
  { weight: 1, arbitrary: chars("شارعالملكفهدالرياض") },
  { weight: 1, arbitrary: chars("МоскваулицаТверскаяЁё") },
  { weight: 1, arbitrary: chars("0123456789") },
);
const separator = fc.constantFrom(" ", "   ", "\t", " ", "   ", ", ", "-");

export const word = fc.array(letter, { minLength: 1, maxLength: 10 }).map((a) => a.join(""));

/** A value of words and separators, in NFC or NFD. */
export const value: fc.Arbitrary<string> = fc
  .tuple(fc.array(fc.tuple(word, separator), { minLength: 0, maxLength: 4 }), word)
  .map(([parts, last]) => parts.map(([w, s]) => w + s).join("") + last)
  .chain((s) => fc.constantFrom(s.normalize("NFC"), s.normalize("NFD")));

/** A value of exactly `n` code points, n around an element limit. */
export const valueAroundLimit: fc.Arbitrary<string> = fc
  .constantFrom(15, 16, 17, 34, 35, 36, 69, 70, 71, 139, 140, 141)
  .chain((n) => fc.array(letter, { minLength: n, maxLength: n }).map((a) => a.join("")));

const anyValue = fc.oneof(
  { weight: 3, arbitrary: value },
  { weight: 2, arbitrary: valueAroundLimit },
);

const country = fc.oneof(
  fc.constantFrom("DE", "FR", "ES", "US", "JP", "IN", "RU", "AE"),
  fc.constantFrom("UK", "XX", "de", ""),
);

const fieldsArb: fc.Arbitrary<Partial<Record<StructuredElement, string>>> = fc.record(
  Object.fromEntries(
    STRUCTURED_ELEMENTS.map((e) => [e, e === "Ctry" ? country : anyValue]),
  ) as Record<StructuredElement, fc.Arbitrary<string>>,
  { requiredKeys: [] },
);

/** Shuffle an object's keys: same entries, another insertion order. */
export function shuffledKeys<T extends object>(o: T, order: readonly number[]): T {
  const entries = Object.entries(o);
  const keyed = entries.map((e, i) => ({ e, k: order[i % Math.max(order.length, 1)] ?? i }));
  keyed.sort((a, b) => a.k - b.k);
  return Object.fromEntries(keyed.map((x) => x.e)) as T;
}

/** An address whose lines sometimes repeat a structured value, sometimes not. */
export const ruleAddress: fc.Arbitrary<RuleAddress> = fieldsArb.chain((fields) => {
  const present = Object.values(fields).filter((v) => v.trim().length > 0);
  const line = present.length
    ? fc.oneof(
        anyValue,
        fc.tuple(fc.constantFrom(...present), word).map(([v, w]) => `${w} ${v}`),
        fc.constantFrom(...present),
      )
    : anyValue;
  return fc
    .tuple(fc.array(line, { maxLength: 4 }), fc.option(value, { nil: undefined }))
    .map(([adrLine, name]) => ({ fields, adrLine, ...(name === undefined ? {} : { name }) }));
});

export const party = fc.constantFrom(...PARTY_ROLES);
export const messageVersion = fc.constantFrom(...MESSAGE_VERSIONS);
export const form = fc.constantFrom("structured" as const, "hybrid" as const);

/**
 * Countries the packs' `when` conditions name (M2-08 adds SE, NO, GB, LU, CN, RS; M2-09 adds CA, SG,
 * CH for the BNP list and the EEA conditions), plus others.
 */
const contextCountry = fc.constantFrom(
  "DE",
  "FR",
  "US",
  "JP",
  "SE",
  "NO",
  "GB",
  "LU",
  "CN",
  "RS",
  "CA",
  "SG",
  "CH",
);

export const context: fc.Arbitrary<EvaluationContext> = fc.record(
  {
    serviceLevel: fc.constantFrom("URGP", "SEPA", "NURG"),
    debtorCountry: contextCountry,
    creditorCountry: contextCountry,
    currency: fc.constantFrom("EUR", "USD", "JPY"),
    // M2-09: the bank packs' conditions (agent BIC, EEA membership, creditor country lists).
    partyBic: fc.boolean(),
    debtorAgentCountry: fc.constantFrom("DE", "IT", "GB", "CH", "US", "uk"),
  },
  { requiredKeys: [] },
);

export const keyOrder = fc.array(fc.integer({ min: 0, max: 100 }), { minLength: 1, maxLength: 16 });
