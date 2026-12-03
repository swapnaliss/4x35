import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  compareVersions,
  latestOf,
  latestPacks,
  listPacks,
  loadPack,
  PACKS_DIR,
  PackError,
  type PackErrorCode,
  type PackReader,
  resolvePack,
} from "../src/index.js";

type Json = Record<string, unknown>;
const testPack = (): Json =>
  JSON.parse(readFileSync(join(PACKS_DIR, "_test", "0.0.1.json"), "utf8")) as Json;

/** A reader over in-memory packs keyed `<id>@<version>`. */
const memory =
  (packs: Record<string, Json>): PackReader =>
  (ref) => {
    const p = packs[`${ref.id}@${ref.version}`];
    if (p === undefined)
      throw new PackError("pack.not_found", `${ref.id}@${ref.version}`, "memory");
    return p;
  };

function codeOf(fn: () => unknown): PackErrorCode | undefined {
  try {
    fn();
  } catch (e) {
    if (e instanceof PackError) return e.code;
    throw e;
  }
  return undefined;
}

const resolveOne = (pack: Json) =>
  codeOf(() => resolvePack({ id: "_test", version: "0.0.1" }, memory({ "_test@0.0.1": pack })));

const rules = (p: Json) => p.rules as Json[];

describe("loader: AC 4, each fault has its own error code", () => {
  it("accepts the test pack as is", () => {
    expect(resolveOne(testPack())).toBeUndefined();
  });

  it("an unknown check → pack.unknown_check", () => {
    const p = testPack();
    (rules(p)[0] as Json).check = "bank-will-like-it";
    expect(resolveOne(p)).toBe("pack.unknown_check");
  });

  it("a rule without sourceRef → pack.rule_source_missing", () => {
    const p = testPack();
    delete (rules(p)[0] as Json).sourceRef;
    expect(resolveOne(p)).toBe("pack.rule_source_missing");
  });

  it("effective_from neither a date nor not_set → pack.effective_from_invalid", () => {
    for (const bad of ["soon", "2026-02-30", "TBD", 20261114]) {
      const p = testPack();
      p.effective_from = bad;
      expect(resolveOne(p), String(bad)).toBe("pack.effective_from_invalid");
    }
  });

  it("a stated_dates entry without status → pack.stated_date_status_missing", () => {
    const p = testPack();
    delete ((p.stated_dates as Json[])[0] as Json).status;
    expect(resolveOne(p)).toBe("pack.stated_date_status_missing");
  });

  it("a stated date may name a month without a day (M2-08), never an impossible one", () => {
    const dated = (date: string) => {
      const p = testPack();
      ((p.stated_dates as Json[])[0] as Json).date = date;
      return resolveOne(p);
    };
    expect(dated("2027-02")).toBeUndefined();
    expect(dated("2027-02-28")).toBeUndefined();
    for (const bad of ["2027-13", "2027-02-30", "2027", "Feb 2027"]) {
      expect(dated(bad), bad).toBe("pack.schema_invalid");
    }
  });

  it("an extends cycle → pack.extends_cycle", () => {
    const a = { ...testPack(), id: "_a", extends: "_b@0.0.1" };
    const b = { ...testPack(), id: "_b", extends: "_a@0.0.1" };
    const read = memory({ "_a@0.0.1": a, "_b@0.0.1": b });
    expect(codeOf(() => resolvePack({ id: "_a", version: "0.0.1" }, read))).toBe(
      "pack.extends_cycle",
    );
    const self = { ...testPack(), extends: "_test@0.0.1" };
    expect(resolveOne(self)).toBe("pack.extends_cycle");
  });

  it("the other faults have their own codes too", () => {
    const noSources = testPack();
    noSources.sources = [];
    expect(resolveOne(noSources)).toBe("pack.sources_missing");

    const unresolved = testPack();
    (rules(unresolved)[0] as Json).sourceRef = "no-such-source#p1";
    expect(resolveOne(unresolved)).toBe("pack.rule_source_unresolved");

    const params = testPack();
    (rules(params)[0] as Json).params = { elements: ["Nope"] };
    expect(resolveOne(params)).toBe("pack.params_invalid");

    const schema = testPack();
    schema.version = "1.0";
    expect(resolveOne(schema)).toBe("pack.schema_invalid");

    expect(codeOf(() => loadPack("_missing@0.0.1"))).toBe("pack.not_found");
  });

  it("the five AC 4 codes are distinct", () => {
    const codes: PackErrorCode[] = [
      "pack.unknown_check",
      "pack.rule_source_missing",
      "pack.effective_from_invalid",
      "pack.stated_date_status_missing",
      "pack.extends_cycle",
    ];
    expect(new Set(codes).size).toBe(5);
  });
});

