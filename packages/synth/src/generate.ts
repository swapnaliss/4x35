/**
 * The generator (M2-24): gold rows first, then rendered lines, then the link cases and payments.
 * Pure and deterministic: `generate(seed, rows)` depends on nothing but its arguments.
 */
import { COUNTRIES, COUNTRY_BY_CODE } from "../lists/countries.js";
import {
  COMPANY_STEMS,
  COMPANY_WORDS,
  LEGAL_FORMS,
  type NameScript,
  PERSON_LISTS,
} from "../lists/names.js";
import type { Element, Script, Sources } from "../templates/index.js";
import { templateOf } from "../templates/registry.js";
import { ibanOf, randomBban } from "./iban.js";
import { RenderError, type RenderOp, render } from "./render.js";
import { createRng, type Rng } from "./rng.js";

export const GENERATOR_VERSION = "1";

/** Countries in the order of the ticket (scope 3); the first ten get 20 rows at 500, the rest 15. */
export const COUNTRY_ORDER: readonly string[] = COUNTRIES.map((c) => c.code);

export type LinkStatus = "matched" | "ambiguous" | "none";

export interface NameParts {
  readonly kind: "person" | "company";
  /** `latin`, or the script of the name lists used. */
  readonly script: NameScript;
  /** person: [given, family]; company: [stem, word, legal form]. */
  readonly parts: readonly string[];
}

export interface GoldRow {
  readonly id: string;
  readonly country: string;
  readonly form: "structured";
  readonly name: string;
  readonly nameParts: NameParts;
  readonly account: string;
  readonly elements: Partial<Record<Element, string>>;
  readonly sources: Sources;
  readonly lines: readonly string[];
  readonly renderOps: readonly RenderOp[];
  readonly link: { readonly status: LinkStatus; readonly endToEndId: string };
}

export interface Payment {
  readonly endToEndId: string;
  readonly country: string;
  readonly account: string;
  readonly name: string;
  readonly lines: readonly string[];
  /** Amount in cents. */
  readonly cents: number;
}

export interface DemoSet {
  readonly seed: number;
  readonly rows: readonly GoldRow[];
  readonly payments: readonly Payment[];
}

/** Row i's country: passes over COUNTRY_ORDER, each pass listing the countries with quota left. */
export function countrySequence(rows: number): string[] {
  const quota = (cc: string): number => ((COUNTRY_BY_CODE.get(cc)?.weight ?? 1) === 2 ? 20 : 15);
  const seq: string[] = [];
  for (let pass = 0; seq.length < rows; pass++) {
    const before = seq.length;
    for (const cc of COUNTRY_ORDER) {
      if (seq.length >= rows) break;
      if (pass < quota(cc) || rows > 500) seq.push(cc);
    }
    if (seq.length === before) break;
  }
  return seq;
}

function drawPerson(rng: Rng, script: NameScript): { name: string; parts: NameParts } {
  const lists = PERSON_LISTS[script];
  const given = rng.pick(lists.given);
  const family = rng.pick(lists.family);
  // Japanese and Korean names are written family name first, without a space.
  const name = script === "ja" || script === "ko" ? `${family}${given}` : `${given} ${family}`;
  return { name, parts: { kind: "person", script, parts: [given, family] } };
}

function drawCompany(rng: Rng, country: string): { name: string; parts: NameParts } {
  const legal = LEGAL_FORMS[country] ?? ["Ltd"];
  for (;;) {
    const parts = [rng.pick(COMPANY_STEMS), rng.pick(COMPANY_WORDS), rng.pick(legal)];
    const name = parts.join(" ");
    if ([...name].length <= 35) return { name, parts: { kind: "company", script: "latin", parts } };
  }
}

function drawName(
  rng: Rng,
  country: string,
  script: Script | undefined,
): { name: string; parts: NameParts } {
  if (script === "ru") return drawPerson(rng, "ru");
  if (script === "ja" || script === "ko")
    return rng.chance(0.7) ? drawPerson(rng, script) : drawCompany(rng, country);
  if ((script === "hi" || script === "ar") && rng.chance(0.5)) return drawPerson(rng, script);
  return rng.chance(0.5) ? drawPerson(rng, "latin") : drawCompany(rng, country);
}

/** An account: an IBAN where the country has one, else a domestic number (no leading zero). */
export function drawAccount(rng: Rng, country: string): string {
  const facts = COUNTRY_BY_CODE.get(country);
  if (!facts) throw new Error(`unknown country ${country}`);
  if (facts.iban) return ibanOf(country, randomBban(rng, facts.iban.bban));
  return String(rng.range(1, 9)) + rng.digits(facts.accountDigits - 1);
}

/** The chance a row of a template with `script` in its list is drawn in that script. */
const SCRIPT_CHANCE: Readonly<Record<Script, number>> = {
  ja: 0.4,
  hi: 0.3,
  ar: 0.35,
  ru: 0.12,
  ko: 1,
};

/** How many ambiguous pairs and `none` parties a set of `rows` gets (6 each at 500). */
export function linkCaseCount(rows: number): number {
  return rows < 50 ? 0 : Math.max(1, Math.round((6 * rows) / 500));
}

