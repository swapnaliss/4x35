// Replay helpers (M2-14): load the 50 recorded v1 fixtures and the constructed adversarial ones,
// and build a `MessagesClient` that answers from a fixture. No test calls the API.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CORE_MINIMAL, type LlmPort, runPipeline, type StructuringRecord } from "@4x35/core";
import {
  AnthropicLabeller,
  createLlmStage,
  type LlmCaps,
  llmPort,
  type MessagesClient,
  memoryCache,
  memoryUsage,
  PROMPT_VERSION,
  type ProviderMessage,
  type StageLogger,
} from "../src/index.js";

const HERE = resolve(import.meta.dirname);
export const RECORDED_DIR = join(HERE, "..", "fixtures", "v1");
const CONSTRUCTED_DIR = join(HERE, "fixtures", "constructed");

export interface FixtureInput {
  readonly lines: readonly string[];
  readonly countryHint?: string;
  readonly name?: string;
  readonly mtOptionF?: boolean;
}

export interface Fixture {
  readonly case: string;
  readonly input: FixtureInput;
  readonly request?: { readonly messages: readonly { content: string }[] } & Record<
    string,
    unknown
  >;
  readonly response: ProviderMessage;
  readonly prompt_version?: string;
  readonly cost_usd?: number;
  readonly constructed?: true;
}

function load(dir: string): Fixture[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Fixture);
}

export const recorded = (): Fixture[] => load(RECORDED_DIR);
export const constructed = (): Fixture[] => load(CONSTRUCTED_DIR);
export const fixture = (name: string): Fixture => {
  const f = [...recorded(), ...constructed()].find((x) => x.case === name);
  if (!f) throw new Error(`no fixture ${name}`);
  return f;
};

/** A client that answers every call with the fixture's response; counts calls. */
export function replayClient(f: Fixture): MessagesClient & { calls: () => number } {
  let n = 0;
  return {
    calls: () => n,
    create: async () => {
      n += 1;
      return f.response;
    },
  };
}

export const MODEL = "claude-haiku-5-5";
export const CAPS: LlmCaps = { batchTokenCap: 1_900_000, dailySpendCapUsd: 0.32 };

/** The structuring record a fixture stands for. */
export function recordOf(f: Fixture, id = `rec-${f.case}`): StructuringRecord {
  return {
    id,
    originalLines: f.input.lines,
    ...(f.input.mtOptionF ? { mtOptionF: true } : {}),
    ...(f.input.name ? { partyName: f.input.name } : {}),
  };
}

/** Runs the core pipeline for a fixture with the stage replaying it (memory cache and usage). */
export async function replayPipeline(f: Fixture, opts: { log?: StageLogger; port?: LlmPort } = {}) {
  const client = replayClient(f);
  const stage = createLlmStage({
    labeller: new AnthropicLabeller({ client, model: MODEL, sleep: async () => {} }),
    promptVersion: PROMPT_VERSION,
    cache: memoryCache(),
    usage: memoryUsage(),
    caps: CAPS,
    ...(opts.log ? { log: opts.log } : {}),
  });
  const port = opts.port ?? llmPort(stage, { batchId: null, correlationId: "test" });
  const result = await runPipeline(recordOf(f), { pack: CORE_MINIMAL, charset: null, llm: port });
  return { result, client };
}
