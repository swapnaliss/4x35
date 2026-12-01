// P-DS-1..P-DS-4 (M2-11, `.kiro/specs/dataset-lookup/design.md`): fast-check over generated lookup
// results and inputs, 500+ runs each. Each property also fails on a planted bug (seeds 1101–1104).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { stableStringify } from "../json.js";
import { buildProposal, type Candidate } from "../proposal.js";
import type { Span } from "../provenance.js";
import { latinAscii } from "../transforms/latin-ascii.js";
import {
  DATASET_AMBIGUOUS,
  DATASET_NO_MATCH,
  type DatasetHits,
  exactForm,
  foldedForm,
  type GeonamesPlace,
  type JpPostRecord,
  resolveDatasetCandidates,
  townBase,
  townBaseRoman,
} from "./datasets.js";
import type { DatasetOutcome, DatasetRequest } from "./pipeline.js";

const RUNS = 500;
const PACK = { id: "core-minimal", version: "0.1.0" };
const GN = "geonames-postal@2026-11-24.2192f2f6db21";
const JPV = "japanpost-roman@2026-11-24.21bcdd0557e0";

type Resolver = (request: DatasetRequest, hits: DatasetHits) => DatasetOutcome;

// ------------------------------------------------------------------------------------------------
// Generators

/** Places with accents, spaces, ß and hyphens, so the exact and folded levels differ. */
const PLACES = [
  "Berlin",
  "München",
  "Köln",
  "Göttingen",
  "Düsseldorf",
  "Frankfurt am Main",
  "Saint-Étienne",
  "Orléans",
  "Málaga",
  "Córdoba",
  "Gießen",
  "Paris",
  "Ålesund",
  "Nürnberg",
];
const COUNTRIES = ["DE", "FR", "ES", "IT", "US", "IN", "AT"];

/** How the input writes the town relative to a place. */
const writtenForm = (p: string, how: number): string => {
  switch (how) {
    case 0:
      return p;
    case 1:
      return p.toUpperCase();
    case 2:
      return latinAscii(p).toUpperCase();
    case 3:
      return p.replace(/ü/g, "ue").replace(/ö/g, "oe").toUpperCase();
    case 4:
      return `  ${p.toLowerCase().replace(/ /g, "  ")}`;
    default:
      return "Musterstadt";
  }
};

interface Scenario {
  readonly request: DatasetRequest;
  readonly hits: DatasetHits;
}

const geonamesScenario: fc.Arbitrary<Scenario> = fc
  .record({
    country: fc.constantFrom(...COUNTRIES),
    postcode: fc.stringMatching(/^[1-9]\d{4}$/),
    places: fc.array(fc.constantFrom(...PLACES), { maxLength: 4 }),
    casing: fc.array(fc.nat(2), { minLength: 4, maxLength: 4 }),
    duplicate: fc.boolean(),
    townFrom: fc.nat(5),
    how: fc.nat(5),
    withCandidate: fc.boolean(),
    street: fc.constantFrom("HAUPTSTR. 5", "12 RUE DE LA PAIX", "Calle Mayor 3", ""),
  })
  .map((g) => {
    const rows: GeonamesPlace[] = g.places.map((p, i) => ({
      datasetVersion: GN,
      country: g.country,
      postcode: g.postcode,
      place: (g.casing[i] ?? 0) === 1 ? p.toUpperCase() : p,
      admin1Name: `Region ${i}`,
      admin1Code: `${i}`,
      admin2Name: null,
      admin2Code: null,
      admin3Name: null,
      admin3Code: null,
    }));
    if (g.duplicate && rows[0]) rows.push({ ...rows[0], admin1Name: "Other" });
    const base = g.places[g.townFrom % Math.max(1, g.places.length)] ?? "Berlin";
    const town = writtenForm(base, g.how);
    const lines = [...(g.street ? [g.street] : []), `${g.postcode} ${town}`];
    const text = lines.join("\n");
    const pcAt = text.indexOf(g.postcode);
    const candidates: Candidate[] = [
      {
        element: "PstCd",
        value: g.postcode,
        provenance: { kind: "span", span: { start: pcAt, end: pcAt + g.postcode.length } },
      },
    ];
    if (g.withCandidate && town.trim() !== "") {
      const t = town.trim();
      const at = text.lastIndexOf(t);
      candidates.push({
        element: "TwnNm",
        value: t,
        provenance: { kind: "span", span: { start: at, end: at + t.length } },
      });
    }
    return {
      request: { country: g.country, candidates, lines },
      hits: { geonames: rows, jpPost: null },
    };
  });

