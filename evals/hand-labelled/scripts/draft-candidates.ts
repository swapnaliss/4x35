/**
 * Draft the hand-labelled candidates (M3-06 scope 2): messy 4 × 35 inputs from this ticket's own
 * templates (`templates.ts`), real places (`places.ts`) and fictional names (`fictional-names.ts`).
 * Deterministic: the same seed gives a byte-identical CSV. No LLM, no network, no `packages/synth`.
 *
 *   npx tsx evals/hand-labelled/scripts/draft-candidates.ts [--seed 20261201] [--out <csv>]
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  CANDIDATE_COLUMNS,
  type CandidateRow,
  CandidateRowSchema,
  codePoints,
  MAX_LINE_LENGTH,
  MAX_LINES,
} from "../schema.js";
import { FICTIONAL_WORDS, SUFFIX_BY_COUNTRY } from "./fictional-names.js";
import { writeCsv } from "./lib/csv.js";
import { OTHER_COUNTRIES, PARSER_COUNTRIES, type Place, placesOf } from "./places.js";
import {
  BUILDING_FORMS,
  COUNTRY_WORDS,
  STREET_FORMS,
  TEMPLATES,
  type Template,
} from "./templates.js";

export const DEFAULT_SEED = 20261201;
/** Candidates per parser country and per other country (14 × 13 + 6 × 6 = 218). */
export const PER_PARSER_COUNTRY = 13;
export const PER_OTHER_COUNTRY = 6;

export const CANDIDATES_PATH = fileURLToPath(new URL("../v1/candidates.csv", import.meta.url));

/** mulberry32: a small seeded PRNG, so the draft is reproducible without a dependency. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = () => number;
const int = (r: Rand, min: number, max: number) => min + Math.floor(r() * (max - min + 1));
function pick<T>(r: Rand, items: readonly T[]): T {
  const item = items[Math.floor(r() * items.length)];
  if (item === undefined) throw new Error("pick: empty list");
  return item;
}

function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

/** Common street-type abbreviations a sender uses for a real street name (SG). */
function abbreviateStreet(street: string): string {
  return street
    .replace(/\bAvenue\b/u, "Ave")
    .replace(/\bRoad\b/u, "Rd")
    .replace(/\bStreet\b/u, "St")
    .replace(/\bBoulevard\b/u, "Blvd");
}

/** Fill every placeholder a template may use, from one place and fresh fictional draws. */
export function buildContext(place: Place, r: Rand): Record<string, string> {
  const cc = place.cc;
  const words = [...FICTIONAL_WORDS];
  const root = pick(r, words);
  const root2 = pick(
    r,
    words.filter((w) => w !== root),
  );
  const root3 = pick(
    r,
    words.filter((w) => w !== root && w !== root2),
  );
  const forms = STREET_FORMS[cc];
  if (!forms) throw new Error(`no street forms for ${cc}`);
  const [full, abbr] = pick(r, forms);
  const street = cc === "SG" ? (place.area ?? "") : full.replace("{R}", root);
  const streetAbbr = cc === "SG" ? abbreviateStreet(street) : abbr.replace("{R}", root);
  const bldg = pick(r, BUILDING_FORMS).replace("{R}", root2);
  const bldg2 = pick(r, BUILDING_FORMS).replace("{R}", root3);
  const second =
    r() < 0.4
      ? ` ${pick(
          r,
          words.filter((w) => w !== root2),
        )}`
      : "";
  const suffix = pick(r, SUFFIX_BY_COUNTRY[cc] ?? ["Ltd"]);
  const country = COUNTRY_WORDS[cc];
  if (!country) throw new Error(`no country words for ${cc}`);
  const area = place.area ?? "";
  return {
    name: `${root2}${second} ${suffix}`,
    street,
    streetAbbr,
    STREET: street.toUpperCase(),
    no: String(int(r, 1, 240)),
    no2: String(int(r, 1, 30)),
    unit: `${int(r, 1, 40)}${pick(r, ["A", "B", "C", "D"])}`,
    unit2: String(int(r, 101, 2899)),
    pobox: String(int(r, 100, 99999)),
    floor: String(int(r, 1, 30)),
    floor2: String(int(r, 1, 25)).padStart(2, "0"),
    ord: ordinal(int(r, 1, 20)),
    letter: pick(r, ["A", "B", "C", "D"]),
    bldg,
    bldg2,
    BLDG: bldg.toUpperCase(),
    pc: place.pc,
    town: place.town,
    TOWN: place.town.toUpperCase(),
    region: place.region,
    rc: place.regionCode ?? "",
    area,
    AREA: area.toUpperCase(),
    areaAbbr: abbreviateStreet(area),
    district: place.district ?? "",
    DISTRICT: (place.district ?? "").toUpperCase(),
    chome: `${int(r, 1, 9)}-${int(r, 1, 20)}-${int(r, 1, 30)}`,
    lr: place.local?.region ?? "",
    lt: place.local?.town ?? "",
    ld: place.local?.district ?? "",
    la: place.local?.area ?? "",
    cn: country[0],
    cnl: country[1],
    CN: country[0].toUpperCase(),
  };
}

