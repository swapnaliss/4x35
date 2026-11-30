/**
 * XXE (M2-03, STRIDE: XXE; AC 3). The DOCTYPE and XXE fixtures are rejected before any parsing,
 * no entity is resolved, and no file or network access is attempted: `node:fs`, `node:http`,
 * `node:https`, `node:net` and `fetch` are replaced by recording stubs that throw, and the SAX
 * scanner is a spy that must never be called for a DOCTYPE input.
 * (The HTTP side, problem+json and no batch written, is `apps/server/test/integration/
 * ingest-pain001.test.ts`.)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ calls: [] as string[] }));

function trap(name: string) {
  return new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "__esModule" || prop === "then") return undefined;
        return (..._args: unknown[]) => {
          io.calls.push(`${name}.${String(prop)}`);
          throw new Error(`${name}.${String(prop)} is not allowed`);
        };
      },
    },
  );
}

vi.mock("node:http", () => ({ default: trap("http"), ...trapNamed("http") }));
vi.mock("node:https", () => ({ default: trap("https"), ...trapNamed("https") }));
vi.mock("node:net", () => ({ default: trap("net"), ...trapNamed("net") }));
vi.mock("node:fs", async (orig) => {
  // The test reads its fixtures through `actual` below; the code under test sees the trap.
  const actual = await orig<typeof import("node:fs")>();
  return { default: trap("fs"), ...trapNamed("fs"), __actual: actual };
});
vi.mock("./scan.js", async (orig) => {
  const actual = await orig<typeof import("./scan.js")>();
  return { ...actual, scanXml: vi.fn(actual.scanXml) };
});

function trapNamed(name: string) {
  const out: Record<string, unknown> = {};
  for (const fn of [
    "readFileSync",
    "readFile",
    "openSync",
    "createReadStream",
    "request",
    "get",
    "connect",
    "createConnection",
  ]) {
    out[fn] = (..._args: unknown[]) => {
      io.calls.push(`${name}.${fn}`);
      throw new Error(`${name}.${fn} is not allowed`);
    };
  }
  return out;
}

const { readPain001 } = await import("./read.js");
const scan = await import("./scan.js");
const fs = (await import("node:fs")) as unknown as { __actual: typeof import("node:fs") };
const FIXTURES = new URL("../../../../fixtures/ingest/pain001/", import.meta.url);
const fixture = (f: string) => new Uint8Array(fs.__actual.readFileSync(new URL(f, FIXTURES)));

describe("P-XML-4 on the fixtures: DOCTYPE and XXE (AC 3)", () => {
  const fetchSpy = vi.fn(() => {
    io.calls.push("fetch");
    throw new Error("fetch is not allowed");
  });
  beforeEach(() => {
    io.calls.length = 0;
    vi.mocked(scan.scanXml).mockClear();
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => vi.unstubAllGlobals());

  for (const file of ["pain.001.001.09-doctype.xml", "pain.001.001.09-xxe.xml"]) {
    it(`${file}: rejected before parsing; no entity, file or network access`, () => {
      const bytes = fixture(file);
      const r = readPain001(bytes);
      expect(r).toEqual({ ok: false, findings: [{ code: "ingest.pain001.doctype_forbidden" }] });
      expect(scan.scanXml).not.toHaveBeenCalled();
      expect(io.calls).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  }

  it("the XXE fixture really declares a file and a network entity (the test would catch a resolver)", () => {
    const text = new TextDecoder().decode(fixture("pain.001.001.09-xxe.xml"));
    expect(text).toMatch(/<!ENTITY xxe SYSTEM "file:/);
    expect(text).toMatch(/<!ENTITY remote SYSTEM "http:/);
    expect(text).toContain("&xxe;&remote;");
  });

  it("defence in depth: even if a DOCTYPE reached the SAX scanner it is refused, nothing resolved", () => {
    const text = new TextDecoder().decode(fixture("pain.001.001.09-xxe.xml"));
    const names: string[] = [];
    expect(() => scan.scanXml(text, { text: (t) => void names.push(t) })).toThrow(
      "ingest.pain001.doctype_forbidden",
    );
    expect(names.join("")).not.toMatch(/root|localhost|xxe/i);
    expect(io.calls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("an entity reference without a DOCTYPE is not well-formed (strict mode never expands it)", () => {
    const text = new TextDecoder()
      .decode(fixture("pain.001.001.09-default-lf-spaces.xml"))
      .replace("<Nm>Fjordvik Handel AS</Nm>", "<Nm>&xxe;</Nm>");
    const r = readPain001(new TextEncoder().encode(text));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.findings[0]?.code).toBe("ingest.pain001.not_well_formed");
    expect(io.calls).toEqual([]);
  });
});
