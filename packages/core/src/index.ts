/**
 * Pure domain: structuring, rules, provenance. No I/O (architecture rule): this package imports
 * no Node built-in and no I/O library, which `test/purity.test.ts` enforces.
 */
export const WORKSPACE = "@4x35/core";

export * from "./attribution/sources.js";
export * from "./elements.js";
export * from "./entities/index.js";
export * from "./export/audit-report.js";
export {
  csvLine,
  ESCAPE_MARK,
  escapeCell,
  FORMULA_PREFIXES,
  quoteCsv,
  unescapeCell,
} from "./export/escape-cell.js";
export * from "./export/master-list.js";
export * from "./export/payment-file.js";
export * from "./identity/scopes.js";
export * from "./ingest/guard.js";
export { CHUNK_SIZE, chunk } from "./jobs/chunk.js";
export { type JsonValue, stableStringify } from "./json.js";
export * from "./linking/index.js";
export * from "./preflight/index.js";
export {
  buildProposal,
  type Candidate,
  type Finding,
  type FindingSeverity,
  LENGTH_EXCEEDED,
  type PackRef,
  type Proposal,
  type ProposalField,
  type ProposalRecordInput,
  proposalToJson,
  type RejectedCandidate,
} from "./proposal.js";
export {
  type DatasetProvenance,
  type ElementRef,
  type ExternalProvenance,
  type Field,
  type HumanProvenance,
  type InferredProvenance,
  isAutoApprovable,
  nfc,
  PROVENANCE_KINDS,
  type ProposeFieldResult,
  type Provenance,
  type ProvenanceKind,
  proposeField,
  REJECTION_REASONS,
  type RejectionReason,
  recordInput,
  type Span,
  type SpanProvenance,
  type TransformProvenance,
} from "./provenance.js";
export * from "./retention/cascade.js";
export * from "./retention/eligible.js";
export * from "./review/decide.js";
export {
  type CheckFinding,
  CORE_MINIMAL,
  CORE_MINIMAL_CHECKS,
  CORE_MINIMAL_REF,
  type CoreMinimalCheckId,
  checkCoreMinimal,
  type RuleCheck,
  type TargetForm,
} from "./rules/core-minimal.js";
export * from "./rules/index.js";
export * from "./state/batch.js";
export { IllegalTransition, type Machine, type MachineName } from "./state/machine.js";
export * from "./state/record.js";
export {
  CHROMIUM_I18N_ID,
  CHROMIUM_I18N_RETRIEVED,
  CHROMIUM_KEYS,
  type ChromiumCountry,
  type CountryFormat,
  chromiumRecord,
  countryFormat,
} from "./structuring/chromium.js";
export {
  CLASSIFIED_STATES,
  type ClassifiableProposal,
  type Classification,
  type ClassifiedState,
  type ClassifyEvidence,
  type ClassifyInput,
  type ClassifyPack,
  CORE_MINIMAL_CLASSIFY_PACK,
  classify,
  type FieldAssessment,
  fieldValidators,
  INFORMATIONAL_FINDINGS,
  mandatoryElements,
  REASON_CODES,
  type ReasonCode,
  RISK_TIER,
  riskOf,
  type SourceElement,
  sourcePassesPack,
  splitValidators,
  unconsumedInput,
  VALIDATOR_IDS,
  type ValidatorId,
  type ValidatorResult,
  validatorsAgree,
} from "./structuring/classify.js";
export {
  CONFIDENCE_TABLE,
  CONFIDENCE_TABLE_VERSION,
  type ConfidenceRow,
  type ConfidenceTable,
  confidenceRow,
  DEFAULT_AUTO_APPROVE_THRESHOLD,
  FIELD_ORIGINS,
  type FieldOrigin,
  resolveThreshold,
} from "./structuring/confidence-table.js";
export {
  COUNTRIES,
  COUNTRY_LIST_ID,
  type CountryEntry,
  countryByAlpha2,
  countryByAlpha3,
  countryByName,
} from "./structuring/countries.js";
export {
  COUNTRY_CONFLICT,
  COUNTRY_UNKNOWN,
  type CountryDetection,
  type CountryInput,
  type CountryOutcome,
  type CountrySignal,
  type CountrySignalSource,
  detectCountry,
  lineBounds,
  POSTCODE_SHAPE_RULE,
} from "./structuring/country.js";
export {
  type CoverageRule,
  DATASET_AMBIGUOUS,
  DATASET_NO_MATCH,
  DATASET_PARTIAL_COVERAGE,
  DATASETS_OFF,
  type DatasetHits,
  type DatasetKeys,
  type DatasetLookup,
  datasetKeys,
  datasetPort,
  exactForm,
  foldedForm,
  GEONAMES_DATASET,
  type GeonamesPlace,
  isPlaceholderTown,
  JAPAN_POST_DATASET,
  type JpPostRecord,
  PARTIAL_COVERAGE,
  postcodeKey,
  resolveDatasetCandidates,
  townBase,
  townBaseRoman,
} from "./structuring/datasets.js";
export {
  isLlmElement,
  LLM_ELEMENTS,
  LLM_SUBSTRING_NOT_UNIQUE,
  LLM_UNAVAILABLE,
  LLM_UNAVAILABLE_REASONS,
  type LlmElement,
  type LlmLabel,
  type LlmUnavailableReason,
  type Located,
  llmUnavailableFinding,
  locateLabels,
  occurrences,
  unmaskedOccurrences,
} from "./structuring/locate.js";
export { ASIA_MIDEAST_BRAZIL_PARSERS } from "./structuring/parsers/asia-mideast-brazil/index.js";
export { EUROPE_US_PARSERS } from "./structuring/parsers/europe-us/index.js";
export { PARSERS, parsersFor } from "./structuring/parsers/registry.js";
export type { Parser, ParserInput, ParserLine } from "./structuring/parsers/types.js";
export {
  CHARSET_NO_TRANSFORM,
  type DatasetOutcome,
  type DatasetPort,
  type DatasetRequest,
  type LlmOutcome,
  type LlmPort,
  type LlmRequest,
  llmInput,
  llmMissing,
  missingRequired,
  NO_DATASET,
  NO_LLM,
  type PipelineContext,
  type PipelineResult,
  parserLines,
  runPipeline,
  type StructuringRecord,
  transliterate,
} from "./structuring/pipeline.js";
export {
  type AliasKind,
  aliasKey,
  alpha3Of,
  COUNTRY_ALIASES,
  countryAlias,
  countryAliasTable,
  resolveCountry,
} from "./transforms/country-alias.js";
export { CYRILLIC, decodeIso9, encodeIso9, ISO9_LETTERS } from "./transforms/iso9-cyrillic.js";
export { latinAscii } from "./transforms/latin-ascii.js";
export {
  CEPT_PREFIXES,
  POSTCODE_FORMAT_COUNTRIES,
  postcodeFormatter,
} from "./transforms/postcode-format.js";
export * from "./transforms.js";
