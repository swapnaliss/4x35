// Examples and planted bugs (M2-24): rng, IBAN, postcodes against chromium-i18n, the country
// sequence, the CLI arguments, and one planted bug per property checker.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COUNTRIES } from "../lists/countries.js";
import { GEONAMES } from "../lists/geonames.js";
import { JAPAN_POST } from "../lists/japan-post.js";
import { parseArgs } from "../src/cli.js";
import { countrySequence, type GoldRow, generate } from "../src/generate.js";
import { ibanOf, isValidIban } from "../src/iban.js";
import { createRng } from "../src/rng.js";
import { TEMPLATES } from "../templates/registry.js";
import { ibanOk, s2Violations, s3Violations, s4Violations } from "./support.js";

const chromiumZip = (cc: string): RegExp | undefined => {
  const d = JSON.parse(
    readFileSync(new URL(`../../../data/chromium-i18n/${cc}.json`, import.meta.url), "utf8"),
  ) as {
    zip?: string;
  };
  return d.zip ? new RegExp(`^(?:${d.zip})$`) : undefined;
};

describe("rng", () => {
  it("is deterministic per seed and differs across seeds", () => {
    const a = createRng(4035);
    const b = createRng(4035);
    const xs = Array.from({ length: 20 }, () => a.int(1_000_000));
    expect(Array.from({ length: 20 }, () => b.int(1_000_000))).toEqual(xs);
    const c = createRng(4036);
    expect(Array.from({ length: 20 }, () => c.int(1_000_000))).not.toEqual(xs);
  });
});

describe("iban", () => {
  it("accepts the ISO 13616 example and rejects a changed digit", () => {
    expect(isValidIban("DE89370400440532013000")).toBe(true);
    expect(isValidIban("DE89370400440532013001")).toBe(false);
  });
  it("computes check digits that pass the independent BigInt check", () => {
    for (const [cc, bban] of [
      ["GB", "WEST12345698765432"],
      ["FR", "20041010050500013M02606"],
      ["BR", "00360305000010009795493P1"],
    ] as const) {
      expect(ibanOk(ibanOf(cc, bban))).toBe(true);
    }
  });
});

describe("dataset extracts and postcodes", { timeout: 120_000 }, () => {
  it("every country has a template, and an extract unless BL-01 7130373522 says it has none", () => {
    expect([...TEMPLATES.keys()].sort()).toEqual(COUNTRIES.map((c) => c.code).sort());
    const missing = COUNTRIES.map((c) => c.code).filter((cc) => cc !== "JP" && !GEONAMES[cc]);
    expect(missing.sort()).toEqual(["HK", "TW"]);
    expect(JAPAN_POST.length).toBeGreaterThan(20);
  });

  it("every postcode in a 2,000-row set matches its country's chromium-i18n pattern", () => {
    const set = generate(7, 2000);
    const bad = set.rows.flatMap((r) => {
      const pc = r.elements.PstCd;
      const re = chromiumZip(r.country);
      if (pc === undefined) return [];
      if (!re) return [`${r.id} ${r.country} has a PstCd but chromium has no pattern`];
      return re.test(pc) ? [] : [`${r.id} ${r.country} ${pc}`];
    });
    expect(bad).toEqual([]);
    // AE and HK have no chromium postcode, so their rows never carry one.
    expect(
      set.rows.filter((r) => (r.country === "AE" || r.country === "HK") && r.elements.PstCd),
    ).toEqual([]);
    expect(
      set.rows
        .filter((r) => r.country === "TW" && r.elements.PstCd)
        .every((r) => r.sources.PstCd === "synthetic"),
    ).toBe(true);
  });
});

describe("country sequence", () => {
  it("gives 20 rows to the first ten countries and 15 to the rest at 500 rows", () => {
    const seq = countrySequence(500);
    const count = (cc: string) => seq.filter((c) => c === cc).length;
    expect(seq).toHaveLength(500);
    for (const [i, c] of COUNTRIES.entries()) expect(count(c.code)).toBe(i < 10 ? 20 : 15);
  });
  it("covers every country in a 50-row set", () => {
    expect(new Set(countrySequence(50)).size).toBe(30);
  });
});