/** Japan Post records: prefecture, city (one or two parts) and town, kanji and romaji. */
const JP_POOL: readonly Omit<JpPostRecord, "datasetVersion" | "postcode">[] = [
  {
    prefectureKanji: "東京都",
    cityKanji: "文京区",
    townKanji: "白山（２～５丁目）",
    prefectureRoman: "TOKYO TO",
    cityRoman: "BUNKYOU KU",
    townRoman: "HAKUSAN(2-5-CHOUME)",
  },
  {
    // A town base inside another (白 in 白山): both records corroborate, so the input is ambiguous.
    prefectureKanji: "東京都",
    cityKanji: "文京区",
    townKanji: "白（１丁目）",
    prefectureRoman: "TOKYO TO",
    cityRoman: "BUNKYOU KU",
    townRoman: "SHIRO(1-CHOUME)",
  },
  {
    prefectureKanji: "東京都",
    cityKanji: "文京区",
    townKanji: "本駒込",
    prefectureRoman: "TOKYO TO",
    cityRoman: "BUNKYOU KU",
    townRoman: "HONKOMAGOME",
  },
  {
    prefectureKanji: "神奈川県",
    cityKanji: "横浜市　中区",
    townKanji: "新港",
    prefectureRoman: "KANAGAWA KEN",
    cityRoman: "YOKOHAMA SHI NAKA KU",
    townRoman: "SHINKOU",
  },
  {
    prefectureKanji: "北海道",
    cityKanji: "札幌市　中央区",
    townKanji: "以下に掲載がない場合",
    prefectureRoman: "HOKKAIDO",
    cityRoman: "SAPPORO SHI CHUUOU KU",
    townRoman: "IKANIKEISAIGANAIBAAI",
  },
  {
    prefectureKanji: "北海道",
    cityKanji: "札幌市　中央区",
    townKanji: "旭ケ丘",
    prefectureRoman: "HOKKAIDO",
    cityRoman: "SAPPORO SHI CHUUOU KU",
    townRoman: "ASAHIGAOKA",
  },
];

const jpScenario: fc.Arbitrary<Scenario> = fc
  .record({
    postcode: fc.stringMatching(/^\d{7}$/),
    picks: fc.uniqueArray(fc.nat(JP_POOL.length - 1), { maxLength: 3 }),
    writeFrom: fc.nat(JP_POOL.length - 1),
    withPrefecture: fc.boolean(),
    duplicate: fc.boolean(),
    tail: fc.constantFrom("", "4-3-2", "１－２", " ビル5F"),
  })
  .map((g) => {
    const rows: JpPostRecord[] = g.picks.map((i) => ({
      ...(JP_POOL[i] as Omit<JpPostRecord, "datasetVersion" | "postcode">),
      datasetVersion: JPV,
      postcode: g.postcode,
    }));
    if (g.duplicate && rows[0]) rows.push({ ...rows[0] });
    const w = JP_POOL[g.writeFrom] as Omit<JpPostRecord, "datasetVersion" | "postcode">;
    const pc = `${g.postcode.slice(0, 3)}-${g.postcode.slice(3)}`;
    const line = `〒${pc} ${g.withPrefecture ? w.prefectureKanji : ""}${w.cityKanji.replace(/　/g, "")}${townBase(w.townKanji)}${g.tail}`;
    const candidates: Candidate[] = [
      {
        element: "PstCd",
        value: pc,
        provenance: { kind: "span", span: { start: 1, end: 1 + pc.length } },
      },
    ];
    return {
      request: { country: "JP", candidates, lines: [line] },
      hits: { geonames: null, jpPost: rows },
    };
  });

const scenario = fc.oneof(geonamesScenario, jpScenario);

// ------------------------------------------------------------------------------------------------
// Oracles (independent of the implementation's internals)

const textOf = (r: DatasetRequest) => r.lines.join("\n");
const slice = (r: DatasetRequest, s: Span) => textOf(r).slice(s.start, s.end);
const distinctPlaces = (rows: readonly GeonamesPlace[]) =>
  new Set(rows.map((p) => exactForm(p.place))).size;
const jpKanji = (r: JpPostRecord) => [
  r.prefectureKanji,
  ...r.cityKanji.split(/[\s　]+/u),
  townBase(r.townKanji),
];
const occurrences = (text: string, needle: string) => text.split(needle).length - 1;
/** Japan Post records whose city parts and town base each occur once in the input (oracle). */
const jpCorroborated = (req: DatasetRequest, rows: readonly JpPostRecord[]) => {
  const text = textOf(req);
  const keys = new Set<string>();
  for (const r of rows) {
    if (r.townKanji.startsWith("以下")) continue;
    const parts = [...r.cityKanji.split(/[\s　]+/u), townBase(r.townKanji)];
    if (parts.every((p) => occurrences(text, p) === 1)) {
      keys.add(`${r.prefectureKanji}|${r.cityKanji}|${townBase(r.townKanji)}`);
    }
  }
  return keys.size;
};

