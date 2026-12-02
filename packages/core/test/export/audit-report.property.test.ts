/**
 * E4 (M2-22, `.kiro/specs/export/design.md`): the audit report (CSV and JSON) has exactly one record
 * row per decided record (approved, edited, unknown), in order, and its upload and artefact hashes
 * are the hashes of the stored artefacts. Run against the real builder and a planted bug. Every value
 * is synthetic.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseCsv } from "../../../formats/src/index.js";
import {
  AUDIT_CSV_HEADER,
  type AuditInput,
  auditReportCsv,
  auditReportJson,
  isDecided,
  RECORD_STATES,
  unescapeCell,
} from "../../src/index.js";
import { addressLine, NUM_RUNS } from "../arbitraries.js";

const hex = fc.stringMatching(/^[0-9a-f]{64}$/);
const iso = fc
  .integer({ min: 1_700_000_000_000, max: 1_900_000_000_000 })
  .map((n) => new Date(n).toISOString());

const recordArb = fc.record({
  recordId: fc.uuid(),
  location: fc.integer({ min: 2, max: 10_000 }).map((n) => `row ${n}`),
  status: fc.constantFrom(...RECORD_STATES),
  before: fc.array(addressLine, { minLength: 1, maxLength: 4 }),
  after: fc.array(
    fc.record({
      element: fc.constantFrom("StrtNm", "TwnNm", "Ctry", "AdrLine", "PstCd"),
      index: fc.integer({ min: 0, max: 1 }),
      value: addressLine,
      provenance: fc.constantFrom("span", "transform", "dataset", "inferred", "human", "external"),
    }),
    { maxLength: 5 },
  ),
  decision: fc.option(fc.constantFrom("approve", "edit", "unknown"), { nil: null }),
  approver: fc.option(fc.uuid(), { nil: null }),
  actorKind: fc.option(fc.constantFrom("session", "token"), { nil: null }),
  decidedAt: fc.option(iso, { nil: null }),
});

const inputArb: fc.Arbitrary<AuditInput> = fc.record({
  batch: fc.record({
    id: fc.uuid(),
    fileName: fc.stringMatching(/^[a-z0-9-]{1,20}\.(csv|xlsx|xml)$/),
    format: fc.constantFrom("csv", "xlsx", "pain001"),
    sha256: hex,
  }),
  pack: fc.record({
    ref: fc.constantFrom("nordea@1.1.0", "core-minimal@0.1.0", "seb@1.1.0"),
    sources: fc.array(
      fc.record({
        title: fc.stringMatching(/^[A-Za-z ]{1,30}$/),
        url: fc.webUrl(),
        retrieved: fc.constantFrom("2026-11-02", "2026-10-15"),
      }),
      { maxLength: 2 },
    ),
  }),
  generatedAt: iso,
  actor: fc.record({ id: fc.uuid(), kind: fc.constantFrom("session", "token") }),
  artefacts: fc.array(
    fc.record({
      kind: fc.constantFrom("payment-file", "corrected-list", "original"),
      fileName: fc.stringMatching(/^[a-z0-9-]{1,20}\.(csv|xml)$/),
      sha256: hex,
      size: fc.nat(),
    }),
    { minLength: 1, maxLength: 3 },
  ),
  records: fc.array(recordArb, { maxLength: 30 }),
  signature: fc.option(
    fc.record({
      signed: fc.boolean(),
      confirmed: fc.boolean(),
      confirmedBy: fc.option(fc.uuid(), { nil: null }),
      newMsgId: fc.option(fc.stringMatching(/^[A-Z0-9]{1,35}$/), { nil: null }),
    }),
    { nil: null },
  ),
  notes: fc.array(addressLine, { maxLength: 2 }),
});

type Build = (i: AuditInput) => { csv: string; json: ReturnType<typeof auditReportJson> };
const real: Build = (i) => ({ csv: auditReportCsv(i), json: auditReportJson(i) });

const CSV_FORMAT = {
  encoding: "utf-8",
  bom: false,
  delimiter: ",",
  quote: '"',
  eol: "\r\n",
  quoteAll: false,
} as const;

function e4(build: Build) {
  return fc.property(inputArb, (input) => {
    const { csv, json } = build(input);
    const decided = input.records.filter((r) => isDecided(r.status));
    // JSON: one record per decided record, in order; hashes are the stored ones.
    expect(json.records.map((r) => r.recordId)).toEqual(decided.map((r) => r.recordId));
    expect(json.upload.sha256).toBe(input.batch.sha256);
    expect(json.artefacts.map((a) => [a.kind, a.sha256])).toEqual(
      input.artefacts.map((a) => [a.kind, a.sha256]),
    );
    // CSV: the same rows, read back by the M2-01 reader.
    const table = parseCsv(new TextEncoder().encode(csv), CSV_FORMAT);
    expect(table.headers).toEqual([...AUDIT_CSV_HEADER]);
    const col = (name: (typeof AUDIT_CSV_HEADER)[number]) => AUDIT_CSV_HEADER.indexOf(name);
    const rows = table.rows.map((r) => r.cells.map(unescapeCell));
    const records = rows.filter((r) => r[col("entry")] === "record");
    expect(records.map((r) => r[col("location")])).toEqual(decided.map((r) => r.location));
    expect(records.map((r) => r[col("approver")])).toEqual(decided.map((r) => r.approver ?? ""));
    const upload = rows.filter((r) => r[col("entry")] === "upload");
    expect(upload.map((r) => r[col("sha256")])).toEqual([input.batch.sha256]);
    const artefacts = rows.filter((r) => r[col("entry")] === "artefact");
    expect(artefacts.map((r) => r[col("sha256")])).toEqual(input.artefacts.map((a) => a.sha256));
    for (const r of rows)
      expect(r[col("pack")] === "" || r[col("pack")] === input.pack.ref).toBe(true);
  });
}

describe("E4 audit report (M2-22)", () => {
  it(`E4: one row per decided record; upload and artefact hashes equal the stored ones (${NUM_RUNS} runs)`, () => {
    fc.assert(e4(real), { numRuns: NUM_RUNS });
  }, 60_000);

  it("E4: the planted bug (every record with a decision row is listed, reopened ones too) is caught", () => {
    const planted: Build = (i) => {
      const loose = {
        ...i,
        records: i.records.map((r) => (r.decision !== null ? { ...r, status: "approved" } : r)),
      };
      return { csv: auditReportCsv(loose), json: auditReportJson(loose) };
    };
    const result = fc.check(e4(planted), { numRuns: NUM_RUNS, seed: 2204 });
    expect(result.failed, "the planted bug was not caught").toBe(true);
    console.log(
      `E4: planted bug caught after ${result.numRuns} runs; seed=${result.seed}; records=${result.counterexample?.[0]?.records.length}`,
    );
  }, 60_000);
});
