import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { GoldRecord } from "../schema.js";
import { coverage, statsReport } from "../scripts/check-gold.js";
import { goldJsonl } from "../scripts/import-labels.js";
import { checkRecord, checkSet } from "../scripts/lib/checks.js";
import { appendRows, isResolved, newRows, parseLog } from "../scripts/lib/review-log.js";
import { TEST_EXPECTED_FLAGS, TEST_RECORDS } from "./fixtures/test-labels.js";

const rec = (over: Partial<GoldRecord>): GoldRecord => ({
  ...(TEST_RECORDS[0] as GoldRecord),
  ...over,
});
const ids = (r: GoldRecord) => checkRecord(r).map((f) => f.id);

describe("check-gold flags (synthetic test labels)", () => {
  it("raises exactly the expected flags on the test fixture", () => {
    expect(
      checkSet(TEST_RECORDS)
        .map((f) => f.id)
        .sort(),
    ).toEqual([...TEST_EXPECTED_FLAGS].sort());
  });

  it("length.exceeded: a value over its pain.001.001.09 limit, structured and hybrid", () => {
    const town = "Quorvane Brandomir Ostravel Kelmora V"; // 37 code points > TwnNm 35
    const r = rec({
      lines: ["Quorvanestraße 12", "10115", town],
      structured: { TwnNm: town },
      hybrid: { fields: { TwnNm: town, Ctry: "DE" }, adrLine: [] },
    });
    expect(ids(r)).toEqual(
      expect.arrayContaining([
        "c-9001:length.exceeded:structured.TwnNm",
        "c-9001:length.exceeded:hybrid.TwnNm",
      ]),
    );
  });

  it("length.exceeded counts code points, not UTF-16 units", () => {
    const pc = "𠀋".repeat(16); // 16 code points, 32 UTF-16 units: fits PstCd 16
    const r = rec({
      lines: [pc],
      structured: { PstCd: pc },
      hybrid: { fields: { TwnNm: pc, Ctry: "DE" }, adrLine: [] },
    });
    expect(ids(r).filter((id) => id.includes("length"))).toEqual([]);
  });

  it("v03.unavailable: one flag per record and form, listing the elements", () => {
    const flags = checkRecord(TEST_RECORDS[4] as GoldRecord).filter(
      (f) => f.code === "v03.unavailable",
    );
    expect(flags.map((f) => f.id)).toEqual(["c-9005:v03.unavailable:structured"]);
    expect(flags[0]?.message).toContain("BldgNm, Flr, TwnLctnNm");
  });

  it("hybrid: TwnNm and Ctry mandatory", () => {
    const r = rec({ hybrid: { fields: { StrtNm: "Quorvanestraße" }, adrLine: [] } });
    expect(ids(r)).toEqual(
      expect.arrayContaining([
        "c-9001:hybrid.twnnm_missing:TwnNm",
        "c-9001:hybrid.ctry_missing:Ctry",
      ]),
    );
  });

  it("hybrid: more than 2 AdrLine", () => {
    const r = rec({
      hybrid: {
        fields: { TwnNm: "Berlin", Ctry: "DE" },
        adrLine: ["Quorvanestraße 12", "10115", "Germany"],
      },
    });
    expect(ids(r)).toContain("c-9001:hybrid.adrline_limit:3");
  });

  it("hybrid: an AdrLine repeating a structured value (containsValue rule)", () => {
    const r = rec({
      hybrid: { fields: { TwnNm: "Berlin", Ctry: "DE" }, adrLine: ["10115 Berlin"] },
    });
    expect(ids(r)).toContain("c-9001:hybrid.adrline_duplicates:AdrLine1.TwnNm");
  });

  it("trace.untraceable: an invented town (R8.7)", () => {
    const r = rec({
      structured: { ...(TEST_RECORDS[0] as GoldRecord).structured, TwnNm: "Potsdam" },
    });
    expect(ids(r)).toContain("c-9001:trace.untraceable:structured.TwnNm");
  });

  it("trace: a dataset value passes only when the labeller marked it", () => {
    const marked = TEST_RECORDS[3] as GoldRecord;
    expect(ids(marked).filter((id) => id.includes("trace"))).toEqual([]);
    expect(ids({ ...marked, datasetElements: [] })).toContain(
      "c-9004:trace.untraceable:hybrid.CtrySubDvsn",
    );
  });

  it("trace: a re-cased value is not a span (title case is not in the transform table)", () => {
    const r = TEST_RECORDS[2] as GoldRecord; // MANCHESTERM1
    expect(ids({ ...r, structured: { ...r.structured, TwnNm: "Manchester" } })).toContain(
      "c-9003:trace.untraceable:structured.TwnNm",
    );
  });

  it("empty.conflict: a must-stay-empty element with a value", () => {
    const r = rec({ mustStayEmpty: ["Ctry"] });
    expect(ids(r)).toContain("c-9001:empty.conflict:Ctry");
  });

  it("input.duplicate: same input, whitespace and case folded", () => {
    const a = TEST_RECORDS[0] as GoldRecord;
    const b = { ...a, id: "c-9099", lines: ["QUORVANESTRASSE 12", "10115  berlin", "germany"] }; // ß vs SS: not a duplicate
    const c = { ...a, id: "c-9098", lines: ["quorvanestraße   12", "10115 BERLIN", "GERMANY"] };
    const flags = checkSet([a, b, c]).filter((f) => f.code === "input.duplicate");
    expect(flags.map((f) => f.id)).toEqual(["c-9098:input.duplicate:c-9001"]);
  });

  it("never alters a labelled value (R7.11)", () => {
    const before = structuredClone(TEST_RECORDS);
    checkSet(TEST_RECORDS);
    expect(TEST_RECORDS).toEqual(before);
  });
});