/** P-DS-1: a dataset value only on exactly one distinct place, corroborated by its span. */
function pds1(resolve: Resolver) {
  return fc.property(scenario, ({ request, hits }) => {
    const out = resolve(request, hits);
    for (const c of out.candidates) {
      const p = c.provenance;
      if (hits.geonames) {
        const one = distinctPlaces(hits.geonames) === 1;
        if (p.kind === "dataset") {
          if (!one) return false;
          if (foldedForm(slice(request, p.source)) !== foldedForm(c.value)) return false;
          if (exactForm(c.value) !== exactForm(hits.geonames[0]?.place ?? "")) return false;
        } else if (p.kind === "span") {
          if (!one || exactForm(c.value) !== exactForm(hits.geonames[0]?.place ?? "")) return false;
        } else return false;
      } else if (hits.jpPost) {
        if (p.kind !== "dataset") return false;
        if (jpCorroborated(request, hits.jpPost) !== 1) return false;
        const rec = hits.jpPost.find(
          (r) => `${r.postcode}|${r.prefectureKanji}|${r.cityKanji}|${r.townKanji}` === p.recordKey,
        );
        if (!rec) return false;
        if (!jpKanji(rec).includes(slice(request, p.source))) return false;
        const roman = `${rec.prefectureRoman} ${rec.cityRoman} ${townBaseRoman(rec.townRoman)}`;
        if (!c.value.split(" ").every((w) => roman.split(" ").includes(w))) return false;
      }
    }
    return true;
  });
}

/** P-DS-2: every dataset value cites its dataset, record key and corroborating span. */
function pds2(resolve: Resolver) {
  return fc.property(scenario, ({ request, hits }) => {
    const out = resolve(request, hits);
    const versions = new Set([
      ...(hits.geonames ?? []).map((r) => r.datasetVersion),
      ...(hits.jpPost ?? []).map((r) => r.datasetVersion),
    ]);
    for (const c of out.candidates) {
      const p = c.provenance;
      if (p.kind !== "dataset") continue;
      if (!versions.has(p.datasetId) || p.recordKey.trim() === "" || p.unique !== true) {
        return false;
      }
      if (p.source.start < 0 || p.source.end > textOf(request).length) return false;
    }
    const proposal = buildProposal({ id: "r", originalLines: request.lines }, PACK, out.candidates);
    return proposal.rejected.length === 0;
  });
}

/** P-DS-3: zero or several matches give no value and `dataset.no_match` / `dataset.ambiguous`. */
function pds3(resolve: Resolver) {
  return fc.property(scenario, ({ request, hits }) => {
    const out = resolve(request, hits);
    const ids = out.findings.map((f) => f.ruleId);
    if (hits.geonames) {
      const n = distinctPlaces(hits.geonames);
      if (n === 0) return out.candidates.length === 0 && ids.join() === DATASET_NO_MATCH;
      if (n > 1) {
        return (
          out.candidates.length === 0 &&
          ids.join() === DATASET_AMBIGUOUS &&
          (out.findings[0]?.message.includes(`${n} distinct places`) ?? false)
        );
      }
      return true;
    }
    if (hits.jpPost) {
      const n = jpCorroborated(request, hits.jpPost);
      if (n === 0) return out.candidates.length === 0 && ids.join() === DATASET_NO_MATCH;
      if (n > 1) return out.candidates.length === 0 && ids.join() === DATASET_AMBIGUOUS;
    }
    return true;
  });
}

/** P-DS-4: deterministic for a given dataset version: any order of the rows, any repetition. */
function pds4(resolve: Resolver) {
  return fc.property(
    scenario,
    fc.array(fc.integer(), { minLength: 8, maxLength: 8 }),
    ({ request, hits }, order) => {
      const permute = <T>(rows: readonly T[] | null): T[] | null =>
        rows === null
          ? null
          : rows
              .map((r, i) => ({ r, k: order[i % order.length] ?? 0, i }))
              .sort((a, b) => a.k - b.k || b.i - a.i)
              .map((x) => x.r);
      const a = stableStringify(resolve(request, hits));
      const b = stableStringify(
        resolve(request, { geonames: permute(hits.geonames), jpPost: permute(hits.jpPost) }),
      );
      const c = stableStringify(resolve(request, hits));
      return a === b && a === c;
    },
  );
}

// ------------------------------------------------------------------------------------------------
// Planted bugs

