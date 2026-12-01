// The mapping screen's pure helpers and its copy (M2-05 AC 8): the swap on choosing a taken input,
// the checks made before sending, and every i18n key the route and features/mapping use exists in
// en.json (the literal-text check itself is no-literal-strings.test.ts, which covers features/).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assignRole, checkRoles, REASON_LABEL, ROLE_LABEL } from "../src/features/mapping/roles";
import { i18n } from "../src/i18n";
import { TARGET_ROLES, type TargetRole } from "../src/lib/api";

const SRC = join(import.meta.dirname, "..", "src");
const FILES = [
  join(SRC, "routes", "batches", "$batchId", "mapping.tsx"),
  ...readdirSync(join(SRC, "features", "mapping")).map((f) => join(SRC, "features", "mapping", f)),
];

describe("mapping roles", () => {
  it("choosing an input another column holds swaps the two columns' inputs", () => {
    const roles: TargetRole[] = ["name", "town", "postcode", "ignore"];
    expect(assignRole(roles, 1, "postcode")).toEqual({
      roles: ["name", "postcode", "town", "ignore"],
      swappedWith: 2,
    });
    expect(assignRole(roles, 3, "country")).toEqual({
      roles: ["name", "town", "postcode", "country"],
    });
    // `Not read` is never swapped: any number of columns may be ignored.
    expect(assignRole(["ignore", "town"], 1, "ignore")).toEqual({ roles: ["ignore", "ignore"] });
  });

  it("checks: an address part or the country is needed; address lines have no gap", () => {
    expect(checkRoles(["name", "ignore"])).toBe("mapRequired");
    expect(checkRoles(["name", "country"])).toBe("ok");
    expect(checkRoles(["addressLine1", "addressLine2"])).toBe("ok");
    expect(checkRoles(["addressLine2", "town"])).toBe("addressOrder");
    expect(checkRoles(["addressLine1", "addressLine3"])).toBe("addressOrder");
  });

  it("every role and reason has a label in en.json", () => {
    for (const r of TARGET_ROLES) expect(i18n.exists(ROLE_LABEL[r]), r).toBe(true);
    for (const k of Object.values(REASON_LABEL)) expect(i18n.exists(k), k).toBe(true);
  });
});

describe("mapping copy (AC 8)", () => {
  it('every t("…") key in the route and features/mapping exists in en.json', () => {
    const keys = new Set<string>();
    for (const f of FILES) {
      for (const m of readFileSync(f, "utf8").matchAll(/\bt\(\s*"([a-zA-Z0-9.]+)"/g)) {
        if (m[1]) keys.add(m[1]);
      }
    }
    expect(keys.size).toBeGreaterThan(30);
    expect(
      [...keys].filter((k) => typeof i18n.getResource("en", "translation", k) !== "string"),
    ).toEqual([]);
  });
});
