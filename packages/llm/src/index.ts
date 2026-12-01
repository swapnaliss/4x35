/** Optional LLM span-labeller adapter (labels and substrings only; M2-14, ADR 0014). */
export const WORKSPACE = "@4x35/llm";

export {
  AnthropicLabeller,
  type AnthropicLabellerOptions,
  BASE_DELAY_MS,
  costUsd,
  MAX_DELAY_MS,
  type MessagesClient,
  PRICE_SOURCE,
  PRICES,
  type ProviderMessage,
  parseOutput,
  RETRIES,
  sdkClient,
  TIMEOUT_MS,
} from "./anthropic.js";
export {
  type CachedLabels,
  type CacheKey,
  cacheKey,
  type LlmCacheStore,
  memoryCache,
  readCache,
  recordHash,
  writeCache,
} from "./cache.js";
export {
  type CapReason,
  capReached,
  capsFromEnv,
  type LlmCaps,
  type LlmUsageStore,
  memoryUsage,
  type UsageRow,
  utcDay,
} from "./caps.js";
export { type LabellerConfig, labellerFromEnv, SUPPORTED_PROVIDERS } from "./config.js";
export {
  type Label,
  type LabelElement,
  type LabelInput,
  type LabelResult,
  LabelSchema,
  type LabelUsage,
  LlmElementSchema,
  LlmError,
  type LlmErrorKind,
  labellerInput,
  ModelOutputSchema,
  type SpanLabeller,
} from "./labeller.js";
export {
  buildRequest,
  type LabellerRequest,
  MAX_TOKENS,
  OUTPUT_SCHEMA,
  PROMPT_VERSION,
  SYSTEM_PROMPT,
  userMessage,
} from "./prompts/v1.js";
export {
  createLlmStage,
  type LlmStage,
  type LlmStageOptions,
  limiter,
  llmPort,
  STAGE_CONCURRENCY,
  type StageLogger,
  type StageOutcome,
  type StageRequest,
} from "./stage.js";