/** Bug 1: on an ambiguous postcode, propose the first place anyway, citing the postcode. */
const bugAmbiguousValue: Resolver = (req, hits) => {
  const out = resolveDatasetCandidates(req, hits);
  const first = hits.geonames?.[0];
  const pc = req.candidates.find((c) => c.element === "PstCd");
  if (!first || !pc || pc.provenance.kind !== "span" || distinctPlaces(hits.geonames ?? []) < 2) {
    return out;
  }
  return {
    ...out,
    candidates: [
      {
        element: "TwnNm",
        value: first.place,
        provenance: {
          kind: "dataset",
          datasetId: first.datasetVersion,
          recordKey: "x",
          unique: true,
          source: pc.provenance.span,
        },
      },
    ],
  };
};

/** Bug 2: the citation loses its dataset version. */
const bugNoCitation: Resolver = (req, hits) => {
  const out = resolveDatasetCandidates(req, hits);
  return {
    ...out,
    candidates: out.candidates.map((c) =>
      c.provenance.kind === "dataset"
        ? { ...c, provenance: { ...c.provenance, datasetId: "geonames-postal" } }
        : c,
    ),
  };
};

/** Bug 3: no finding when nothing matched. */
const bugSilentNoMatch: Resolver = (req, hits) => {
  const out = resolveDatasetCandidates(req, hits);
  return { ...out, findings: out.findings.filter((f) => f.ruleId !== DATASET_NO_MATCH) };
};

/** Bug 4: only the first row counts, so the outcome depends on row order. */
const bugFirstRowOnly: Resolver = (req, hits) =>
  resolveDatasetCandidates(req, {
    geonames: hits.geonames ? hits.geonames.slice(0, 1) : null,
    jpPost: hits.jpPost ? hits.jpPost.slice(0, 1) : null,
  });

describe("dataset lookup properties (M2-11)", () => {
  it("P-DS-1: a dataset value only on one distinct place corroborated by an input span", () => {
    fc.assert(pds1(resolveDatasetCandidates), { numRuns: RUNS });
  });
  it("P-DS-2: every dataset value cites its dataset, record key and corroborating span", () => {
    fc.assert(pds2(resolveDatasetCandidates), { numRuns: RUNS });
  });
  it("P-DS-3: zero or several matches give no value and dataset.no_match / dataset.ambiguous", () => {
    fc.assert(pds3(resolveDatasetCandidates), { numRuns: RUNS });
  });
  it("P-DS-4: results are deterministic for a given dataset version (row order, repetition)", () => {
    fc.assert(pds4(resolveDatasetCandidates), { numRuns: RUNS });
  });

  it("the generators reach every branch", () => {
    const seen: Record<string, number> = {};
    const bump = (k: string) => {
      seen[k] = (seen[k] ?? 0) + 1;
    };
    fc.assert(
      fc.property(scenario, ({ request, hits }) => {
        const out = resolveDatasetCandidates(request, hits);
        for (const c of out.candidates) bump(`${hits.jpPost ? "jp" : "gn"}.${c.provenance.kind}`);
        for (const f of out.findings) bump(`${hits.jpPost ? "jp" : "gn"}.${f.ruleId}`);
        if (out.knownTown.length > 0) bump("gn.knownTown");
        if (out.replaces.length > 0) bump(`${hits.jpPost ? "jp" : "gn"}.replaces`);
        return true;
      }),
      { numRuns: 2000, seed: 1100 },
    );
    for (const k of [
      "gn.dataset",
      "gn.span",
      "gn.knownTown",
      "gn.replaces",
      `gn.${DATASET_NO_MATCH}`,
      `gn.${DATASET_AMBIGUOUS}`,
      "jp.dataset",
      `jp.${DATASET_NO_MATCH}`,
      `jp.${DATASET_AMBIGUOUS}`,
    ]) {
      expect(seen[k] ?? 0, k).toBeGreaterThan(0);
    }
  });

  it("P-DS-1 catches planted bug: an ambiguous postcode still gets a value", () => {
    expect(() => fc.assert(pds1(bugAmbiguousValue), { numRuns: RUNS, seed: 1101 })).toThrow();
  });
  it("P-DS-2 catches planted bug: the citation loses its dataset version", () => {
    expect(() => fc.assert(pds2(bugNoCitation), { numRuns: RUNS, seed: 1102 })).toThrow();
  });
  it("P-DS-3 catches planted bug: no finding when nothing matched", () => {
    expect(() => fc.assert(pds3(bugSilentNoMatch), { numRuns: RUNS, seed: 1103 })).toThrow();
  });
  it("P-DS-4 catches planted bug: the outcome depends on row order", () => {
    expect(() => fc.assert(pds4(bugFirstRowOnly), { numRuns: RUNS, seed: 1104 })).toThrow();
  });
});
