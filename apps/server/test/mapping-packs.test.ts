// The mapping screen's pack list (M2-05; BL-01 7301083196): only the latest version of each pack id is
// offered, and a version still on disk resolves when it is named, because a batch may reference it.
import { listPacks } from "@4x35/rulepacks";
import { afterEach, describe, expect, it } from "vitest";
import {
  configurePacks,
  defaultPacks,
  findPack,
  offeredPacks,
  type PackOption,
} from "../src/modules/ingest/mapping/packs.js";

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

let restore: (() => void) | undefined;
afterEach(() => {
  restore?.();
  restore = undefined;
});

describe("mapping pack list: latest version per pack id", () => {
  it("offers core-minimal, then the latest version of each published pack", () => {
    expect(offeredPacks().map((p) => p.ref)).toEqual([
      "core-minimal@0.1.0",
      ...BANKS.map((b) => `${b}@1.1.0`),
    ]);
  });

  it("knows every published version on disk, offered or not", () => {
    const onDisk = listPacks()
      .filter((r) => !r.id.startsWith("_"))
      .map((r) => `${r.id}@${r.version}`);
    expect(defaultPacks().map((p) => p.ref)).toEqual(["core-minimal@0.1.0", ...onDisk]);
    expect(onDisk).toContain("cbpr-plus-generic@1.0.0");
  });

  it("an older version named explicitly still resolves; an unknown one does not", () => {
    for (const b of BANKS) {
      expect(findPack(b, "1.0.0")?.ref).toBe(`${b}@1.0.0`);
      expect(findPack(b, "1.1.0")?.ref).toBe(`${b}@1.1.0`);
    }
    expect(findPack("cbpr-plus-generic", "9.9.9")).toBeUndefined();
    expect(findPack("no-such", "1.0.0")).toBeUndefined();
  });

  it("compares versions by semver precedence and keeps the provider's order", () => {
    const option = (id: string, version: string): PackOption => ({
      id,
      version,
      ref: `${id}@${version}`,
      title: "Synthetic test pack",
      effectiveFrom: null,
      sources: [],
      messageVersions: [{ version: "pain.001.001.09", forms: ["hybrid"] }],
      forms: ["hybrid"],
    });
    restore = configurePacks(() => [
      option("b", "1.9.0"),
      option("a", "0.1.0"),
      option("b", "1.10.0"),
      option("b", "1.10.0-rc.1"),
    ]);
    expect(offeredPacks().map((p) => p.ref)).toEqual(["a@0.1.0", "b@1.10.0"]);
    expect(findPack("b", "1.9.0")?.ref).toBe("b@1.9.0");
  });
});
