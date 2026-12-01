// Property checkers for S2–S4 (M2-24). They re-derive each rule from the gold row and the lists;
// the IBAN check uses BigInt, independent of src/iban.ts.
import { countryOfText } from "../lists/countries.js";
import {
  COMPANY_STEMS,
  COMPANY_WORDS,
  FAMILY_LATIN,
  GIVEN_LATIN,
  LEGAL_FORMS,
  PERSON_LISTS,
} from "../lists/names.js";
import type { DemoSet, GoldRow } from "../src/generate.js";
import { surfaceForm } from "../src/render.js";
import type { Element } from "../templates/index.js";

/** S2: every gold element's surface form occurs inside one line; Ctry text names the country. */
export function s2Violations(row: GoldRow): string[] {
  const out: string[] = [];
  for (const [el, value] of Object.entries(row.elements) as [Element, string][]) {
    const surface = surfaceForm(el, value, row.renderOps);
    if (surface === "" || !row.lines.some((l) => l.includes(surface)))
      out.push(`${row.id} ${el} "${surface}" not in lines`);
    if (el === "Ctry" && countryOfText(surface) !== value)
      out.push(`${row.id} Ctry text "${surface}" is not ${value}`);
  }
  return out;
}

/** S3: 1..4 lines, each at most 35 code points. */
export function s3Violations(id: string, lines: readonly string[]): string[] {
  const out: string[] = [];
  if (lines.length < 1 || lines.length > 4) out.push(`${id} has ${lines.length} lines`);
  for (const l of lines) if ([...l].length > 35) out.push(`${id} line of ${[...l].length}: ${l}`);
  return out;
}

/** ISO 7064 MOD 97-10 with BigInt. */
export function ibanOk(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(iban)) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  const digits = [...moved]
    .map((c) => (/[A-Z]/.test(c) ? String(c.charCodeAt(0) - 55) : c))
    .join("");
  return BigInt(digits) % 97n === 1n;
}

const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();

/** S4: IBANs pass mod-97; names are built from the synthetic lists only. */
export function s4Violations(set: DemoSet): string[] {
  const out: string[] = [];
  const accounts = [
    ...set.rows.map((r) => [r.id, r.account] as const),
    ...set.payments.map((p) => [p.endToEndId, p.account] as const),
  ];
  for (const [id, a] of accounts)
    if (/^[A-Z]{2}/.test(a) && !ibanOk(a)) out.push(`${id} IBAN ${a} fails mod-97`);
  for (const r of set.rows) {
    const { kind, script, parts } = r.nameParts;
    if (kind === "person") {
      const lists = PERSON_LISTS[script];
      const [given = "", family = ""] = parts;
      if (
        !(lists.given as readonly string[]).includes(given) ||
        !(lists.family as readonly string[]).includes(family)
      ) {
        out.push(`${r.id} person name parts not in lists`);
      }
      const expected =
        script === "ja" || script === "ko" ? `${family}${given}` : `${given} ${family}`;
      if (norm(r.name) !== norm(expected)) out.push(`${r.id} name "${r.name}" is not its parts`);
    } else {
      const [stem = "", word = "", legal = ""] = parts;
      const forms = LEGAL_FORMS[r.country] ?? [];
      if (
        !(COMPANY_STEMS as readonly string[]).includes(stem) ||
        !(COMPANY_WORDS as readonly string[]).includes(word) ||
        !forms.includes(legal)
      ) {
        out.push(`${r.id} company name parts not in lists`);
      }
      if (norm(r.name) !== norm(`${stem} ${word} ${legal}`))
        out.push(`${r.id} name "${r.name}" is not its parts`);
    }
    for (const op of r.renderOps) {
      if (op.op !== "care-of") continue;
      const [given = "", family = ""] = op.text.replace(/^C\/O /, "").split(" ");
      if (
        !(GIVEN_LATIN as readonly string[]).includes(given) ||
        !(FAMILY_LATIN as readonly string[]).includes(family)
      ) {
        out.push(`${r.id} C/O name not in lists`);
      }
    }
  }
  return out;
}
