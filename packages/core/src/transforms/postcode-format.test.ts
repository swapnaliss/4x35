// postcode-format.<cc>@1 (M2-10): per-country normalisation checked against chromium `zip`.
import { describe, expect, it } from "vitest";
import { POSTCODE_FORMAT_COUNTRIES, postcodeFormatter } from "./postcode-format.js";
import { getTransform } from "./table.js";

const f = (cc: string, s: string) => getTransform(`postcode-format.${cc}`, 1)?.apply(s);

describe("postcode-format", () => {
  it("has an entry for every listed country (each has a chromium zip pattern)", () => {
    for (const cc of POSTCODE_FORMAT_COUNTRIES) {
      expect(postcodeFormatter(cc)).toBeDefined();
      expect(getTransform(`postcode-format.${cc.toLowerCase()}`, 1)).toBeDefined();
    }
    expect(postcodeFormatter("HK")).toBeUndefined();
  });
  it.each([
    ["de", "D-10115", "10115"],
    ["fr", "F-75002", "75002"],
    ["it", "I-20121", "20121"],
    ["es", "E-28013", "28013"],
    ["nl", "NL-1012 AB", "1012 AB"],
    ["nl", "1012ab", "1012 AB"],
    ["be", "B-1000", "1000"],
    ["at", "A-1010", "1010"],
    ["ch", "CH-8001", "8001"],
    ["pt", "P-1100-053", "1100-053"],
    ["br", "01310100", "01310-100"],
    ["gb", "sw1a2aa", "SW1A 2AA"],
    ["gb", "SW1A2AA", "SW1A 2AA"],
  ])("%s: %s -> %s", (cc, from, to) => {
    expect(f(cc, from)).toBe(to);
  });
  it.each([
    ["de", "D-1011"],
    ["de", "X-10115"],
    ["de", "10115"],
    ["br", "0131010"],
    ["br", "01310-100"],
    ["nl", "0123 AB"],
    ["gb", "SW1A 2AA"],
    ["gb", "HELLO"],
    ["fr", "Paris"],
  ])("%s: %s is unchanged (already formatted or not that country's postcode)", (cc, s) => {
    expect(f(cc, s)).toBe(s);
  });
});
