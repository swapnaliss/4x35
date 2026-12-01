/**
 * The Anthropic span labeller (M2-14, ADR 0014), through `@anthropic-ai/sdk` 1.9.0 and the
 * structured-output mechanism M0-03 recorded: `messages.create` with `output_config.format`
 * (`json_schema`) and thinking disabled; the output is one text block holding the JSON.
 *
 * Circuit breakers (architecture §10): a 20 s timeout per attempt (our own AbortController, so a
 * fake clock can drive it) and 2 retries with full-jitter exponential backoff on a timeout, a
 * connection error and HTTP 408/409/429/5xx. The SDK's own retries are off (`maxRetries: 0`). A
 * response that is not the schema is never retried: it is an `invalid_response`.
 *
 * Errors carry fixed text and a status code only: never the provider's message (it can echo the
 * request) and never address content.
 */
import Anthropic from "@anthropic-ai/sdk";
import {
  type Label,
  type LabelInput,
  type LabelResult,
  type LabelUsage,
  LlmError,
  ModelOutputSchema,
  type SpanLabeller,
} from "./labeller.js";
import { buildRequest, type LabellerRequest } from "./prompts/v1.js";

export const TIMEOUT_MS = 20_000;
export const RETRIES = 2;
export const BASE_DELAY_MS = 500;
export const MAX_DELAY_MS = 4_000;

/** USD per million tokens, Anthropic first-party API (the M0-03 reading, 2026-11-24). */
export const PRICES: Readonly<Record<string, { readonly input: number; readonly output: number }>> =
  Object.freeze({
    "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  });
export const PRICE_SOURCE =
  "https://platform.claude.com/docs/en/about-claude/pricing, read 2026-11-24";

export function costUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = PRICES[model];
  if (!p) throw new Error(`no price for model ${model}`);
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
}

/** The part of a Messages API response the labeller reads. */
export interface ProviderMessage {
  readonly content: readonly { readonly type: string; readonly text?: string }[];
  readonly stop_reason?: string | null;
  readonly usage: { readonly input_tokens: number; readonly output_tokens: number };
}

/** The one SDK call the labeller makes; tests pass a fake that replays a recorded response. */
export interface MessagesClient {
  create(body: LabellerRequest, options: { signal: AbortSignal }): Promise<ProviderMessage>;
}

export interface AnthropicLabellerOptions {
  readonly client: MessagesClient;
  readonly model: string;
  readonly timeoutMs?: number;
  readonly retries?: number;
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  /** Waits between attempts. Default `setTimeout`, so vitest fake timers drive it. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** In [0, 1): the jitter. Default `Math.random`. */
  readonly random?: () => number;
  /** Milliseconds, for latency. Default `Date.now`. */
  readonly now?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Status of an SDK `APIError`, or undefined (connection failure, abort, anything else). */
function statusOf(err: unknown): number | undefined {
  const s =
    typeof err === "object" && err !== null ? (err as { status?: unknown }).status : undefined;
  return typeof s === "number" ? s : undefined;
}

function isConnectionError(err: unknown): boolean {
  return (
    err instanceof Anthropic.APIConnectionError ||
    (typeof err === "object" &&
      err !== null &&
      (err as { name?: unknown }).name === "APIConnectionError")
  );
}

const RETRY_STATUS = (s: number) => s === 408 || s === 409 || s === 429 || s >= 500;

/** Parses the model output into labels, or throws `invalid_response` (with the billed usage). */
export function parseOutput(message: ProviderMessage, usage: LabelUsage): Label[] {
  const text = message.content.find((b) => b.type === "text")?.text;
  if (message.stop_reason === "max_tokens" || typeof text !== "string") {
    throw new LlmError("invalid_response", "the model output is missing or was cut off", usage);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new LlmError("invalid_response", "the model output is not JSON", usage);
  }
  const parsed = ModelOutputSchema.safeParse(json);
  if (!parsed.success) {
    throw new LlmError("invalid_response", "the model output does not match the schema", usage);
  }
  return parsed.data.fields.map((f) => ({ element: f.label, substring: f.substring }));
}

export class AnthropicLabeller implements SpanLabeller {
  readonly model: string;
  private readonly o: Required<Omit<AnthropicLabellerOptions, "client" | "model">> & {
    client: MessagesClient;
  };

  constructor(options: AnthropicLabellerOptions) {
    if (!PRICES[options.model]) throw new Error(`no price for model ${options.model}`);
    this.model = options.model;
    this.o = {
      client: options.client,
      timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
      retries: options.retries ?? RETRIES,
      baseDelayMs: options.baseDelayMs ?? BASE_DELAY_MS,
      maxDelayMs: options.maxDelayMs ?? MAX_DELAY_MS,
      sleep: options.sleep ?? defaultSleep,
      random: options.random ?? Math.random,
      now: options.now ?? Date.now,
    };
  }

  async label(input: LabelInput): Promise<LabelResult> {
    const body = buildRequest(input, this.model);
    const started = this.o.now();
    for (let attempt = 0; ; attempt += 1) {
      let failure: LlmError;
      try {
        const message = await this.attempt(body);
        const usage: LabelUsage = {
          inputTokens: message.usage.input_tokens,
          outputTokens: message.usage.output_tokens,
          costUsd: costUsd(this.model, message.usage.input_tokens, message.usage.output_tokens),
          latencyMs: Math.max(0, this.o.now() - started),
        };
        return { labels: parseOutput(message, usage), usage };
      } catch (err) {
        if (err instanceof LlmError) {
          if (err.kind === "invalid_response") throw err;
          failure = err;
        } else {
          const status = statusOf(err);
          if (status !== undefined && !RETRY_STATUS(status)) {
            throw new LlmError("provider_error", `provider answered HTTP ${status}`);
          }
          if (status === undefined && !isConnectionError(err)) {
            throw new LlmError("provider_error", "provider call failed");
          }
          failure = new LlmError(
            "provider_error",
            status === undefined
              ? "provider connection failed"
              : `provider answered HTTP ${status}`,
          );
        }
      }
      if (attempt >= this.o.retries) throw failure;
      // Full jitter: a wait in [0, min(max, base·2^attempt)).
      const cap = Math.min(this.o.maxDelayMs, this.o.baseDelayMs * 2 ** attempt);
      await this.o.sleep(Math.floor(this.o.random() * cap));
    }
  }

  /** One attempt, aborted after `timeoutMs`. */
  private async attempt(body: LabellerRequest): Promise<ProviderMessage> {
    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new LlmError("timeout", `no response within ${this.o.timeoutMs} ms`));
      }, this.o.timeoutMs);
    });
    try {
      return await Promise.race([
        this.o.client.create(body, { signal: controller.signal }),
        timeout,
      ]);
    } catch (err) {
      if (timedOut) throw new LlmError("timeout", `no response within ${this.o.timeoutMs} ms`);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** The SDK client as a `MessagesClient`: SDK retries off, our timeout and retries apply. */
export function sdkClient(apiKey: string): MessagesClient {
  const client = new Anthropic({ apiKey, maxRetries: 0, timeout: TIMEOUT_MS + 5_000 });
  return {
    create: (body, { signal }) => client.messages.create(body, { signal }),
  };
}
