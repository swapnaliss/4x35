/**
 * Feature: mcp-server (M3-02 AC 5). `preflight_pain001` refuses a `<!DOCTYPE` and reads nothing
 * beyond the prolog: a counting file records every byte position read.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { packStore } from "../src/packs.js";
import { scanProlog } from "../src/prolog.js";
import { ToolError } from "../src/tools/errors.js";
import { type LocalFile, preflightPain001Tool } from "../src/tools/preflight-pain001.js";
import { MCP_ROOT, PACKS, REPO_ROOT } from "./support.js";

const enc = (s: string) => new TextEncoder().encode(s);
const at = (bytes: Uint8Array) => (p: number) => (p < bytes.length ? (bytes[p] ?? null) : null);

/** A file in memory that records the highest position read and whether it was read whole. */
function counting(bytes: Uint8Array) {
  const seen = { max: -1, readAll: false, closed: false };
  const file: LocalFile = {
    size: bytes.length,
    byteAt: (p) => {
      seen.max = Math.max(seen.max, p);
      return p < bytes.length ? (bytes[p] ?? null) : null;
    },
    readAll: () => {
      seen.readAll = true;
      return bytes;
    },
    close: () => {
      seen.closed = true;
    },
  };
  return { file, seen };
}

const store = packStore(PACKS);

describe("prolog scan (M3-02 AC 5)", () => {
  it("stops on the E of <!DOCTYPE in any letter case, after a declaration, a comment and a PI", () => {
    for (const d of ["<!DOCTYPE", "<!doctype", "<!DocType"]) {
      const head = `﻿<?xml version="1.0"?>\n<!-- a > b -- c -->\n<?pi x?>\n${d}`;
      const bytes = enc(`${head} Document [<!ENTITY x "y">]>\n<Document/>`);
      const r = scanProlog(at(bytes));
      expect(r.kind).toBe("doctype");
      expect(r.bytesRead).toBe(enc(head).length);
    }
  });

  it("finds <!DOCTYPE in UTF-16LE and UTF-16BE", () => {
    const s = '<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE d><d/>';
    const le = new Uint8Array([0xff, 0xfe, ...[...s].flatMap((c) => [c.charCodeAt(0), 0])]);
    const be = new Uint8Array([0xfe, 0xff, ...[...s].flatMap((c) => [0, c.charCodeAt(0)])]);
    expect(scanProlog(at(le)).kind).toBe("doctype");
    expect(scanProlog(at(be)).kind).toBe("doctype");
  });

  it("ends at the root element when there is no DOCTYPE", () => {
    const head = '<?xml version="1.0" encoding="UTF-8"?>\n<!-- synthetic -->\n';
    const r = scanProlog(at(enc(`${head}<Document><!DOCTYPE-in-body/></Document>`)));
    expect(r).toEqual({ kind: "root", at: enc(head).length, bytesRead: enc(head).length + 2 });
  });

  it("preflight_pain001 on a DOCTYPE file throws doctype_forbidden and reads nothing beyond the prolog", () => {
    const bytes = readFileSync(join(MCP_ROOT, "test", "fixtures", "doctype.pain.001.xml"));
    const prologEnd = bytes.indexOf(enc("<Document"));
    const doctypeEnd = bytes.indexOf(enc("<!DOCTYPE")) + "<!DOCTYPE".length;
    const { file, seen } = counting(bytes);
    let error: unknown;
    try {
      preflightPain001Tool({ path: "doctype.xml", packId: "cbpr-plus-generic" }, store, () => file);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).code).toBe("pain001.doctype_forbidden");
    expect(seen.readAll).toBe(false);
    expect(seen.closed).toBe(true);
    expect(seen.max).toBe(doctypeEnd - 1);
    expect(seen.max).toBeLessThan(prologEnd);
  });

  it("preflight_pain001 reads the whole file only after a prolog without DOCTYPE", () => {
    const bytes = readFileSync(join(REPO_ROOT, "data", "demo", "payroll.pain.001.001.09.xml"));
    const { file, seen } = counting(bytes);
    const out = preflightPain001Tool(
      { path: "x.xml", packId: "cbpr-plus-generic" },
      store,
      () => file,
    );
    expect(out.file.messageVersion).toBe("pain.001.001.09");
    expect(seen.readAll).toBe(true);
    expect(seen.max).toBeLessThan(bytes.indexOf(enc("<Document")) + 2);
  });
});
