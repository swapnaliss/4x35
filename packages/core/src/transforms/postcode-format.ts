/**
 * `postcode-format.<cc>@1` (ADR 0008): per-country postcode normalisation, driven by the country's
 * chromium-i18n `zip` pattern. Each entry changes a postcode only into a form its country's pattern
 * accepts, and only when the input is the same postcode written another way:
 * - the CEPT country prefix (`D-10115` -> `10115`, `NL-1012 AB` -> `1012 AB`) for the countries in
 *   `CEPT_PREFIXES`;
 * - Brazil's CEP dash (`01310100` -> `01310-100`);
 * - the Netherlands' space and upper-case letters (`1012ab` -> `1012 AB`);
 * - the United Kingdom's upper case and the space before the inward code (`sw1a1aa` -> `SW1A 1AA`).
 * Anything else, including a postcode the pattern rejects, is returned unchanged, so a replay never
 * produces a value the source does not support.
 */
import { zipPattern } from "../structuring/chromium.js";

/** CEPT (European postal) country prefixes written before a postcode, closed list. */
export const CEPT_PREFIXES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  AT: ["A"],
  BE: ["B"],
  CH: ["CH"],
  CZ: ["CZ"],
  DE: ["D"],
  DK: ["DK"],
  ES: ["E"],
  FI: ["FIN"],
  FR: ["F"],
  HU: ["H"],
  IT: ["I"],
  LU: ["L"],
  NL: ["NL"],
  NO: ["N"],
  PL: ["PL"],
  PT: ["P"],
  SE: ["S"],
});

/** The countries with a `postcode-format` entry. */
export const POSTCODE_FORMAT_COUNTRIES: readonly string[] = Object.freeze(
  [...new Set([...Object.keys(CEPT_PREFIXES), "BR", "GB"])].sort(),
);

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A function that normalises one country's postcode, or undefined when it has no `zip` pattern. */
export function postcodeFormatter(alpha2: string): ((text: string) => string) | undefined {
  const zip = zipPattern(alpha2);
  if (zip === undefined) return undefined;
  const valid = new RegExp(`^(?:${zip})$`);
  const prefixes = CEPT_PREFIXES[alpha2] ?? [];
  const prefixed =
    prefixes.length > 0 ? new RegExp(`^(?:${prefixes.map(escapeRegExp).join("|")})-(.+)$`) : null;

  const shape = (code: string): string => {
    if (alpha2 === "BR") {
      const m = /^(\d{5})-?(\d{3})$/.exec(code);
      return m ? `${m[1]}-${m[2]}` : code;
    }
    if (alpha2 === "NL") {
      const m = /^([1-9]\d{3}) ?([A-Za-z]{2})$/.exec(code);
      return m ? `${m[1]} ${(m[2] ?? "").toUpperCase()}` : code;
    }
    if (alpha2 === "GB") {
      const upper = code.toUpperCase();
      const m = /^([A-Z0-9]{2,4}) ?(\d[A-Z]{2})$/.exec(upper);
      return m ? `${m[1]} ${m[2]}` : code;
    }
    return code;
  };

  return (text: string): string => {
    let code = text;
    const m = prefixed?.exec(code);
    if (m?.[1] !== undefined) code = m[1];
    const out = shape(code);
    return out !== text && valid.test(out) ? out : text;
  };
}