/** Placeholders that may legitimately render empty (Tokyo's wards sit directly under the prefecture). */
const MAY_BE_EMPTY = new Set(["lt"]);

/** Render a pattern into input lines. Throws on an unknown or unexpectedly empty placeholder. */
export function render(pattern: string, ctx: Readonly<Record<string, string>>): string[] {
  const text = pattern.replace(/\{(\w+)\}/gu, (_, key: string) => {
    const v = ctx[key];
    if (v === undefined) throw new Error(`unknown placeholder {${key}} in ${pattern}`);
    if (v === "" && !MAY_BE_EMPTY.has(key))
      throw new Error(`empty placeholder {${key}} in ${pattern}`);
    return v;
  });
  return text.split("|");
}

function fits(lines: readonly string[]): boolean {
  return (
    lines.length >= 1 &&
    lines.length <= MAX_LINES &&
    lines.every((l) => l.trim().length > 0 && codePoints(l) <= MAX_LINE_LENGTH)
  );
}

/** Draft every candidate, in country order, ids `c-0001` onwards. */
export function draftCandidates(seed: number = DEFAULT_SEED): CandidateRow[] {
  const r = seededRandom(seed);
  const rows: CandidateRow[] = [];
  const seen = new Set<string>();
  const plan: [string, number][] = [
    ...PARSER_COUNTRIES.map((cc): [string, number] => [cc, PER_PARSER_COUNTRY]),
    ...OTHER_COUNTRIES.map((cc): [string, number] => [cc, PER_OTHER_COUNTRY]),
  ];
  for (const [cc, target] of plan) {
    const templates: Template[] = TEMPLATES.filter((t) => t.cc === cc);
    const places = placesOf(cc);
    if (templates.length === 0 || places.length === 0)
      throw new Error(`no templates/places: ${cc}`);
    for (let k = 0; k < target; k++) {
      const template = templates[k % templates.length] as Template;
      let accepted = false;
      for (let attempt = 0; attempt < 200 && !accepted; attempt++) {
        const place = places[(k + attempt) % places.length] as Place;
        const ctx = buildContext(place, r);
        const lines = render(template.pattern, ctx);
        const key = lines.join("\n");
        if (!fits(lines) || seen.has(key)) continue;
        seen.add(key);
        const name = ctx.name ?? "";
        rows.push(
          CandidateRowSchema.parse({
            id: `c-${String(rows.length + 1).padStart(4, "0")}`,
            country: cc,
            template_id: template.id,
            error_types: template.errors.join(";"),
            name,
            line1: lines[0] ?? "",
            line2: lines[1] ?? "",
            line3: lines[2] ?? "",
            line4: lines[3] ?? "",
          }),
        );
        accepted = true;
      }
      if (!accepted)
        throw new Error(`could not render ${template.id} within ${MAX_LINE_LENGTH} chars`);
    }
  }
  return rows;
}

export function candidatesCsv(rows: readonly CandidateRow[]): string {
  return writeCsv(
    CANDIDATE_COLUMNS,
    rows.map((row) => CANDIDATE_COLUMNS.map((c) => row[c])),
  );
}

function main(argv: readonly string[]): void {
  const arg = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const seed = Number(arg("--seed") ?? DEFAULT_SEED);
  if (!Number.isInteger(seed)) throw new Error("--seed must be an integer");
  const out = arg("--out") ?? CANDIDATES_PATH;
  const rows = draftCandidates(seed);
  writeFileSync(out, candidatesCsv(rows));
  const per = new Map<string, number>();
  for (const row of rows) per.set(row.country, (per.get(row.country) ?? 0) + 1);
  console.log(`draft-candidates: ${rows.length} candidates -> ${out}`);
  console.log([...per].map(([cc, n]) => `${cc} ${n}`).join(" · "));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2));
}
