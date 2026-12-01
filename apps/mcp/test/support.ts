/** Test support: start the built server as a child process and talk to it through the SDK client. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export const MCP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const REPO_ROOT = join(MCP_ROOT, "..", "..");
export const SERVER = join(MCP_ROOT, "dist", "server.js");
export const PACKS = join(MCP_ROOT, "dist", "packs");
export const GOLDEN = join(MCP_ROOT, "test", "golden");

export interface Running {
  readonly client: Client;
  /** Everything the server wrote to stderr so far. */
  readonly stderr: () => string;
  readonly close: () => Promise<void>;
}

/** Start `node [--import <preload>] dist/server.js` with the repository root as its working directory. */
export async function startServer(opts: { preload?: string } = {}): Promise<Running> {
  const args = [...(opts.preload ? ["--import", opts.preload] : []), SERVER];
  const transport = new StdioClientTransport({
    command: process.execPath,
    args,
    cwd: REPO_ROOT,
    stderr: "pipe",
  });
  let err = "";
  transport.stderr?.on("data", (d: Buffer) => {
    err += d.toString("utf8");
  });
  const client = new Client({ name: "4x35-contract-test", version: "0.0.0" });
  await client.connect(transport);
  return { client, stderr: () => err, close: () => client.close() };
}
