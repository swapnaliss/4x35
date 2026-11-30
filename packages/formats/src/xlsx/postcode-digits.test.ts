// The fixed postcode lengths agree with the committed chromium-i18n snapshot (M2-02): for every
// country of `data/chromium-i18n/`, the digit counts its `zip` pattern accepts (with or without a
// space or hyphen between digits, and no letter in its place) are found; a country with exactly one such count is in the table
// with that count, every other country is absent.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CHROMIUM_POSTCODE_DIGITS } from "./postcode-digits.js";

const DIR = fileURLToPath(new URL("../../../../data/chromium-i18n/", import.meta.url));

/** Digit-only postcode lengths 3..10 that the pattern accepts, allowing one separator anywhere. */
function digitLengths(zip: string): number[] {
  const re = new RegExp(`^(?:${zip})$`);
  const lengths: number[] = [];
  for (let n = 3; n <= 10; n++) {
    const digits = "1".repeat(n);
    const forms = [digits];
    for (let i = 1; i < n; i++) {
      forms.push(
        `${digits.slice(0, i)} ${digits.slice(i)}`,
        `${digits.slice(0, i)}-${digits.slice(i)}`,
      );
    }
    // A pattern that also takes a letter (IE Eircodes) is not a digit-only postcode.
    const lettered = forms.some((f) => re.test(`A${f.slice(1)}`));
    if (!lettered && forms.some((f) => re.test(f))) lengths.push(n);
  }
  return lengths;
}

describe("CHROMIUM_POSTCODE_DIGITS matches the chromium-i18n snapshot", () => {
  it("every country with one digit-only length is listed with it; no other country is", () => {
    const derived: Record<string, number> = {};
    for (const file of readdirSync(DIR).filter((f) => f.endsWith(".json"))) {
      const data = JSON.parse(readFileSync(`${DIR}${file}`, "utf8")) as {
        key: string;
        zip?: string;
      };
      if (!data.zip) continue;
      // US: the ZIP+4 suffix is optional; the 5-digit form is the postcode a cell holds.
      const lengths = digitLengths(data.zip).filter((n) => !(data.key === "US" && n === 9));
      if (lengths.length === 1) derived[data.key] = lengths[0] as number;
    }
    expect(Object.keys(derived).length).toBeGreaterThan(15);
    expect({ ...CHROMIUM_POSTCODE_DIGITS }).toEqual(derived);
  });
});
