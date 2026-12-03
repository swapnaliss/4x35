/**
 * Feature: mcp-server (M3-02). Contract tests (ADR 0020): the built server (`dist/server.js`) runs as
 * a child process and every call goes through the SDK client over stdio. `tools/list` and each tool
 * result are compared with the committed goldens in `test/golden/` (refresh: `UPDATE_GOLDEN=1`).
 * Inputs are synthetic: lines from the M2-24 demo set (`data/demo/gold.jsonl`) and its two pain.001
 * files. AC 1, 2, 4, 5, 6, 7.
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GOLDEN, MCP_ROOT, REPO_ROOT, type Running, SERVER, startServer } from "./support.js";

const UPDATE = process.env.UPDATE_GOLDEN === "1";
const PACK = "cbpr-plus-generic";
const PACK_AT = "cbpr-plus-generic@1.1.0";
/** A bundled older version: not listed by list_packs, but it still resolves by name (BL-01 7301083196). */
const PACK_OLD = "cbpr-plus-generic@1.0.0";
const PRELOAD = join(MCP_ROOT, "test", "no-network.mjs");

/** Lines of a gold-set row, by id: the inputs are the demo set's own synthetic records. */
const gold = new Map(
  readFileSync(join(REPO_ROOT, "data", "demo", "gold.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as { id: string; country: string; lines: string[] })
    .map((r) => [r.id, r] as const),
);
const linesOf = (id: string): string[] => {
  const row = gold.get(id);
  if (!row) throw new Error(`gold row ${id} missing`);
  return row.lines;
};

interface Case {
  readonly name: string;
  readonly tool: string;
  readonly args: Record<string, unknown>;
}

const sa = (
  name: string,
  lines: string[],
  form: "structured" | "hybrid",
  messageVersion: string,
  extra: Record<string, unknown> = {},
): Case => ({
  name: `structure_address.${name}`,
  tool: "structure_address",
  args: { lines, packId: PACK, form, messageVersion, ...extra },
});

/** 14 structure_address inputs (JP, IN, DE, GB, US, hybrid, hints, over-length), then the rest. */
const CASES: readonly Case[] = [
  sa("jp-r0001-structured-09", linesOf("r0001"), "structured", "pain.001.001.09"),
  sa("jp-r0031-hybrid-09", linesOf("r0031"), "hybrid", "pain.001.001.09"),
  sa("jp-r0061-kanji-structured-12", linesOf("r0061"), "structured", "pain.001.001.12"),
  sa("in-r0002-structured-09", linesOf("r0002"), "structured", "pain.001.001.09"),
  sa("in-r0032-hint-structured-03", linesOf("r0032"), "structured", "pain.001.001.03", {
    countryHint: "IN",
  }),
  sa("de-r0003-structured-09", linesOf("r0003"), "structured", "pain.001.001.09", {
    packId: PACK_AT,
  }),
  sa("de-r0033-care-of-hybrid-03", linesOf("r0033"), "hybrid", "pain.001.001.03"),
  sa("gb-r0009-hint-unmatched-09", linesOf("r0009"), "structured", "pain.001.001.09", {
    countryHint: "GB",
  }),
  sa("gb-r0069-building-structured-03", linesOf("r0069"), "structured", "pain.001.001.03"),
  sa("gb-r0069-building-hybrid-03", linesOf("r0069"), "hybrid", "pain.001.001.03"),
  sa("us-r0010-structured-09", linesOf("r0010"), "structured", "pain.001.001.09"),
  sa("us-r0040-suite-hybrid-12", linesOf("r0040"), "hybrid", "pain.001.001.12"),
  sa("us-r0070-hint-conflict-09", linesOf("r0070"), "structured", "pain.001.001.09", {
    countryHint: "CA",
  }),
  sa(
    "gb-over-length-town-09",
    ["1 Station Road", "LLANFAIRPWLLGWYNGYLLGOGERYCHWYRNDROBWLLLLANTYSILIOGOGOGOCH LL61 5UJ", "UK"],
    "structured",
    "pain.001.001.09",
  ),
  sa("unknown-pack-error", linesOf("r0010"), "structured", "pain.001.001.09", {
    packId: "no-such-pack",
  }),
  { name: "list_packs", tool: "list_packs", args: {} },
  {
    name: "explain_rule.structured-town-country",
    tool: "explain_rule",
    args: { packId: PACK, ruleId: "structured-town-country" },
  },
  {
    // The rule exists only in the older version (dropped in 1.1.0), which still resolves by name.
    name: "explain_rule.unstructured-max-three-lines",
    tool: "explain_rule",
    args: { packId: PACK_OLD, ruleId: "unstructured-max-three-lines" },
  },
  {
    name: "explain_rule.unstructured-max-three-lines-latest-error",
    tool: "explain_rule",
    args: { packId: PACK, ruleId: "unstructured-max-three-lines" },
  },
  {
    name: "explain_rule.placeholder-heuristic",
    tool: "explain_rule",
    args: { packId: PACK_AT, ruleId: "placeholder-heuristic" },
  },
  {
    name: "explain_rule.unknown-rule-error",
    tool: "explain_rule",
    args: { packId: PACK_AT, ruleId: "no-such-rule" },
  },
  {
    name: "preflight_pain001.demo-03",
    tool: "preflight_pain001",
    args: { path: "data/demo/payroll.pain.001.001.03.xml", packId: PACK },
  },
  {
    name: "preflight_pain001.demo-09",
    tool: "preflight_pain001",
    args: { path: "data/demo/payroll.pain.001.001.09.xml", packId: PACK_AT },
  },
  {
    name: "preflight_pain001.doctype-error",
    tool: "preflight_pain001",
    args: { path: "apps/mcp/test/fixtures/doctype.pain.001.xml", packId: PACK },
  },
];

/** What a golden holds: whether the call failed, and the result (structured, or the error JSON). */
function snapshot(result: CallToolResult): { isError: boolean; result: unknown } {
  const text = result.content.find((c) => c.type === "text");
  if (text?.type !== "text") throw new Error("no text content");
  const parsed = JSON.parse(text.text) as unknown;
  if (!result.isError) {
    // The text content is exactly the structured content, serialised.
    expect(text.text).toBe(JSON.stringify(result.structuredContent));
  }
  return { isError: result.isError === true, result: parsed };
}

function golden(name: string, actual: unknown): void {
  const file = join(GOLDEN, `${name}.json`);
  const json = `${JSON.stringify(actual, null, 1)}\n`;
  if (UPDATE) writeFileSync(file, json);
  expect(json).toBe(readFileSync(file, "utf8"));
}

let srv: Running;
beforeAll(async () => {
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
});

describe("mcp-server contract (M3-02)", () => {
  it("AC 1: tools/list returns exactly the four tools with their zod-derived JSON Schemas", async () => {
    const { tools } = await srv.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "explain_rule",
      "list_packs",
      "preflight_pain001",
      "structure_address",
    ]);
    golden(
      "tools-list",
      [...tools].sort((a, b) => a.name.localeCompare(b.name)),
    );
  });

  it("AC 2: at least 12 structure_address inputs cover JP, IN, DE, GB, US and hybrid", () => {
    const sas = CASES.filter((c) => c.tool === "structure_address" && !c.name.endsWith("error"));
    expect(sas.length).toBeGreaterThanOrEqual(12);
    for (const cc of ["jp-", "in-", "de-", "gb-", "us-"]) {
      expect(sas.some((c) => c.name.startsWith(`structure_address.${cc}`))).toBe(true);
    }
    expect(sas.some((c) => c.args.form === "hybrid")).toBe(true);
  });

  for (const c of CASES) {
    it(`AC 2: ${c.name} matches its golden`, async () => {
      const result = (await srv.client.callTool({
        name: c.tool,
        arguments: c.args,
      })) as CallToolResult;
      golden(c.name, snapshot(result));
    });
  }

  it("AC 5: a DOCTYPE file returns the structured error pain001.doctype_forbidden", async () => {
    const result = (await srv.client.callTool({
      name: "preflight_pain001",
      arguments: { path: "apps/mcp/test/fixtures/doctype.pain.001.xml", packId: PACK },
    })) as CallToolResult;
    expect(snapshot(result)).toEqual({
      isError: true,
      result: {
        error: {
          code: "pain001.doctype_forbidden",
          message: "XML files with a DOCTYPE are not accepted.",
        },
      },
    });
  });

  it("AC 6: every result that reports a check says checked against <pack>@<version>", () => {
    const files = readdirSync(GOLDEN).filter((f) => f.endsWith(".json"));
    let reported = 0;
    for (const f of files) {
      const text = readFileSync(join(GOLDEN, f), "utf8");
      expect(text, f).not.toMatch(/will (accept|reject)/i);
      if (!/^(structure_address|preflight_pain001)\./.test(f)) continue;
      const g = JSON.parse(text) as {
        isError: boolean;
        result: { checkedAgainst?: string; pack?: { id: string; version: string } };
      };
      if (g.isError) continue;
      expect(g.result.checkedAgainst, f).toBe(
        `checked against ${g.result.pack?.id}@${g.result.pack?.version}`,
      );
      reported++;
    }
    expect(reported).toBeGreaterThanOrEqual(15);
  });

  it("AC 7: malformed input returns an MCP error with the zod issue list, and the server stays up", async () => {
    const bad = (await srv.client.callTool({
      name: "structure_address",
      arguments: { lines: [], packId: "Not A Pack", form: "diagonal", messageVersion: "pain.001" },
    })) as CallToolResult;
    expect(bad.isError).toBe(true);
    const text = bad.content[0]?.type === "text" ? bad.content[0].text : "";
    expect(text).toMatch(
      /^MCP error -32602: Input validation error: Invalid arguments for tool structure_address:/,
    );
    for (const path of ["lines", "packId", "form", "messageVersion"]) {
      expect(text).toContain(`at ${path}`);
    }
    const missing = (await srv.client.callTool({
      name: "preflight_pain001",
      arguments: { packId: PACK },
    })) as CallToolResult;
    expect(missing.isError).toBe(true);
    expect(missing.content[0]?.type === "text" ? missing.content[0].text : "").toContain("at path");

    const next = (await srv.client.callTool({
      name: "structure_address",
      arguments: {
        lines: linesOf("r0010"),
        packId: PACK,
        form: "structured",
        messageVersion: "pain.001.001.09",
      },
    })) as CallToolResult;
    expect(next.isError).toBeFalsy();
  });

  it("preflight_pain001 never writes the file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-ro-"));
    const file = join(dir, "payroll.xml");
    copyFileSync(join(REPO_ROOT, "data", "demo", "payroll.pain.001.001.09.xml"), file);
    const before = { bytes: readFileSync(file), mtime: statSync(file).mtimeMs };
    const r = (await srv.client.callTool({
      name: "preflight_pain001",
      arguments: { path: file, packId: PACK },
    })) as CallToolResult;
    expect(r.isError).toBeFalsy();
    expect(readFileSync(file).equals(before.bytes)).toBe(true);
    expect(statSync(file).mtimeMs).toBe(before.mtime);
  });

  const BANKS = [
    "bnp-paribas",
    "cbpr-plus-generic",
    "danske",
    "deutsche-bank",
    "handelsbanken",
    "ing",
    "nordea",
    "seb",
    "zkb",
  ];

  it("the startup line goes to stderr and names the bundled packs", () => {
    // Every published pack version (test packs `_…` excluded), sorted by reference: M2-07, M2-08,
    // M2-09, and the 1.1.0 bump (BL-01 7301083196) next to the 1.0.0 versions it supersedes.
    // 1.2.0 of cbpr-plus-generic and nordea is bundled but not listed (BL-01 7312310331, 7312311468).
    const bundled = BANKS.flatMap((b) => [
      `${b}@1.0.0`,
      `${b}@1.1.0`,
      ...(b === "cbpr-plus-generic" || b === "nordea" ? [`${b}@1.2.0`] : []),
    ]);
    expect(bundled).toContain(PACK_AT);
    expect(bundled).toContain(PACK_OLD);
    expect(srv.stderr()).toContain(
      `4x35-mcp 0.1.0: ready on stdio, ${bundled.length} bundled pack(s): ${bundled.join(", ")}`,
    );
  });

  it("list_packs offers only the latest version of each pack id; an older one resolves by name", async () => {
    const listed = (await srv.client.callTool({
      name: "list_packs",
      arguments: {},
    })) as CallToolResult;
    const packs = (listed.structuredContent as { packs: { id: string; version: string }[] }).packs;
    expect(packs.map((p) => `${p.id}@${p.version}`)).toEqual(BANKS.map((b) => `${b}@1.1.0`));
    const old = (await srv.client.callTool({
      name: "explain_rule",
      arguments: { packId: PACK_OLD, ruleId: "structured-town-country" },
    })) as CallToolResult;
    expect(old.isError).toBeFalsy();
    expect((old.structuredContent as { pack: unknown }).pack).toEqual({
      id: "cbpr-plus-generic",
      version: "1.0.0",
    });
  });

  it("--version prints the package version on stdout", () => {
    const out = execFileSync(process.execPath, [SERVER, "--version"], { encoding: "utf8" });
    expect(out).toBe("0.1.0\n");
  });
});

