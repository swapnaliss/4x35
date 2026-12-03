/**
 * The 4x35 MCP server (M3-02, ADR 0019): four deterministic tools over `packages/core`,
 * `packages/formats` and the rule packs bundled into `dist/packs/`. It runs locally over stdio, opens
 * no network socket and needs no token: no data leaves the machine.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { PackStore } from "./packs.js";
import { ToolError } from "./tools/errors.js";
import { explainRuleTool } from "./tools/explain-rule.js";
import { listPacksTool } from "./tools/list-packs.js";
import { preflightPain001Tool } from "./tools/preflight-pain001.js";
import {
  ExplainRuleInput,
  ExplainRuleOutput,
  ListPacksInput,
  ListPacksOutput,
  PreflightInput,
  PreflightOutput,
  StructureAddressInput,
  StructureAddressOutput,
} from "./tools/schemas.js";
import { structureAddressTool } from "./tools/structure-address.js";

export const SERVER_NAME = "4x35-mcp";

/** A result as both text (JSON) and `structuredContent`; a `ToolError` as `{error: {code, message}}`. */
async function respond(run: () => unknown): Promise<CallToolResult> {
  try {
    const out = (await run()) as Record<string, unknown>;
    return { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out };
  } catch (e) {
    // An unexpected throw reports its class name only, never a message that could quote input.
    const error =
      e instanceof ToolError
        ? { error: { code: e.code, message: e.message } }
        : { error: { code: "internal.error", message: e instanceof Error ? e.name : "Error" } };
    // No `structuredContent` on an error: the client validates it against the success schema.
    return { content: [{ type: "text", text: JSON.stringify(error) }], isError: true };
  }
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;

export function createServer(store: PackStore, version: string): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version });

  server.registerTool(
    "list_packs",
    {
      title: "List rule packs",
      description:
        "One version of each rule pack bundled with this server (the latest, unless an older one is pinned as the offered version): id, version, sources (URL and retrieved date), effective_from and the pain.001 message versions and forms it allows. Any other bundled version is not listed but still resolves when a tool names it as <id>@<version>.",
      inputSchema: ListPacksInput,
      outputSchema: ListPacksOutput,
      annotations: READ_ONLY,
    },
    () => respond(() => listPacksTool(store)),
  );

  server.registerTool(
    "structure_address",
    {
      title: "Structure a free-text address",
      description:
        "Turn 1-4 free-text address lines into ISO 20022 structured or hybrid address elements for a pain.001 version. Every value carries its provenance (a span of the input or a recorded transform); a value the lines do not support stays empty and becomes a finding. Over-length values are findings, never truncated. Deterministic: no model, no dataset, no network. The result says which pack it was checked against.",
      inputSchema: StructureAddressInput,
      outputSchema: StructureAddressOutput,
      annotations: READ_ONLY,
    },
    (args) => respond(() => structureAddressTool(args, store)),
  );

  server.registerTool(
    "preflight_pain001",
    {
      title: "Pre-flight a pain.001 file",
      description:
        "Check every party address in a local pain.001 file (.03, .09 or .12) against a bundled rule pack, per transaction. Reads the file only (never writes it) and refuses a file with a DOCTYPE. The result says which pack it was checked against.",
      inputSchema: PreflightInput,
      outputSchema: PreflightOutput,
      annotations: READ_ONLY,
    },
    (args) => respond(() => preflightPain001Tool(args, store)),
  );

  server.registerTool(
    "explain_rule",
    {
      title: "Explain a pack rule",
      description:
        "A pack rule in our own words: what it checks, its severity and parties, and the public source it cites (URL and retrieved date).",
      inputSchema: ExplainRuleInput,
      outputSchema: ExplainRuleOutput,
      annotations: READ_ONLY,
    },
    (args) => respond(() => explainRuleTool(args, store)),
  );

  return server;
}