interface Mutable {
  id: string;
  country: string;
  name: string;
  nameParts: NameParts;
  account: string;
  rest: Pick<GoldRow, "elements" | "sources" | "lines" | "renderOps">;
  status: LinkStatus;
  endToEndId: string;
  /** For the second row of an ambiguous pair: the first row, whose payment it shares. */
  pairedWith?: Mutable;
  paymentAccount: string;
}

/** The largest set (M3-08's 20,000-row load files). */
export const MAX_ROWS = 20_000;

export function generate(seed: number, rows: number): DemoSet {
  if (!Number.isInteger(rows) || rows < 1 || rows > MAX_ROWS)
    throw new RangeError(`rows must be 1..${MAX_ROWS}`);
  // Ids keep 4 digits up to 9,999 rows (the demo set stays byte-identical); larger sets use 5.
  const width = rows > 9999 ? 5 : 4;
  const root = createRng(seed >>> 0);
  const sequence = countrySequence(rows);
  const draft: Mutable[] = sequence.map((country, i) => {
    const id = `r${String(i + 1).padStart(width, "0")}`;
    const rng = root.fork(id);
    const tpl = templateOf(country);
    const script = tpl.scripts.find((s) => rng.chance(SCRIPT_CHANCE[s]));
    const poBox = rng.chance(0.08);
    // Gold first: the template draws the elements, then the name and the account.
    const { name, parts } = drawName(rng, country, script);
    const account = drawAccount(rng, country);
    const careOf = drawPerson(rng, "latin").name;
    // A draft whose shortest layout still does not fit 4 x 35 is redrawn (never cut).
    let rendered: ReturnType<typeof render> | undefined;
    for (let attempt = 0; rendered === undefined; attempt++) {
      const d = tpl.draw({ rng, poBox, ...(script && script !== "ru" ? { script } : {}) });
      try {
        rendered = render(
          {
            id,
            country,
            draft: d,
            name,
            account,
            careOf,
            ...(script === "ru" ? { nameScript: "ru" as const } : {}),
          },
          tpl,
          rng,
        );
      } catch (e) {
        if (!(e instanceof RenderError) || attempt >= 15) throw e;
      }
    }
    return {
      id,
      country,
      name,
      nameParts: parts,
      account,
      rest: rendered,
      status: "matched",
      endToEndId: `E2E-${id}`,
      paymentAccount: account,
    };
  });

  // Accounts are unique across the master list before the deliberate duplicates are made.
  const accounts = new Set<string>();
  const linkRng = root.fork("links");
  for (const r of draft) {
    while (accounts.has(r.account)) r.account = drawAccount(linkRng, r.country);
    r.paymentAccount = r.account;
    accounts.add(r.account);
  }

  const cases = linkCaseCount(rows);
  const noNameOrAccountInLines = (r: Mutable) =>
    !r.rest.renderOps.some((o) => o.op === "name-in-lines" || o.op === "account-in-lines");
  const free = () =>
    draft.filter((r) => r.status === "matched" && !r.pairedWith && noNameOrAccountInLines(r));
  // Ambiguous: two master records with the same account and a name that differs only in case and
  // spacing, so a payment to that account matches both.
  for (let k = 0; k < cases; k++) {
    const firsts = free().filter((r) => r.nameParts.script === "latin");
    const first = firsts.length > 0 ? linkRng.pick(firsts) : undefined;
    if (!first) break;
    const seconds = free().filter(
      (r) => r !== first && r.country === first.country && r.nameParts.script === "latin",
    );
    const second = seconds.length > 0 ? linkRng.pick(seconds) : undefined;
    if (!second) continue;
    const upper = first.name.toUpperCase();
    const variant = (first.name === upper ? first.name.toLowerCase() : upper).replace(" ", "  ");
    second.account = first.account;
    second.paymentAccount = first.account;
    second.name = variant;
    second.nameParts = first.nameParts;
    first.status = "ambiguous";
    second.status = "ambiguous";
    second.endToEndId = first.endToEndId;
    second.pairedWith = first;
  }
  // None: the payment to this party uses an account that no master record has.
  for (let k = 0; k < cases; k++) {
    const pool = free();
    if (pool.length === 0) break;
    const r = linkRng.pick(pool);
    let other = drawAccount(linkRng, r.country);
    while (accounts.has(other)) other = drawAccount(linkRng, r.country);
    accounts.add(other);
    r.paymentAccount = other;
    r.status = "none";
  }

  const amountRng = root.fork("amounts");
  const payments: Payment[] = [];
  for (const r of draft) {
    if (r.pairedWith) continue;
    payments.push({
      endToEndId: r.endToEndId,
      country: r.country,
      account: r.paymentAccount,
      name: r.name,
      lines: r.rest.lines,
      cents: amountRng.range(50_000, 900_000),
    });
  }
  const goldRows: GoldRow[] = draft.map((r) => ({
    id: r.id,
    country: r.country,
    form: "structured",
    name: r.name,
    nameParts: r.nameParts,
    account: r.account,
    elements: r.rest.elements,
    sources: r.rest.sources,
    lines: r.rest.lines,
    renderOps: r.rest.renderOps,
    link: { status: r.status, endToEndId: r.endToEndId },
  }));
  return { seed, rows: goldRows, payments };
}
