/**
 * Country detection (M2-10, pure; ADR 0007 step 1). Replaces M1-07's country-only rule.
 *
 * Signals, strongest first, over `nfc(recordInput(originalLines))` (offsets are UTF-16 units):
 * 1. **mapped**: a field the file itself labels as the country: the line at `countryLine` (a CSV
 *    country column, a pain.001 `Ctry` element), or the `CC` of an MT101 option F `3/CC/...` line.
 * 2. **line**: an ISO code, chromium-i18n name or alias on the last two non-empty lines: a whole line
 *    (any case), the text after a line's last comma (codes in upper case), or the last
 *    whitespace-separated token of the last line (upper case). After a comma, a token that is also a
 *    subdivision of a country writing `town, subdivision` (US `CA`, `GEORGIA`) is not a signal.
 * 3. **postcode** (only when 1 and 2 give nothing): a token on the last two lines whose shape matches
 *    exactly one country's chromium `zip` pattern (case-sensitive, with at least one digit); a CEPT
 *    prefix (`D-10115`) narrows to its country, and a subdivision code just before it narrows to
 *    countries that have it (`CA 90001`). Tokens many countries share are ignored; every token unique
 *    to one country must name the same country, else there is no shape signal.
 *
 * A mapped or line signal yields `span` provenance when the text is already the alpha-2 code, else
 * `transform` through `country-alias@1`. A postcode shape yields `inferred` (`country.postcode-shape`).
 * Explicit signals naming different countries: no `Ctry`, finding `country.conflict`. No signal: no
 * `Ctry`, finding `country.unknown`. Nothing is taken from a hint without a span, a default or a guess.
 */
import type { Candidate, Finding } from "../proposal.js";
import { nfc } from "../provenance.js";
import { ISO_3166_ALPHA2 } from "../rules/country-codes.js";
import { aliasKey, resolveCountry } from "../transforms/country-alias.js";
import { CEPT_PREFIXES } from "../transforms/postcode-format.js";
import { CHROMIUM_KEYS, chromiumRecord, countryFormat } from "./chromium.js";

export const COUNTRY_CONFLICT = "country.conflict";
export const COUNTRY_UNKNOWN = "country.unknown";
export const POSTCODE_SHAPE_RULE = "country.postcode-shape";

export interface CountryInput {
  readonly originalLines: readonly string[];
  /** Index into `originalLines` of a line the file labels as the country, or null. */
  readonly countryLine?: number | null | undefined;
  /** MT101 option F: lines carry `1/`, `2/`, `3/` codes and `3/CC/` names the country. */
  readonly mtOptionF?: boolean | undefined;
  /**
   * The record's party name, stored apart from its lines (M2-14). Used only to keep a line that
   * repeats the name out of the LLM request; never proposed.
   */
  readonly partyName?: string | null | undefined;
}

export type CountrySignalSource = "mapped" | "line" | "postcode";

export interface CountrySignal {
  readonly source: CountrySignalSource;
  /** `[start, end)` into the NFC record input. */
  readonly start: number;
  readonly end: number;
  readonly alpha2: string;
  /** How the span writes the country. */
  readonly written: "alpha2" | "alpha3" | "name" | "alias" | "postcode";
}

export type CountryOutcome = "proposed" | "conflict" | "unknown";

export interface CountryDetection {
  readonly outcome: CountryOutcome;
  readonly country: string | null;
  readonly signals: readonly CountrySignal[];
  /** The `Ctry` candidate when `outcome` is `proposed`, else null. */
  readonly candidate: Candidate | null;
  /** `country.conflict` or `country.unknown`, else null. */
  readonly finding: Finding | null;
}

interface Line {
  readonly index: number;
  /** Trimmed bounds in the NFC input. */
  readonly start: number;
  readonly end: number;
}

const CTRY = { element: "Ctry", index: 0 } as const;

/** The trimmed bounds of every original line in the NFC input (NFC never composes across "\n"). */
export function lineBounds(originalLines: readonly string[]): Line[] {
  const out: Line[] = [];
  let at = 0;
  originalLines.forEach((raw, index) => {
    const line = nfc(raw);
    let s = 0;
    let e = line.length;
    while (s < e && /\s/u.test(line[s] ?? "")) s++;
    while (e > s && /\s/u.test(line[e - 1] ?? "")) e--;
    out.push({ index, start: at + s, end: at + e });
    at += line.length + 1;
  });
  return out;
}

const isUpperToken = (t: string) => t === t.toUpperCase() && /\p{L}/u.test(t);

/** Tokens written after a comma that are subdivisions of countries that write `town, subdivision`. */
const SUBDIVISIONS_AFTER_COMMA: ReadonlySet<string> = new Set(
  CHROMIUM_KEYS.flatMap((cc) => {
    const f = countryFormat(cc);
    if (!f?.fmt.includes("%C, %S")) return [];
    return [...f.subKeys, ...f.subNames].map(aliasKey);
  }),
);

