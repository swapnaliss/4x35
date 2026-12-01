import { describe, expect, it } from "vitest";
import { buildProposal, type Candidate } from "../proposal.js";
import {
  DATASET_AMBIGUOUS,
  DATASET_NO_MATCH,
  DATASET_PARTIAL_COVERAGE,
  DATASETS_OFF,
  type DatasetHits,
  datasetKeys,
  datasetPort,
  exactForm,
  foldedForm,
  type GeonamesPlace,
  isPlaceholderTown,
  type JpPostRecord,
  postcodeKey,
  resolveDatasetCandidates,
  townBase,
  townBaseRoman,
} from "./datasets.js";
import type { DatasetRequest } from "./pipeline.js";
import { runPipeline } from "./pipeline.js";

const GN = "geonames-postal@2026-11-24.2192f2f6db21";
const JPV = "japanpost-roman@2026-11-24.21bcdd0557e0";
const PACK = { id: "core-minimal", version: "0.1.0" };

function place(country: string, postcode: string, name: string, admin1 = "A1"): GeonamesPlace {
  return {
    datasetVersion: GN,
    country,
    postcode,
    place: name,
    admin1Name: admin1,
    admin1Code: null,
    admin2Name: null,
    admin2Code: null,
    admin3Name: null,
    admin3Code: null,
  };
}

/** The real KEN_ALL_ROME row for 112-0001 (fixtures/datasets/jp-post-sample.csv). */
const HAKUSAN: JpPostRecord = {
  datasetVersion: JPV,
  postcode: "1120001",
  prefectureKanji: "東京都",
  cityKanji: "文京区",
  townKanji: "白山（２～５丁目）",
  prefectureRoman: "TOKYO TO",
  cityRoman: "BUNKYOU KU",
  townRoman: "HAKUSAN(2-5-CHOUME)",
};
const SHINKO: JpPostRecord = {
  datasetVersion: JPV,
  postcode: "2310001",
  prefectureKanji: "神奈川県",
  cityKanji: "横浜市　中区",
  townKanji: "新港",
  prefectureRoman: "KANAGAWA KEN",
  cityRoman: "YOKOHAMA SHI NAKA KU",
  townRoman: "SHINKOU",
};

/** A request with a PstCd span candidate and, optionally, a TwnNm span candidate. */
function request(
  country: string | null,
  lines: string[],
  postcode: string,
  town?: string,
): DatasetRequest {
  const text = lines.join("\n");
  const candidates: Candidate[] = [];
  const at = text.indexOf(postcode);
  candidates.push({
    element: "PstCd",
    value: postcode,
    provenance: { kind: "span", span: { start: at, end: at + postcode.length } },
  });
  if (town !== undefined) {
    const t = text.lastIndexOf(town);
    candidates.push({
      element: "TwnNm",
      value: town,
      provenance: { kind: "span", span: { start: t, end: t + town.length } },
    });
  }
  return { country, candidates, lines };
}

const hitsG = (rows: GeonamesPlace[]): DatasetHits => ({ geonames: rows, jpPost: null });
const hitsJ = (rows: JpPostRecord[]): DatasetHits => ({ geonames: null, jpPost: rows });