describe("loader: extends resolution", () => {
  const child = loadPack("_test-child@0.0.1");

  it("lists every pack under packs/", () => {
    expect(listPacks().map((r) => `${r.id}@${r.version}`)).toEqual([
      "_test-child@0.0.1",
      "_test@0.0.1",
      "bnp-paribas@1.0.0",
      "bnp-paribas@1.1.0",
      "cbpr-plus-generic@1.0.0",
      "cbpr-plus-generic@1.1.0",
      "cbpr-plus-generic@1.2.0",
      "danske@1.0.0",
      "danske@1.1.0",
      "deutsche-bank@1.0.0",
      "deutsche-bank@1.1.0",
      "handelsbanken@1.0.0",
      "handelsbanken@1.1.0",
      "ing@1.0.0",
      "ing@1.1.0",
      "nordea@1.0.0",
      "nordea@1.1.0",
      "nordea@1.2.0",
      "seb@1.0.0",
      "seb@1.1.0",
      "zkb@1.0.0",
      "zkb@1.1.0",
    ]);
  });

  it("keeps the ancestor's rules, replaces an overridden rule in place, appends new ones", () => {
    const base = loadPack("_test@0.0.1");
    expect(child.rules.map((r) => r.id)).toEqual([
      ...base.rules.map((r) => r.id),
      "street-required-in-eur",
    ]);
    const over = child.rules.find((r) => r.id === "hybrid-two-lines");
    expect(over).toMatchObject({ params: { max: 1 }, origin: "_test-child@0.0.1" });
    expect(child.rules.find((r) => r.id === "town-country-required")?.origin).toBe("_test@0.0.1");
  });

  it("takes metadata from the pack itself and records the chain", () => {
    expect(child.chain).toEqual(["_test-child@0.0.1", "_test@0.0.1"]);
    expect(child.effective_from).toBe("2027-02-01");
    expect(Object.keys(child.messageVersions)).toEqual(["pain.001.001.03", "pain.001.001.09"]);
    expect(child.sources.map((s) => s.id)).toEqual([
      "boi-pain001-09-structure",
      "iso-xsd-pain-001-001-09",
      "pmpg-hybrid-grace-period-guide",
    ]);
  });

  it("refuses a file whose id or version differs from its path", () => {
    const p = { ...testPack(), version: "0.0.2" };
    expect(
      codeOf(() => resolvePack({ id: "_test", version: "0.0.1" }, memory({ "_test@0.0.1": p }))),
    ).toBe("pack.identity_mismatch");
  });
});

describe("loader: latest version per pack id (BL-01 7301083196)", () => {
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

  it("latestPacks offers one ref per pack id: the highest version", () => {
    expect(latestPacks().map((r) => `${r.id}@${r.version}`)).toEqual([
      "_test-child@0.0.1",
      "_test@0.0.1",
      ...BANKS.map(
        (b) => `${b}@${b === "cbpr-plus-generic" || b === "nordea" ? "1.2.0" : "1.1.0"}`,
      ),
    ]);
  });

  it("an older version on disk still loads when asked for by version", () => {
    for (const b of BANKS) {
      const old = loadPack(`${b}@1.0.0`);
      expect(old.version).toBe("1.0.0");
      if (b !== "cbpr-plus-generic") expect(old.extends).toBe("cbpr-plus-generic@1.0.0");
    }
    const generic = loadPack("cbpr-plus-generic@1.0.0");
    expect(generic.rules.map((r) => r.id)).toContain("unstructured-max-three-lines");
    const seb = loadPack("seb@1.0.0").rules.find((r) => r.id === "unstructured-max-three-lines");
    expect(seb).toMatchObject({ params: { max: 7 }, origin: "seb@1.0.0" });
  });

  it("orders versions by semver precedence, not by text", () => {
    const refs = [
      { id: "a", version: "1.9.0" },
      { id: "a", version: "1.10.0" },
      { id: "a", version: "1.10.0-rc.1" },
      { id: "b", version: "0.0.1" },
    ];
    expect(latestOf(refs)).toEqual([
      { id: "a", version: "1.10.0" },
      { id: "b", version: "0.0.1" },
    ]);
    expect(latestOf([...refs].reverse())).toEqual(latestOf(refs));
    expect(compareVersions("1.10.0", "1.9.0")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0-rc.1", "1.0.0")).toBeLessThan(0);
    expect(compareVersions("1.1.0", "1.1.0")).toBe(0);
  });
});
