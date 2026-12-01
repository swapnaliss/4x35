/**
 * `4x35-mcp`: the stdio entry point (bundled to `dist/server.js`). stdout is the MCP protocol
 * channel, so the only other stdout output is `--version` / `--help`; the startup line and any
 * error go to stderr.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { packStore } from "./packs.js";
import { createServer, SERVER_NAME } from "./server.js";

/** Replaced with the package version by `scripts/bundle.ts` (esbuild `define`). */
declare const __MCP_VERSION__: string | undefined;
const VERSION = typeof __MCP_VERSION__ === "string" ? __MCP_VERSION__ : "0.0.0-dev";

const USAGE = `${SERVER_NAME} ${VERSION}: the 4x35 MCP server (stdio).

Usage: ${SERVER_NAME}            start the server on stdin/stdout
       ${SERVER_NAME} --version  print the version
       ${SERVER_NAME} --help     print this text

Tools: list_packs, structure_address, preflight_pain001, explain_rule.
Runs locally with bundled rule packs; it opens no network connection.
`;

async function main(argv: readonly string[]): Promise<void> {
  if (argv.includes("--version")) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (argv.includes("--help")) {
    process.stdout.write(USAGE);
    return;
  }
  if (argv.length > 0) {
    process.stderr.write(`${SERVER_NAME}: unknown argument ${argv[0]}\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  const store = packStore();
  const refs = store.refs().map((r) => `${r.id}@${r.version}`);
  const server = createServer(store, VERSION);
  await server.connect(new StdioServerTransport());
  process.stderr.write(
    `${SERVER_NAME} ${VERSION}: ready on stdio, ${refs.length} bundled pack(s): ${refs.join(", ")}\n`,
  );
}

main(process.argv.slice(2)).catch((e: unknown) => {
  process.stderr.write(`${SERVER_NAME}: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