describe("normalisation and keys", () => {
  it("postcodeKey drops separators, upper-cases and strips LU/LV/MD/AZ prefixes", () => {
    expect(postcodeKey("DE", "10115")).toBe("10115");
    expect(postcodeKey("SE", "113 51")).toBe("11351");
    expect(postcodeKey("BR", "01000-000")).toBe("01000000");
    expect(postcodeKey("LU", "L-4968")).toBe("4968");
    expect(postcodeKey("LV", "LV-5101")).toBe("5101");
    expect(postcodeKey("GB", "ec1a 1bb")).toBe("EC1A1BB");
    // a prefix is dropped only for the prefixed countries
    expect(postcodeKey("DE", "DE10115")).toBe("DE10115");
  });

  it("MUNCHEN corroborates München at the folded level, MUENCHEN does not", () => {
    expect(foldedForm("MUNCHEN")).toBe(foldedForm("München"));
    expect(foldedForm("MUENCHEN")).not.toBe(foldedForm("München"));
    expect(exactForm("MUNCHEN")).not.toBe(exactForm("München"));
    expect(exactForm("  BERLIN ")).toBe(exactForm("Berlin"));
    expect(exactForm("Frankfurt  am\tMain")).toBe(exactForm("FRANKFURT AM MAIN"));
  });

  it("datasetKeys: Japan Post for JP, GeoNames otherwise, nothing without a country or PstCd", () => {
    expect(datasetKeys(request("JP", ["〒112-0001"], "112-0001"))).toEqual({
      geonames: null,
      jpPost: "1120001",
    });
    expect(datasetKeys(request("DE", ["10115 BERLIN"], "10115"))).toEqual({
      geonames: { country: "DE", postcodeKey: "10115" },
      jpPost: null,
    });
    expect(datasetKeys(request(null, ["10115 BERLIN"], "10115"))).toEqual({
      geonames: null,
      jpPost: null,
    });
    expect(datasetKeys({ country: "DE", candidates: [], lines: ["BERLIN"] })).toEqual({
      geonames: null,
      jpPost: null,
    });
  });

  it("Japan Post helpers: placeholder towns and qualifiers", () => {
    expect(isPlaceholderTown("以下に掲載がない場合")).toBe(true);
    expect(isPlaceholderTown("奥尻郡一円")).toBe(true);
    expect(isPlaceholderTown("白山")).toBe(false);
    expect(townBase("白山（２～５丁目）")).toBe("白山");
    expect(townBase("新港")).toBe("新港");
    expect(townBaseRoman("HAKUSAN(2-5-CHOUME)")).toBe("HAKUSAN");
  });
});

describe("GeoNames", () => {
  it("an exact span (case-insensitive) is kept and flagged knownTown", () => {
    const out = resolveDatasetCandidates(
      request("DE", ["WACHOLDERWEG 52A", "10115 BERLIN"], "10115", "BERLIN"),
      hitsG([place("DE", "10115", "Berlin")]),
    );
    expect(out).toEqual({
      candidates: [],
      findings: [],
      knownTown: [{ element: "TwnNm", index: 0 }],
      replaces: [],
    });
  });

  it("MUNCHEN (folded level) becomes the dataset spelling München with a citation", () => {
    const req = request("DE", ["WACHOLDERWEG 52A", "80331 MUNCHEN"], "80331", "MUNCHEN");
    const out = resolveDatasetCandidates(req, hitsG([place("DE", "80331", "München")]));
    expect(out.replaces).toEqual([{ element: "TwnNm", index: 0 }]);
    expect(out.knownTown).toEqual([]);
    expect(out.candidates).toEqual([
      {
        element: "TwnNm",
        value: "München",
        provenance: {
          kind: "dataset",
          datasetId: GN,
          recordKey: "DE|80331|München",
          unique: true,
          source: { start: 23, end: 30 },
        },
      },
    ]);
  });

  it("MUENCHEN is not corroboration: no value, dataset.no_match", () => {
    const out = resolveDatasetCandidates(
      request("DE", ["80331 MUENCHEN"], "80331", "MUENCHEN"),
      hitsG([place("DE", "80331", "München")]),
    );
    expect(out.candidates).toEqual([]);
    expect(out.findings.map((f) => f.ruleId)).toEqual([DATASET_NO_MATCH]);
  });

  it("without a TwnNm candidate, a unique run of words is found (span + knownTown)", () => {
    const out = resolveDatasetCandidates(
      request("DE", ["c/o Lager", "60311 Frankfurt am Main"], "60311"),
      hitsG([place("DE", "60311", "Frankfurt am Main")]),
    );
    expect(out.candidates).toEqual([
      {
        element: "TwnNm",
        value: "Frankfurt am Main",
        provenance: { kind: "span", span: { start: 16, end: 33 } },
      },
    ]);
    expect(out.knownTown).toEqual([{ element: "TwnNm", index: 0 }]);
  });

  it("AC 6: a postcode with two places yields no value and dataset.ambiguous with the count", () => {
    const out = resolveDatasetCandidates(
      request("DE", ["HAUPTSTR. 5", "01945 GUTEBORN"], "01945", "GUTEBORN"),
      hitsG([place("DE", "01945", "Guteborn"), place("DE", "01945", "Hermsdorf")]),
    );
    expect(out.candidates).toEqual([]);
    expect(out.knownTown).toEqual([]);
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.ruleId).toBe(DATASET_AMBIGUOUS);
    expect(out.findings[0]?.message).toContain("2 distinct places");
  });

  it("the same place twice (another admin area) is one distinct place", () => {
    const out = resolveDatasetCandidates(
      request("FR", ["75001 PARIS"], "75001", "PARIS"),
      hitsG([place("FR", "75001", "Paris", "IDF"), place("FR", "75001", "PARIS", "X")]),
    );
    expect(out.knownTown).toEqual([{ element: "TwnNm", index: 0 }]);
  });

  it("no row: dataset.no_match; CN/BR miss and GB/AE/HK: dataset.partial_coverage", () => {
    const none = resolveDatasetCandidates(request("US", ["NEW YORK NY 10001"], "10001"), hitsG([]));
    expect(none.findings.map((f) => f.ruleId)).toEqual([DATASET_NO_MATCH]);
    const cn = resolveDatasetCandidates(request("CN", ["100080 BEIJING"], "100080"), hitsG([]));
    expect(cn.findings.map((f) => f.ruleId)).toEqual([DATASET_PARTIAL_COVERAGE]);
    const gb = resolveDatasetCandidates(
      request("GB", ["LONDON", "EC1A 1BB"], "EC1A 1BB"),
      hitsG([place("GB", "EC1A", "London")]),
    );
    expect(gb.candidates).toEqual([]);
    expect(gb.findings.map((f) => f.ruleId)).toEqual([DATASET_PARTIAL_COVERAGE]);
  });

  it("a dataset that is off (null rows) yields nothing at all", () => {
    expect(
      resolveDatasetCandidates(request("DE", ["10115 BERLIN"], "10115", "BERLIN"), DATASETS_OFF),
    ).toEqual({ candidates: [], findings: [], knownTown: [], replaces: [] });
  });
});

