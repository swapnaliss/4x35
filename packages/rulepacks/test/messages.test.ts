/** AC 3: every vocabulary check and placement finding has its message in the web catalogue `apps/web/src/i18n/en.json` (M1-07 keeps one catalogue). */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CHECK_IDS, CHECKED_AGAINST_KEY, PLACEMENT_CODES, place, VOCABULARY } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { PACKS_DIR } from "../src/index.js";

const CATALOGUE = join(PACKS_DIR, "..", "..", "..", "apps", "web", "src", "i18n", "en.json");

function lookup(tree: unknown, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        node !== null && typeof node === "object"
          ? (node as Record<string, unknown>)[part]
          : undefined,
      tree,
    );
}

describe("en.json rules.* message keys", () => {
  it("the catalogue exists", () => {
    expect(existsSync(CATALOGUE), CATALOGUE).toBe(true);
  });

  const catalogue = existsSync(CATALOGUE)
    ? (JSON.parse(readFileSync(CATALOGUE, "utf8")) as unknown)
    : {};

  it.each(CHECK_IDS)("check %s has a message", (id) => {
    const text = lookup(catalogue, VOCABULARY[id].messageKey);
    expect(typeof text, VOCABULARY[id].messageKey).toBe("string");
  });

  it.each(PLACEMENT_CODES)("placement finding %s has a message", (code) => {
    const key = `rules.placement.${code.replace(".", "_")}`;
    expect(typeof lookup(catalogue, key), key).toBe("string");
  });

  it("place uses the same key shape the catalogue is checked with", () => {
    const out = place(
      { fields: { DstrctNm: "Centro" }, adrLine: [] },
      "pain.001.001.03",
      "structured",
      {
        id: "_unit",
        version: "0.0.1",
        messageVersions: { "pain.001.001.03": { forms: ["structured"], adrLineOverflow: false } },
      },
    );
    expect(out.findings[0]?.messageKey).toBe("rules.placement.element_unavailable_in_version");
  });

  it("has the checked-against label with both params", () => {
    const text = lookup(catalogue, CHECKED_AGAINST_KEY);
    expect(text).toEqual(expect.stringContaining("{{pack}}@{{version}}"));
  });
});