describe("review log", () => {
  const flags = checkSet(TEST_RECORDS);

  it("a flag is resolved only by a row with a non-empty resolution; * globs match", () => {
    const log = parseLog(
      [
        "| Flag | What | Resolution |",
        "|---|---|---|",
        "| `c-9003:hybrid.ctry_missing:Ctry` | x | test: no country in the input; hybrid stays incomplete |",
        "| `c-9006:hybrid.ctry_missing:Ctry` | x |  |",
        "| `*:v03.unavailable:*` | x | test: scored as AdrLine overflow in .03 |",
      ].join("\n"),
    );
    const open = flags.filter((f) => !isResolved(f, log)).map((f) => f.id);
    expect(open).toEqual(["c-9006:hybrid.ctry_missing:Ctry"]);
  });

  it("--write-log appends only new flags with an empty resolution and keeps existing rows", () => {
    const existing = appendRows("", ["| `c-9003:hybrid.ctry_missing:Ctry` | x | kept by test |"]);
    const added = newRows(flags, parseLog(existing));
    expect(added).toHaveLength(3);
    for (const row of added) expect(row.endsWith("|  |")).toBe(true);
    const next = appendRows(existing, added);
    expect(next.startsWith(existing.trimEnd())).toBe(true);
    expect(parseLog(next).find((r) => r.id === "c-9003:hybrid.ctry_missing:Ctry")?.resolution).toBe(
      "kept by test",
    );
    expect(newRows(flags, parseLog(next))).toEqual([]);
  });
});

describe("stats and coverage", () => {
  it("prints the per-country table, the verdict and 'open flags: n'", () => {
    const report = statsReport("x.jsonl", TEST_RECORDS, checkSet(TEST_RECORDS), []);
    expect(report).toContain("| DE | 1 | parser |");
    expect(report).toContain("coverage: NOT met");
    expect(report.trimEnd().endsWith("open flags: 0")).toBe(true);
  });

  it("coverage is met only with >= 150 records, >= 6 per parser country and >= 5 other countries", () => {
    const parser = [
      "JP",
      "IN",
      "CN",
      "SG",
      "HK",
      "AE",
      "BR",
      "DE",
      "GB",
      "US",
      "FR",
      "NL",
      "ES",
      "IT",
    ];
    const make = (countries: string[]) =>
      countries.map((country, i) => ({
        ...(TEST_RECORDS[0] as GoldRecord),
        id: `c-${String(i + 1).padStart(4, "0")}`,
        country,
      }));
    const enough = [
      ...parser.flatMap((cc) => Array(10).fill(cc) as string[]),
      "AU",
      "CA",
      "CH",
      "AT",
      "BE",
      ...Array(5).fill("DE"),
    ];
    expect(enough.length).toBe(150);
    expect(coverage(make(enough)).met).toBe(true);
    expect(coverage(make(enough.slice(1))).met).toBe(false); // 149
    expect(coverage(make(enough.filter((cc) => cc !== "AT").concat("DE"))).met).toBe(false); // 4 others
    const shortJp = enough
      .filter((cc, i) => !(cc === "JP" && i < 5))
      .concat(Array(5).fill("DE") as string[]);
    expect(coverage(make(shortJp)).met).toBe(false); // JP has 5
  });
});

describe("check-gold CLI", () => {
  const script = fileURLToPath(new URL("../scripts/check-gold.ts", import.meta.url));
  const tsx = fileURLToPath(new URL("../../../node_modules/.bin/tsx", import.meta.url));

  it("exits 1 with open flags, 0 once the log resolves them (coverage not required without --stats)", () => {
    const dir = mkdtempSync(join(tmpdir(), "gold-"));
    const gold = join(dir, "gold.jsonl");
    writeFileSync(gold, goldJsonl(TEST_RECORDS));
    const run = (...args: string[]) =>
      spawnSync(tsx, [script, gold, ...args], { encoding: "utf8" });
    const first = run("--write-log");
    expect(first.status).toBe(1);
    expect(first.stdout).toContain(`open flags: ${TEST_EXPECTED_FLAGS.length}`);
    const log = readFileSync(join(dir, "review-log.md"), "utf8");
    writeFileSync(
      join(dir, "review-log.md"),
      log.replaceAll("|  |", "| resolved by the test (not the owner) |"),
    );
    const second = run("--stats");
    expect(second.stdout).toContain("open flags: 0");
    expect(second.status).toBe(1); // coverage not met by 6 test records
    expect(run().status).toBe(0);
  });

  it("exits 2 on a malformed gold line, naming the line", () => {
    const dir = mkdtempSync(join(tmpdir(), "gold-"));
    const gold = join(dir, "gold.jsonl");
    writeFileSync(gold, `${goldJsonl(TEST_RECORDS.slice(0, 1))}{not json\n`);
    const out = spawnSync(tsx, [script, gold], { encoding: "utf8" });
    expect(out.status).toBe(2);
    expect(out.stderr).toContain("gold line 2");
  });
});