describe("Japan Post", () => {
  const port = (rows: JpPostRecord[]) =>
    datasetPort({
      lookup: async (keys) => ({
        geonames: null,
        jpPost: rows.filter((r) => r.postcode === keys.jpPost),
      }),
    });

  it("AC 5: 〒112-0001 東京都文京区白山 yields romanised prefecture, city and town (dataset)", async () => {
    const lines = ["〒112-0001 東京都文京区白山", "JAPAN"];
    const r = await runPipeline(
      { id: "jp-1", originalLines: lines },
      { pack: PACK, charset: null, dataset: port([HAKUSAN]) },
    );
    const byEl = Object.fromEntries(r.proposal.fields.map((f) => [f.element, f]));
    const recordKey = "1120001|東京都|文京区|白山（２～５丁目）";
    expect(byEl.CtrySubDvsn).toMatchObject({
      value: "TOKYO TO",
      provenance: {
        kind: "dataset",
        datasetId: JPV,
        recordKey,
        unique: true,
        source: { start: 10, end: 13 },
      },
    });
    expect(byEl.DstrctNm).toMatchObject({
      value: "BUNKYOU KU",
      provenance: { kind: "dataset", recordKey, source: { start: 13, end: 16 } },
    });
    expect(byEl.TwnLctnNm).toMatchObject({
      value: "HAKUSAN",
      provenance: { kind: "dataset", recordKey, source: { start: 16, end: 18 } },
    });
    expect(byEl.PstCd?.value).toBe("112-0001");
    expect(r.proposal.rejected).toEqual([]);
    expect(r.proposal.findings).toEqual([]);
  });

  it("AC 5: the same postcode with a different kanji town yields no value and dataset.no_match", async () => {
    const lines = ["〒112-0001 東京都文京区本駒込", "JAPAN"];
    const r = await runPipeline(
      { id: "jp-2", originalLines: lines },
      { pack: PACK, charset: null, dataset: port([HAKUSAN]) },
    );
    expect(r.proposal.fields.filter((f) => f.provenance.kind === "dataset")).toEqual([]);
    expect(r.proposal.findings.map((f) => f.ruleId)).toEqual([DATASET_NO_MATCH]);
    // the parser's kanji spans stay as they were
    expect(r.proposal.fields.find((f) => f.element === "TwnLctnNm")?.value).toBe("本駒込");
  });

  it("a two-part city (横浜市　中区) splits its romaji after SHI", async () => {
    const r = await runPipeline(
      { id: "jp-3", originalLines: ["〒231-0001 神奈川県横浜市中区新港", "JAPAN"] },
      { pack: PACK, charset: null, dataset: port([SHINKO]) },
    );
    const v = Object.fromEntries(r.proposal.fields.map((f) => [f.element, f.value]));
    expect(v).toMatchObject({
      CtrySubDvsn: "KANAGAWA KEN",
      TwnNm: "YOKOHAMA SHI",
      DstrctNm: "NAKA KU",
      TwnLctnNm: "SHINKOU",
    });
    expect(r.proposal.rejected).toEqual([]);
  });

  it("two corroborated records for one postcode: dataset.ambiguous with the count", () => {
    const other = { ...HAKUSAN, townKanji: "白山上", townRoman: "HAKUSANKAMI" };
    const out = resolveDatasetCandidates(
      request("JP", ["〒112-0001 東京都文京区白山上"], "112-0001"),
      hitsJ([HAKUSAN, { ...other, townKanji: "山上", townRoman: "YAMAKAMI" }]),
    );
    expect(out.candidates).toEqual([]);
    expect(out.findings[0]?.ruleId).toBe(DATASET_AMBIGUOUS);
    expect(out.findings[0]?.message).toContain("2 distinct records");
  });

  it("a placeholder town never corroborates", () => {
    const placeholder = {
      ...HAKUSAN,
      townKanji: "以下に掲載がない場合",
      townRoman: "IKANIKEISAIGANAIBAAI",
    };
    const out = resolveDatasetCandidates(
      request("JP", ["〒112-0001 東京都文京区以下に掲載がない場合"], "112-0001"),
      hitsJ([placeholder]),
    );
    expect(out.candidates).toEqual([]);
    expect(out.findings.map((f) => f.ruleId)).toEqual([DATASET_NO_MATCH]);
  });

  it("every value passes buildProposal and is never auto-approvable", async () => {
    const lines = ["〒112-0001 東京都文京区白山", "JAPAN"];
    const r = await runPipeline(
      { id: "jp-4", originalLines: lines },
      { pack: PACK, charset: null, dataset: port([HAKUSAN]) },
    );
    const again = buildProposal({ id: "jp-4", originalLines: lines }, PACK, r.proposal.fields);
    expect(again.rejected).toEqual([]);
  });
});

