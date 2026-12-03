// M3-10 (`.kiro/specs/accessibility-i18n/` R1, R2): the P-I18N-1 checker and the en-XA pseudo-locale.
import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkSource, leaves } from "../scripts/check-i18n";
import {
  ACCENTS,
  CATALOGUE,
  GROWTH,
  generate,
  PSEUDO_CATALOGUE,
  pseudo,
} from "../scripts/pseudo-locale.mjs";
import { requestedLocale } from "../src/i18n";

const en = JSON.parse(readFileSync(CATALOGUE, "utf8")) as unknown;
const xa = JSON.parse(readFileSync(PSEUDO_CATALOGUE, "utf8")) as unknown;

describe("P-I18N-1 checker", () => {
  const keys = new Set(["a.b"]);
  it("flags JSX text, visible attributes, literal children and unknown keys", () => {
    const bad = `export const A = () => <div title="Hi" aria-label="Go"><p>Hard coded text</p>{"Retry"}{t("x.y")}</div>;`;
    expect(checkSource("bad.tsx", bad, keys).map((f) => f.reason)).toEqual([
      'title="Hi"',
      'aria-label="Go"',
      'JSX text "Hard coded text"',
      'JSX child "Retry"',
      'key "x.y" is not in en.json',
    ]);
  });
  it("accepts keys, class names and symbol-only text", () => {
    const good = `export const A = () => <div className="flex" title={t("a.b")}>· {t("a.b")} → 42</div>;`;
    expect(checkSource("good.tsx", good, keys)).toEqual([]);
  });
});

describe("en-XA pseudo-locale", () => {
  it("the committed en-XA.json equals a fresh generation", () => {
    expect(readFileSync(PSEUDO_CATALOGUE, "utf8")).toBe(generate());
  });
  it("has every key of en.json", () => {
    expect([...leaves(xa)].sort()).toEqual([...leaves(en)].sort());
  });

  // P2: longer by at least 35 %, no ASCII letter left outside placeholders, placeholders kept.
  it("P2: grows ≥ 35 %, accents every letter, keeps {{placeholders}}", () => {
    const word = fc.stringMatching(/^[A-Za-z .,:]{1,40}$/);
    const name = fc.stringMatching(/^[a-z][A-Za-z]{0,8}$/);
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            word,
            name.map((n) => `{{${n}}}`),
          ),
          { minLength: 1 },
        ),
        (parts) => {
          const text = parts.join("");
          const out = pseudo(text);
          expect(out.length).toBeGreaterThanOrEqual(Math.ceil(text.length * GROWTH));
          for (const p of parts.filter((x) => x.startsWith("{{"))) expect(out).toContain(p);
          const outside = out.replace(/\{\{[^}]*\}\}/g, "");
          expect(outside).not.toMatch(/[A-Za-z]/);
        },
      ),
      { numRuns: 200, seed: 3101 },
    );
  });
  it("maps each ASCII letter to one non-ASCII letter", () => {
    expect(Object.keys(ACCENTS)).toHaveLength(52);
    for (const v of Object.values(ACCENTS)) expect(v).toMatch(/^\p{L}$/u);
  });
});

describe("?lng= selection", () => {
  it("picks en-XA from the query or the tab's memory, else en", () => {
    expect(requestedLocale("?lng=en-XA", null)).toBe("en-XA");
    expect(requestedLocale("", "en-XA")).toBe("en-XA");
    expect(requestedLocale("?lng=en", "en-XA")).toBe("en");
    expect(requestedLocale("?lng=fr", null)).toBe("en");
    expect(requestedLocale("", null)).toBe("en");
  });
});
