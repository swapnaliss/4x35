/**
 * The eval's network guard (M2-25 AC 5, `.kiro/specs/evals/`). The eval replays recorded responses
 * only, so it must never reach a provider: before the pipeline loads, the API key is removed from the
 * process environment and every outbound socket (`net.Socket#connect`, which `net.connect`,
 * `tls.connect`, `http` and undici all go through) and `fetch` throw. Each attempt is counted; the
 * gate fails when the count is above 0.
 */
import net from "node:net";

export interface NetworkGuard {
  /** Outbound connection attempts refused since the guard was installed. */
  readonly attempts: () => number;
  /** Puts the original functions back (tests only; the CLI never restores). */
  readonly restore: () => void;
}

export class NetworkDisabledError extends Error {
  constructor(what: string) {
    super(`network disabled in the eval: ${what} refused`);
    this.name = "NetworkDisabledError";
  }
}

/** The environment variables that would let a provider SDK authenticate. */
export const PROVIDER_KEYS = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"] as const;

export function installNetworkGuard(env: NodeJS.ProcessEnv = process.env): NetworkGuard {
  for (const k of PROVIDER_KEYS) delete env[k];
  let attempts = 0;
  const originalConnect = net.Socket.prototype.connect;
  const originalFetch = globalThis.fetch;
  net.Socket.prototype.connect = function refuse(this: net.Socket): net.Socket {
    attempts += 1;
    throw new NetworkDisabledError("socket connect");
  } as typeof net.Socket.prototype.connect;
  globalThis.fetch = (async () => {
    attempts += 1;
    throw new NetworkDisabledError("fetch");
  }) as typeof fetch;
  return {
    attempts: () => attempts,
    restore: () => {
      net.Socket.prototype.connect = originalConnect;
      globalThis.fetch = originalFetch;
    },
  };
}