function resolveAt(text: string, s: number, e: number, upperCodes: boolean) {
  const token = text.slice(s, e);
  const r = resolveCountry(token);
  if (!r) return undefined;
  if (upperCodes && (r.kind === "alpha2" || r.kind === "alpha3") && !isUpperToken(token)) {
    return undefined;
  }
  return r;
}

function trim(text: string, s: number, e: number): [number, number] {
  let a = s;
  let b = e;
  while (a < b && /\s/u.test(text[a] ?? "")) a++;
  while (b > a && /\s/u.test(text[b - 1] ?? "")) b--;
  return [a, b];
}

function lineSignal(text: string, line: Line, isLast: boolean): CountrySignal | undefined {
  const { start: s, end: e } = line;
  if (s >= e) return undefined;
  const whole = resolveAt(text, s, e, false);
  if (whole) return { source: "line", start: s, end: e, alpha2: whole.alpha2, written: whole.kind };
  const body = text.slice(s, e);
  const comma = body.lastIndexOf(",");
  if (comma >= 0) {
    const [ts, te] = trim(text, s + comma + 1, e);
    if (ts < te && !SUBDIVISIONS_AFTER_COMMA.has(aliasKey(text.slice(ts, te)))) {
      const r = resolveAt(text, ts, te, true);
      if (r) return { source: "line", start: ts, end: te, alpha2: r.alpha2, written: r.kind };
    }
  }
  if (isLast) {
    const m = /\s(\S+)$/u.exec(body);
    if (m?.[1] !== undefined) {
      const ts = e - m[1].length;
      const token = m[1];
      // A token right after a comma was judged by the comma rule above (subdivisions included).
      const afterComma = body
        .slice(0, body.length - token.length)
        .trimEnd()
        .endsWith(",");
      if (isUpperToken(token) && !afterComma) {
        const r = resolveAt(text, ts, e, true);
        if (r) return { source: "line", start: ts, end: e, alpha2: r.alpha2, written: r.kind };
      }
    }
  }
  return undefined;
}

function mappedSignals(text: string, input: CountryInput, lines: readonly Line[]): CountrySignal[] {
  const out: CountrySignal[] = [];
  const at = input.countryLine;
  if (at !== null && at !== undefined) {
    const line = lines[at];
    if (line && line.start < line.end) {
      const r = resolveCountry(text.slice(line.start, line.end));
      if (r) {
        out.push({
          source: "mapped",
          start: line.start,
          end: line.end,
          alpha2: r.alpha2,
          written: r.kind,
        });
      }
    }
  }
  if (input.mtOptionF) {
    for (const line of lines) {
      const m = /^3\/([A-Z]{2})(?:\/|$)/.exec(text.slice(line.start, line.end));
      if (!m?.[1] || !ISO_3166_ALPHA2.has(m[1])) continue;
      out.push({
        source: "mapped",
        start: line.start + 2,
        end: line.start + 4,
        alpha2: m[1],
        written: "alpha2",
      });
    }
  }
  return out;
}

interface ShapeMatcher {
  readonly country: string;
  readonly re: RegExp;
  readonly cept: boolean;
}

const BOUND_BEFORE = "(?<![A-Za-z0-9])";
const BOUND_AFTER = "(?![A-Za-z0-9])";

/** One matcher per country with a zip pattern, plus one per CEPT prefix. Built once. */
const SHAPES: readonly ShapeMatcher[] = (() => {
  const out: ShapeMatcher[] = [];
  for (const cc of CHROMIUM_KEYS) {
    if (!ISO_3166_ALPHA2.has(cc)) continue;
    const zip = chromiumRecord(cc)?.zip;
    if (!zip) continue;
    out.push({
      country: cc,
      re: new RegExp(`${BOUND_BEFORE}(?:${zip})${BOUND_AFTER}`, "g"),
      cept: false,
    });
    for (const p of CEPT_PREFIXES[cc] ?? []) {
      out.push({
        country: cc,
        re: new RegExp(`${BOUND_BEFORE}${p}-(?:${zip})${BOUND_AFTER}`, "g"),
        cept: true,
      });
    }
  }
  return out;
})();

interface ShapeHit {
  readonly start: number;
  readonly end: number;
  readonly countries: Set<string>;
  readonly cept: Set<string>;
}

function hasSubKey(cc: string, token: string): boolean {
  const key = token.replace(/,$/, "").toUpperCase();
  return key.length > 0 && (countryFormat(cc)?.subKeys ?? []).some((k) => k.toUpperCase() === key);
}

