// Helpers for the review API tests (M2-17). Test-only; every value is synthetic. A review batch is
// written straight through the workspace-scoped repositories: a batch in `ready_for_review`, records
// in the statuses asked for, and one span-provenance Proposal each (built by `buildProposal`), so a
// 500-record batch costs no parse or structuring run.
import { createHash, randomBytes } from "node:crypto";
import {
  buildProposal,
  type Candidate,
  type MessageVersion,
  nfc,
  type RecordLocation,
  type RecordStatus,
  recordInput,
} from "@4x35/core";
import { type Database, forWorkspace, storedProposal, withTx } from "@4x35/db";

export interface ReviewBatchOptions {
  readonly workspaceId: string;
  /** The uploader (`batches.created_by`). */
  readonly userId: string;
  readonly n: number;
  /** Record statuses, cycled over the records. Default: all `auto_approvable`. */
  readonly statuses?: readonly RecordStatus[];
  readonly pack?: { readonly id: string; readonly version: string };
  readonly form?: "structured" | "hybrid";
  /** A pain.001 batch of this version (xml locations); default a CSV master list. */
  readonly messageVersion?: MessageVersion;
  readonly batchStatus?: string;
}

export interface ReviewBatch {
  readonly batchId: string;
  /** Record ids in insertion order, with their status. */
  readonly records: readonly { readonly id: string; readonly status: RecordStatus }[];
}

const CORE = { id: "core-minimal", version: "0.1.0" };

/** Lines of record `i`: a street with a number, a postcode and town, a country. */
export function linesOf(i: number): string[] {
  return [`${i + 1} Sample Road`, "10115 Testville", "DE"];
}

function candidatesOf(lines: readonly string[]): Candidate[] {
  const text = nfc(recordInput(lines));
  const span = (value: string, from = 0) => {
    const start = text.indexOf(value, from);
    return { start, end: start + value.length };
  };
  const street = lines[0]?.split(" ")[0] ?? "1";
  const at = (element: Candidate["element"], value: string, from = 0): Candidate => ({
    element,
    value,
    provenance: { kind: "span", span: span(value, from) },
  });
  return [
    at("BldgNb", street),
    at("StrtNm", "Sample Road"),
    at("PstCd", "10115"),
    at("TwnNm", "Testville"),
    at("Ctry", "DE", text.lastIndexOf("DE")),
  ];
}

export async function seedReviewBatch(db: Database, o: ReviewBatchOptions): Promise<ReviewBatch> {
  const statuses = o.statuses ?? ["auto_approvable"];
  const pack = o.pack ?? CORE;
  const bytes = randomBytes(32);
  return withTx(db, async (tx) => {
    const repos = forWorkspace({ workspaceId: o.workspaceId }, tx);
    const batch = await repos.batches.insert({
      kind: o.messageVersion ? "payment_file" : "master_list",
      format: o.messageVersion ? "pain001" : "csv",
      original: bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      fileName: "synthetic-review.csv",
      encoding: "utf-8",
      packId: pack.id,
      packVersion: pack.version,
      form: o.form ?? "hybrid",
      status: o.batchStatus ?? "ready_for_review",
      createdBy: o.userId,
    });
    const rows = Array.from({ length: o.n }, (_, i) => {
      const location: RecordLocation = o.messageVersion
        ? {
            kind: "xml",
            xpath: `/Document/CstmrCdtTrfInitn/PmtInf[1]/CdtTrfTxInf[${i + 1}]/Cdtr/PstlAdr`,
            byteStart: i * 100,
            byteEnd: i * 100 + 90,
            context: {
              version: o.messageVersion,
              serviceLevel: null,
              currencies: ["EUR"],
              debtorCountry: "DE",
              creditorCountry: "DE",
            },
          }
        : { kind: "cell", sheet: null, row: i + 1, columns: ["address1", "address2", "country"] };
      return {
        location,
        partyRole: "creditor",
        name: `Synthetic Supplier ${i + 1}`,
        originalLines: linesOf(i),
        countryHint: "DE",
        status: statuses[i % statuses.length] as RecordStatus,
      };
    });
    const ids = await repos.records.insertMany(batch.id, rows);
    for (const [i, id] of ids.entries()) {
      const lines = linesOf(i);
      const stored = storedProposal(
        buildProposal({ id, originalLines: lines }, pack, candidatesOf(lines)),
      );
      await repos.proposals.insert({
        recordId: id,
        packId: pack.id,
        packVersion: pack.version,
        fields: stored.fields.map((f) => ({ ...f, confidence: 0.9 })),
        findings: [...stored.findings],
        rejected: [...stored.rejected],
        confidence: 0.9,
        risk: (i * 37) % 1000,
        classification: {
          state: "auto_approvable",
          reasons: [],
          threshold: 0.8,
          tableVersion: "1",
          pack: `${pack.id}@${pack.version}`,
          knownTown: [],
        },
      });
    }
    return {
      batchId: batch.id,
      records: ids.map((id, i) => ({ id, status: rows[i]?.status as RecordStatus })),
    };
  });
}
