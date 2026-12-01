/**
 * AC 5: every party name comes from `fictional-names.ts`, and no record carries an email address, a
 * phone number or an IBAN-shaped string. Runs over candidates.csv, gold.jsonl when it exists, and the
 * test fixture.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readCandidates } from "../scripts/export-sheet.js";
import { isFictionalName } from "../scripts/fictional-names.js";
import { parseGold } from "../scripts/import-labels.js";
import { TEST_RECORDS } from "./fixtures/test-labels.js";

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/u;
/** International prefix with 8+ digits, a NANP-style 3-3-4 number, or 10+ digits in a run. */
const PHONE = /(?:\+|\b00)\d[\d\s().-]{7,}\d|\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b|\d{10,}/u;
/** Two letters, two check digits, then 11–30 alphanumerics, with or without groups of 4. */
const IBAN = /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/u;

const GOLD = fileURLToPath(new URL("../v1/gold.jsonl", import.meta.url));
const candidates = readCandidates();
const gold = existsSync(GOLD) ? parseGold(readFileSync(GOLD, "utf8")) : [];

const texts = [
  ...candidates.map((c) => ({ id: c.id, name: c.name, text: Object.values(c).join("\n") })),
  ...[...gold, ...TEST_RECORDS].map((r) => ({ id: r.id, name: r.name, text: JSON.stringify(r) })),
];

describe("synthetic-data check (AC 5)", () => {
  it("every party name is built from the fictional word list", () => {
    expect(texts.filter((t) => !isFictionalName(t.name)).map((t) => `${t.id} ${t.name}`)).toEqual(
      [],
    );
  });

  it("no email address, phone number or IBAN-shaped string", () => {
    const hits = texts.flatMap((t) =>
      [EMAIL, PHONE, IBAN].flatMap((re) => {
        const m = t.text.match(re);
        return m ? [`${t.id}: ${m[0]}`] : [];
      }),
    );
    expect(hits).toEqual([]);
  });

  it("the detectors catch what they look for", () => {
    expect(EMAIL.test("pay@quorvane.de")).toBe(true);
    expect(PHONE.test("+49 30 1234567")).toBe(true);
    expect(PHONE.test("555-123-4567")).toBe(true);
    expect(IBAN.test("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(IBAN.test("GB29NWBK60161331926819")).toBe(true);
    expect(isFictionalName("Quorvane GmbH")).toBe(true);
    expect(isFictionalName("Siemens AG")).toBe(false);
  });
});