describe("pipeline wiring", () => {
  it("the pipeline exposes knownTown and adds dataset findings to the Proposal", async () => {
    const dataset = datasetPort({
      lookup: async () => ({ geonames: [place("DE", "10115", "Berlin")], jpPost: null }),
    });
    const r = await runPipeline(
      { id: "de-1", originalLines: ["WACHOLDERWEG 52A", "D-10115 BERLIN"] },
      { pack: PACK, charset: null, dataset },
    );
    expect(r.validators.knownTown).toEqual([{ element: "TwnNm", index: 0 }]);
    const amb = datasetPort({
      lookup: async () => ({
        geonames: [place("DE", "10115", "Berlin"), place("DE", "10115", "Mitte")],
        jpPost: null,
      }),
    });
    const r2 = await runPipeline(
      { id: "de-2", originalLines: ["WACHOLDERWEG 52A", "D-10115 BERLIN"] },
      { pack: PACK, charset: null, dataset: amb },
    );
    expect(r2.proposal.findings.map((f) => f.ruleId)).toEqual([DATASET_AMBIGUOUS]);
    expect(r2.validators.knownTown).toEqual([]);
  });

  it("a port returning a bare candidate array still works (M2-10 contract)", async () => {
    const r = await runPipeline(
      { id: "x", originalLines: ["10115 BERLIN", "GERMANY"] },
      { pack: PACK, charset: null, dataset: { lookup: async () => [] } },
    );
    expect(r.validators.knownTown).toEqual([]);
  });
});