describe("cli arguments", () => {
  it("resolves a relative --out against INIT_CWD", () => {
    expect(
      parseArgs(["--seed", "4035", "--rows", "500", "--out", "data/demo"], { INIT_CWD: "/repo" }),
    ).toEqual({
      seed: 4035,
      rows: 500,
      out: "/repo/data/demo",
    });
  });
  it("rejects a missing or invalid argument with a message", () => {
    expect(parseArgs(["--rows", "5", "--out", "x"], {})).toMatch(/--seed/);
    expect(parseArgs(["--seed", "1", "--rows", "0", "--out", "x"], {})).toMatch(/--rows/);
    expect(parseArgs(["--seed", "1", "--rows", "5"], {})).toMatch(/--out/);
    expect(parseArgs(["--seed", "1", "--rows", "20001", "--out", "x"], {})).toMatch(/--rows/);
  });
  it("takes up to 20,000 rows (M3-08 load files); ids widen to 5 digits only above 9,999", () => {
    expect(parseArgs(["--seed", "1", "--rows", "20000", "--out", "x"], {})).toMatchObject({
      rows: 20_000,
    });
    const big = generate(7, 10_000);
    expect(big.rows).toHaveLength(10_000);
    expect(big.rows[0]?.id).toBe("r00001");
    expect(big.rows.at(-1)?.id).toBe("r10000");
    expect(new Set(big.rows.map((r) => r.id)).size).toBe(10_000);
    expect(generate(7, 9999).rows[0]?.id).toBe("r0001");
    expect(() => generate(7, 20_001)).toThrow(RangeError);
  });
});

describe("planted bugs: each checker rejects a broken row", () => {
  const set = generate(4035, 50);
  const row = set.rows.find((r) => r.elements.StrtNm !== undefined) as GoldRow;

  it("S1: a different seed changes the bytes (the comparison is not vacuous)", () => {
    expect(JSON.stringify(generate(4036, 50).rows)).not.toBe(JSON.stringify(set.rows));
  });
  it("S2: a gold value that is not in the lines is reported", () => {
    const planted = { ...row, elements: { ...row.elements, StrtNm: "Invented Boulevard" } };
    expect(s2Violations(planted).length).toBe(1);
    const wrongCountry = {
      ...row,
      elements: { ...row.elements, Ctry: "ZZ" },
      renderOps: [...row.renderOps, { op: "country" as const, text: row.lines[0] ?? "" }],
    };
    expect(s2Violations(wrongCountry).some((v) => v.includes("Ctry"))).toBe(true);
  });
  it("S3: a 36-character line and a fifth line are reported", () => {
    expect(s3Violations("x", ["a".repeat(36)])).toHaveLength(1);
    expect(s3Violations("x", ["a", "b", "c", "d", "e"])).toHaveLength(1);
  });
  it("S4: a wrong IBAN check digit and a name outside the lists are reported", () => {
    const iban = set.rows.find((r) => /^[A-Z]{2}\d{2}/.test(r.account)) as GoldRow;
    const broken =
      iban.account.slice(0, 2) + (iban.account[2] === "9" ? "0" : "9") + iban.account.slice(3);
    const rows = set.rows.map((r) => (r === iban ? { ...r, account: broken } : r));
    expect(s4Violations({ ...set, rows }).some((v) => v.includes("mod-97"))).toBe(true);
    const named = set.rows.map((r) =>
      r === row
        ? {
            ...r,
            name: "John Smith",
            nameParts: {
              kind: "person" as const,
              script: "latin" as const,
              parts: ["John", "Smith"],
            },
          }
        : r,
    );
    expect(s4Violations({ ...set, rows: named }).some((v) => v.includes("not in lists"))).toBe(
      true,
    );
  });
});
