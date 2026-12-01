/**
 * Provider selection at startup (M2-14). `LLM_PROVIDER` unset: no labeller, the LLM step is off
 * for every workspace. `anthropic`: needs `ANTHROPIC_API_KEY`, a priced `LLM_MODEL` and both caps.
 * Any other value, `bedrock` included (not implemented, M0-03 P-08), fails at startup.
 * Errors name keys, never values (a key is a secret; a provider value is shown only when it is a
 * plain short word).
 */
import { AnthropicLabeller, type MessagesClient, PRICES, sdkClient } from "./anthropic.js";
import { capsFromEnv, type LlmCaps } from "./caps.js";
import type { SpanLabeller } from "./labeller.js";

export const SUPPORTED_PROVIDERS = ["anthropic"] as const;

export interface LabellerConfig {
  readonly labeller: SpanLabeller;
  readonly caps: LlmCaps;
}

export function labellerFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  deps: { readonly client?: (apiKey: string) => MessagesClient } = {},
): LabellerConfig | null {
  const provider = env.LLM_PROVIDER?.trim() ?? "";
  if (provider === "") return null;
  if (provider !== "anthropic") {
    const shown = /^[a-z0-9-]{1,32}$/.test(provider) ? provider : "(an unsupported value)";
    throw new Error(
      `invalid environment: LLM_PROVIDER=${shown} is not implemented (supported: ${SUPPORTED_PROVIDERS.join(", ")})`,
    );
  }
  const missing: string[] = [];
  const apiKey = env.ANTHROPIC_API_KEY?.trim() ?? "";
  const model = env.LLM_MODEL?.trim() ?? "";
  if (apiKey === "") missing.push("ANTHROPIC_API_KEY");
  if (model === "") missing.push("LLM_MODEL");
  if (missing.length > 0) {
    throw new Error(`invalid environment: ${missing.join(", ")} not set (LLM_PROVIDER=anthropic)`);
  }
  if (!PRICES[model]) {
    throw new Error(
      `invalid environment: LLM_MODEL has no price (supported: ${Object.keys(PRICES).join(", ")})`,
    );
  }
  const caps = capsFromEnv(env);
  const client = (deps.client ?? sdkClient)(apiKey);
  return { labeller: new AnthropicLabeller({ client, model }), caps };
}
