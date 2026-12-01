/**
 * M3-03: the power's structure, its start command, P-PWR-1 and the repository's own MCP settings.
 *
 * The SDK client is the one apps/mcp declares (1.32.2); the power declares no dependencies.
 * The servers run as child processes started with the exact `command` and `args` of the config
 * under test.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from "@modelcontextprotocol/sdk/client/stdio.js";
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import {
  MCP_SCHEMA,
  mcpConfigProblems,
  mcpServerProblems,
  validatePower,
} from "../scripts/validate.ts";

const POWER = fileURLToPath(new URL("..", import.meta.url));
const REPO = join(POWER, "..", "..");
const VALIDATE = join(POWER, "scripts", "validate.ts");
const NO_SOCKET = join(POWER, "test", "no-socket.mjs");
const DEMO_PAIN001 = join(REPO, "data", "demo", "payroll.pain.001.001.09.xml");
/** The four M3-02 tools (apps/mcp/test/golden/tools-list.json). */
const M3_02_TOOLS = ["explain_rule", "list_packs", "preflight_pain001", "structure_address"];

const temps: string[] = [];
const tempDir = (tag: string) => {
  const d = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), `power-${tag}-`));
  temps.push(d);
  return d;
};
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

/** A clean copy of the power directory, as Kiro makes one at install time. */
function copyPower(): string {
  const dir = join(tempDir("copy"), "4x35");
  cpSync(POWER, dir, {
    recursive: true,
    filter: (src) => !relative(POWER, src).split(/[\\/]/).includes("node_modules"),
  });
  return dir;
}

interface ServerEntry {
  command: string;
  args: string[];
}
const readConfig = (file: string) => JSON.parse(readFileSync(file, "utf8")) as unknown;
function serverOf(file: string): ServerEntry {
  const cfg = readConfig(file) as { mcpServers: Record<string, ServerEntry> };
  const entry = cfg.mcpServers["4x35"];
  if (!entry) throw new Error(`${file}: no "4x35" server`);
  return entry;
}