function postcodeSignal(text: string, lines: readonly Line[]): CountrySignal | undefined {
  const hits = new Map<string, ShapeHit>();
  for (const line of lines) {
    const body = text.slice(line.start, line.end);
    for (const shape of SHAPES) {
      shape.re.lastIndex = 0;
      for (const m of body.matchAll(shape.re)) {
        // A postcode shape holds a digit: letter-only patterns would match ordinary words.
        if (!/\d/.test(m[0])) continue;
        const start = line.start + (m.index ?? 0);
        const end = start + m[0].length;
        const k = `${start}:${end}`;
        const hit = hits.get(k) ?? { start, end, countries: new Set(), cept: new Set() };
        hit.countries.add(shape.country);
        if (shape.cept) hit.cept.add(shape.country);
        hits.set(k, hit);
      }
    }
  }
  const all = [...hits.values()].sort((a, b) => a.start - b.start || b.end - a.end);
  const narrowedOf = new Map<ShapeHit, Set<string>>();
  for (const h of all) {
    let countries = h.cept.size > 0 ? new Set(h.cept) : new Set(h.countries);
    // A subdivision code right before the postcode (`CA 90001`) narrows to countries that have it.
    const before = /(\S+)\s+$/u.exec(text.slice(0, h.start).split("\n").at(-1) ?? "")?.[1];
    if (before !== undefined && countries.size > 1) {
      const narrowed = [...countries].filter((cc) => hasSubKey(cc, before));
      if (narrowed.length > 0) countries = new Set(narrowed);
    }
    narrowedOf.set(h, countries);
  }
  const inside = (a: ShapeHit, b: ShapeHit) =>
    a !== b && b.start <= a.start && a.end <= b.end && b.end - b.start > a.end - a.start;
  // A hit unique to one country is dropped when the text it adds around a shorter hit is a
  // subdivision code of that hit's countries (Somalia's `AA 12345` over `CA 90001`).
  let unique = all.filter((h) => {
    if (narrowedOf.get(h)?.size !== 1) return false;
    return !all.some((i) => {
      if (!inside(i, h)) return false;
      const extra = text.slice(h.start, i.start).trim() || text.slice(i.end, h.end).trim();
      return [...(narrowedOf.get(i) ?? [])].some((cc) => hasSubKey(cc, extra));
    });
  });
  // A unique hit inside a longer unique hit is part of that postcode (`SW1A` in `SW1A 2AA`).
  unique = unique.filter((h) => !unique.some((o) => inside(h, o)));
  // Hits many countries share say nothing; every remaining hit must name the same country.
  const countriesOf = (h: ShapeHit) => narrowedOf.get(h) ?? new Set<string>();
  const named = new Set(unique.flatMap((h) => [...countriesOf(h)]));
  const first = unique[0];
  if (named.size !== 1 || !first) return undefined;
  return {
    source: "postcode",
    start: first.start,
    end: first.end,
    alpha2: [...named][0] as string,
    written: "postcode",
  };
}

function candidateOf(text: string, s: CountrySignal): Candidate {
  const source = { start: s.start, end: s.end };
  if (s.source === "postcode") {
    return {
      element: "Ctry",
      value: s.alpha2,
      provenance: { kind: "inferred", ruleId: POSTCODE_SHAPE_RULE, from: { span: source } },
    };
  }
  if (text.slice(s.start, s.end) === s.alpha2) {
    return { element: "Ctry", value: s.alpha2, provenance: { kind: "span", span: source } };
  }
  return {
    element: "Ctry",
    value: s.alpha2,
    provenance: { kind: "transform", transform: { id: "country-alias", version: 1 }, source },
  };
}

/** Detects the record's country from its own text and builds the `Ctry` candidate. */
export function detectCountry(input: CountryInput): CountryDetection {
  const text = nfc(input.originalLines.join("\n"));
  const lines = lineBounds(input.originalLines);
  const mapped = mappedSignals(text, input, lines);
  const mappedLine = input.countryLine ?? -1;
  const tail = lines.filter((l) => l.start < l.end && l.index !== mappedLine).slice(-2);
  const lineSignals = tail.flatMap((l, i) => {
    if (input.mtOptionF && /^3\//.test(text.slice(l.start, l.end))) return [];
    const s = lineSignal(text, l, i === tail.length - 1);
    return s ? [s] : [];
  });
  const explicit = [...mapped, ...lineSignals];
  const countries = [...new Set(explicit.map((s) => s.alpha2))];

  if (countries.length > 1) {
    return {
      outcome: "conflict",
      country: null,
      signals: explicit,
      candidate: null,
      finding: {
        ruleId: COUNTRY_CONFLICT,
        severity: "warn",
        target: CTRY,
        message: `The address names more than one country (${countries.sort().join(", ")}); Ctry is left for review.`,
      },
    };
  }
  if (countries.length === 1) {
    // Prefer a mapped field, then a span that already is the code.
    const chosen =
      explicit.find((s) => s.source === "mapped") ??
      explicit.find((s) => text.slice(s.start, s.end) === s.alpha2) ??
      explicit[0];
    if (chosen) {
      return {
        outcome: "proposed",
        country: chosen.alpha2,
        signals: explicit,
        candidate: candidateOf(text, chosen),
        finding: null,
      };
    }
  }
  const shape = postcodeSignal(text, tail);
  if (shape) {
    return {
      outcome: "proposed",
      country: shape.alpha2,
      signals: [shape],
      candidate: candidateOf(text, shape),
      finding: null,
    };
  }
  return {
    outcome: "unknown",
    country: null,
    signals: [],
    candidate: null,
    finding: {
      ruleId: COUNTRY_UNKNOWN,
      severity: "warn",
      target: CTRY,
      message: "No country could be read from the address; Ctry is left for review.",
    },
  };
}