describe("P-MCP-3 (M3-02 AC 4)", () => {
  it("the preload blocks net.connect, net.Socket.prototype.connect and dns.lookup (also as an ESM named import)", () => {
    const probe = `
      import net from "node:net"; import dns, { lookup } from "node:dns";
      const tries = [() => net.connect(80, "127.0.0.1"), () => new net.Socket().connect(80, "127.0.0.1"),
        () => dns.lookup("localhost", () => {}), () => lookup("localhost", () => {})];
      const blocked = tries.filter((t) => { try { t(); return false; } catch (e) { return /P-MCP-3/.test(e.message); } });
      process.stdout.write(String(blocked.length));`;
    const out = execFileSync(
      process.execPath,
      ["--import", PRELOAD, "--input-type=module", "-e", probe],
      { encoding: "utf8" },
    );
    expect(out).toBe("4");
  });

  it("P-MCP-3: server runs every tool with network calls disabled", async () => {
    const offline = await startServer({ preload: PRELOAD });
    try {
      const calls: Array<[string, Record<string, unknown>]> = [
        ["list_packs", {}],
        [
          "structure_address",
          {
            lines: linesOf("r0001"),
            packId: PACK,
            form: "structured",
            messageVersion: "pain.001.001.09",
          },
        ],
        ["preflight_pain001", { path: "data/demo/payroll.pain.001.001.03.xml", packId: PACK }],
        ["explain_rule", { packId: PACK, ruleId: "structured-town-country" }],
      ];
      const { tools } = await offline.client.listTools();
      expect(calls.map((c) => c[0]).sort()).toEqual(tools.map((t) => t.name).sort());
      for (const [name, args] of calls) {
        const r = (await offline.client.callTool({ name, arguments: args })) as CallToolResult;
        expect(r.isError, name).toBeFalsy();
      }
      expect(offline.stderr()).not.toContain("P-MCP-3: network access attempted");
    } finally {
      await offline.close();
    }
  });
});