/** Start `command args` exactly as the config says, with `cwd`, and connect the SDK client. */
async function connect(entry: ServerEntry, cwd: string, env: Record<string, string> = {}) {
  const transport = new StdioClientTransport({
    command: entry.command,
    args: entry.args,
    cwd,
    env: { ...getDefaultEnvironment(), ...env },
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (d: Buffer) => {
    stderr += d.toString("utf8");
  });
  const client = new Client({ name: "4x35-power-test", version: "0.0.0" });
  await client.connect(transport);
  return { client, stderr: () => stderr };
}

describe("AC 1: npm run validate", () => {
  it("accepts the power", () => {
    expect(validatePower(POWER)).toEqual([]);
    const r = spawnSync(process.execPath, [VALIDATE], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
  });

  it("refuses a copy whose plugin.json lost its name, and other broken copies", () => {
    const dir = copyPower();
    const plugin = JSON.parse(readFileSync(join(dir, "plugin.json"), "utf8")) as Record<
      string,
      unknown
    >;
    delete plugin.name;
    writeFileSync(join(dir, "plugin.json"), JSON.stringify(plugin));
    const r = spawnSync(process.execPath, [VALIDATE, "--dir", dir], { encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("plugin.json: name is missing");

    const noSkill = copyPower();
    rmSync(join(noSkill, "skills", "explain-rule"), { recursive: true });
    expect(validatePower(noSkill)).toContain("skills/explain-rule/SKILL.md: missing");

    const noServer = copyPower();
    rmSync(join(noServer, "server"), { recursive: true });
    expect(validatePower(noServer).join("\n")).toMatch(/server\/server\.js" does not exist/);

    const noSchema = copyPower();
    const mcp = JSON.parse(readFileSync(join(noSchema, "mcp.json"), "utf8")) as Record<
      string,
      unknown
    >;
    delete mcp.$schema;
    writeFileSync(join(noSchema, "mcp.json"), JSON.stringify(mcp));
    expect(validatePower(noSchema).join("\n")).toMatch(/Kiro starts no server without it/);

    const badSkill = copyPower();
    const skill = join(badSkill, "skills", "structure-address", "SKILL.md");
    writeFileSync(skill, readFileSync(skill, "utf8").replace(/^name: .*$/m, "name: other"));
    expect(validatePower(badSkill)).toContain(
      'skills/structure-address/SKILL.md: name must be "structure-address"',
    );
  });
});

describe("AC 2: the exact mcp.json command, from a clean temp copy", () => {
  it("answers tools/list with the four M3-02 tools", async () => {
    const dir = copyPower();
    const { client } = await connect(serverOf(join(dir, "mcp.json")), dir);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(M3_02_TOOLS);
    } finally {
      await client.close();
    }
  });

  it("starts without the power's package.json too (BL-01 7311504602)", async () => {
    const dir = copyPower();
    rmSync(join(dir, "package.json"));
    const { client } = await connect(serverOf(join(dir, "mcp.json")), dir);
    try {
      const r = await client.callTool({
        name: "preflight_pain001",
        arguments: { path: DEMO_PAIN001, packId: "cbpr-plus-generic" },
      });
      expect(r.isError ?? false, JSON.stringify(r.content)).toBe(false);
    } finally {
      await client.close();
    }
  });

  it("ships the server build that a fresh build of apps/mcp gives (server/ is not stale)", () => {
    const out = join(tempDir("fresh"), "server");
    execFileSync(process.execPath, [join(POWER, "scripts", "build.ts"), "--out", out], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    const list = (d: string): string[] =>
      readdirSync(d, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => relative(d, join(e.parentPath, e.name)))
        .sort();
    const committed = join(POWER, "server");
    expect(list(out)).toEqual(list(committed));
    for (const f of list(out))
      expect(readFileSync(join(out, f)).equals(readFileSync(join(committed, f))), f).toBe(true);
  });
});

const envName = fc.stringMatching(/^[A-Z][A-Z0-9_]{0,15}$/);
const safeArg = fc.oneof(
  fc.constantFrom("server/server.js", "--stdio", "apps/mcp/dist/server.js", "-v"),
  fc.stringMatching(/^[a-z][a-z0-9_./-]{0,20}$/).filter((s) => !s.includes("www.")),
);
/** A local stdio config whose env holds only `${NAME}` references, with or without `$schema`. */
const cleanConfig = fc.record(
  {
    $schema: fc.constant(MCP_SCHEMA),
    mcpServers: fc.dictionary(
      fc.stringMatching(/^[a-z][a-z0-9-]{0,10}$/),
      fc.record(
        {
          type: fc.constant("stdio"),
          command: fc.constantFrom("node", "npx"),
          args: fc.array(safeArg, { maxLength: 4 }),
          env: fc.dictionary(
            envName,
            envName.map((n) => `\${${n}}`),
            { maxKeys: 3 },
          ),
          disabled: fc.boolean(),
        },
        { requiredKeys: ["command", "args"] },
      ),
      { minKeys: 1, maxKeys: 3 },
    ),
  },
  { requiredKeys: ["mcpServers"] },
);
type Config = { $schema?: string; mcpServers: Record<string, Record<string, unknown>> };
/**
 * One planted violation: a literal env value, a URL in args, a remote `url` key, or a `$schema`
 * that is not the Agent Plugin identifier.
 */
const plant = fc.oneof(
  fc.record({
    kind: fc.constant("literal-env" as const),
    name: envName,
    value: fc.oneof(
      fc.stringMatching(/^[A-Za-z0-9_-]{1,24}$/),
      fc.constantFrom("sk-not-a-real-key", "postgres-password", "", "$NAME", `\${A}x`),
    ),
  }),
  fc.record({
    kind: fc.constant("url-arg" as const),
    url: fc.webUrl(),
  }),
  fc.record({
    kind: fc.constant("url-key" as const),
    url: fc.webUrl(),
  }),
  fc.record({
    kind: fc.constant("other-schema" as const),
    url: fc.webUrl().filter((u) => u !== MCP_SCHEMA),
  }),
);
function applyPlant(cfg: Config, p: PlantValue): Config {
  const copy = structuredClone(cfg);
  const first = Object.values(copy.mcpServers)[0] as Record<string, unknown>;
  if (p.kind === "literal-env") first.env = { ...((first.env as object) ?? {}), [p.name]: p.value };
  else if (p.kind === "url-arg") first.args = [...((first.args as string[]) ?? []), p.url];
  else if (p.kind === "url-key") first.url = p.url;
  else copy.$schema = p.url;
  return copy;
}
type PlantValue =
  | { kind: "literal-env"; name: string; value: string }
  | { kind: "url-arg"; url: string }
  | { kind: "url-key"; url: string }
  | { kind: "other-schema"; url: string };

describe("P-PWR-1: mcp.json starts the bundled server with no network access and no env values", () => {
  it("P-PWR-1 (static): the power's mcp.json holds no literal env value and no URL", () => {
    const text = readFileSync(join(POWER, "mcp.json"), "utf8");
    const cfg = JSON.parse(text) as Config;
    expect(mcpConfigProblems(cfg)).toEqual([]);
    // The one URL-shaped string is the format identifier Kiro requires (see MCP_SCHEMA).
    expect(cfg.$schema).toBe(MCP_SCHEMA);
    expect(JSON.stringify({ ...cfg, $schema: undefined })).not.toMatch(/https?:|:\/\/|www\./);
    expect(text).not.toMatch(/"env"/);
  });

  it("P-PWR-1 (checker): accepts any references-only stdio config and refuses one planted value", () => {
    fc.assert(
      fc.property(cleanConfig, plant, (cfg, p) => {
        expect(mcpConfigProblems(cfg)).toEqual([]);
        expect(
          mcpConfigProblems(applyPlant(cfg as Config, p as PlantValue)).length,
        ).toBeGreaterThan(0);
      }),
      { numRuns: 300 },
    );
  });

  it("P-PWR-1 (runtime): the preload refuses a socket, so it would catch one", () => {
    const r = spawnSync(
      process.execPath,
      ["--import", NO_SOCKET, "-e", 'require("node:net").connect(9, "127.0.0.1")'],
      { encoding: "utf8" },
    );
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("P-PWR-1: socket attempted (net.connect)");
    const listen = spawnSync(
      process.execPath,
      [
        "--import",
        NO_SOCKET,
        "--input-type=module",
        "-e",
        'import { createServer } from "node:net"; createServer().listen(0);',
      ],
      { encoding: "utf8" },
    );
    expect(listen.stderr).toContain("P-PWR-1: socket attempted (net.createServer)");
  });

  it("P-PWR-1 (runtime): the started process opens no socket during preflight_pain001", async () => {
    const dir = copyPower();
    const { client, stderr } = await connect(serverOf(join(dir, "mcp.json")), dir, {
      NODE_OPTIONS: `--import=${NO_SOCKET}`,
    });
    try {
      const r = await client.callTool({
        name: "preflight_pain001",
        arguments: { path: DEMO_PAIN001, packId: "cbpr-plus-generic" },
      });
      expect(r.isError ?? false, JSON.stringify(r.content)).toBe(false);
      const out = r.structuredContent as {
        checkedAgainst: string;
        summary: { transactions: number };
      };
      expect(out.checkedAgainst).toMatch(/^checked against cbpr-plus-generic@\d+\.\d+\.\d+$/);
      expect(out.summary.transactions).toBeGreaterThan(0);
      expect(stderr()).not.toContain("P-PWR-1");
    } finally {
      await client.close();
    }
  });

  it("P-PWR-1: a tool error is isError text with no structuredContent (SDK 1.32.2, BL-01 7308693400)", async () => {
    const dir = copyPower();
    const { client } = await connect(serverOf(join(dir, "mcp.json")), dir);
    try {
      const r = await client.callTool({
        name: "preflight_pain001",
        arguments: { path: "relative/does-not-exist.xml", packId: "cbpr-plus-generic" },
      });
      expect(r.isError).toBe(true);
      expect(r.structuredContent).toBeUndefined();
      const [first] = r.content as { type: string; text: string }[];
      expect(JSON.parse(first?.text ?? "")).toMatchObject({ error: { code: "file.not_found" } });
    } finally {
      await client.close();
    }
  });
});

describe("AC 4: .kiro/settings/mcp.json", () => {
  const file = join(REPO, ".kiro", "settings", "mcp.json");

  it("is valid JSON, tracked, and holds no secret value and no URL", () => {
    const cfg = readConfig(file);
    expect(mcpConfigProblems(cfg, ".kiro/settings/mcp.json")).toEqual([]);
    expect(mcpServerProblems(cfg, ".kiro/settings/mcp.json", REPO)).toEqual([]);
    const tracked = spawnSync("git", ["ls-files", "--error-unmatch", ".kiro/settings/mcp.json"], {
      cwd: REPO,
      encoding: "utf8",
    });
    expect(tracked.status, tracked.stderr).toBe(0);
  });

  it("starts the server from the repository root and answers tools/list", async () => {
    const { client } = await connect(serverOf(file), REPO);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(M3_02_TOOLS);
    } finally {
      await client.close();
    }
  });
});

describe("AC 6: skill wording", () => {
  const skills = readdirSync(join(POWER, "skills"));
  it.each(skills)("%s carries no acceptance claim and no imminent date", (name) => {
    const text = readFileSync(join(POWER, "skills", name, "SKILL.md"), "utf8");
    expect(text).not.toMatch(/will (accept|reject)|imminent/i);
    expect(text).toContain("checked against `<pack>@<version>`");
    expect(text).toMatch(/cutover date .* is not set/);
  });
});
