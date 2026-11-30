// pain.001 ingest glue (M2-03, `.kiro/specs/ingest-pain001/`): the server side of `@4x35/formats`'
// pain.001 reader. The upload check and the parse job run the same pure reader on the immutable
// original, so a record's `location.byteStart/byteEnd` always points at its `PstlAdr` in those bytes.
// Runs inside the resource-limited parse worker (`parse-worker.ts`), never on the event loop.
import { type RecordLocation, ROWS_LIMIT_REASON } from "@4x35/core";
import { type Pain001Document, type Pain001Party, readPain001 } from "@4x35/formats";

/** A data-row limit shared with CSV (M1-08 AC 3): more parties than this is `rows.limit`. */
export const MAX_PARTIES = 20_000;

/** Stored as the batch's `failure_reason`; the web app maps each code to its own copy. */
export const PAIN001_REASONS = {
  doctypeForbidden: "pain001.doctype_forbidden",
  encodingUnsupported: "pain001.encoding_unsupported",
  decodeError: "pain001.decode_error",
  notWellFormed: "pain001.not_well_formed",
  notPain001: "pain001.not_pain001",
  unsupportedVersion: "pain001.unsupported_version",
  noParties: "pain001.no_parties",
} as const;

/** Fixed problem `detail` per reason: never file content. */
export const PAIN001_DETAILS: Readonly<Record<string, string>> = {
  [PAIN001_REASONS.doctypeForbidden]: "XML files with a DOCTYPE are not accepted.",
  [PAIN001_REASONS.encodingUnsupported]:
    "The file declares an encoding other than UTF-8. Save it as UTF-8 and upload it again.",
  [PAIN001_REASONS.decodeError]:
    "The file is not valid UTF-8. Save it as UTF-8 and upload it again.",
  [PAIN001_REASONS.notWellFormed]: "The file is not well-formed XML.",
  [PAIN001_REASONS.notPain001]: "The XML file is not a pain.001 customer credit transfer.",
  [PAIN001_REASONS.unsupportedVersion]:
    "This pain.001 version is not supported. Use pain.001.001.03, .09 or .12.",
  [PAIN001_REASONS.noParties]: "The file has no party with a postal address (PstlAdr).",
  [ROWS_LIMIT_REASON]:
    "The file has more than 20,000 parties with an address. Split it and upload each part.",
};

/** One party, ready to insert as a Record (structured-clone safe: crosses the worker boundary). */
export interface Pain001RecordValues {
  readonly location: Extract<RecordLocation, { kind: "xml" }>;
  readonly partyRole: string;
  readonly name: string | null;
  readonly originalLines: string[];
  readonly countryHint: string | null;
}

export type Pain001Check =
  | {
      readonly ok: true;
      readonly version: Pain001Document["version"];
      readonly eol: Pain001Document["eol"];
      readonly signed: boolean;
      readonly records: readonly Pain001RecordValues[];
    }
  | { readonly ok: false; readonly reason: string };

export function recordValuesOf(
  version: Pain001Document["version"],
  p: Pain001Party,
): Pain001RecordValues {
  const { location: l } = p;
  return {
    location: {
      kind: "xml",
      xpath: l.xpath,
      byteStart: l.byteStart,
      byteEnd: l.byteEnd,
      pmtInfIndex: l.pmtInfIndex,
      txIndex: l.txIndex,
      partyRole: l.partyRole,
      lineElements: [...p.lineElements],
      account: { ...p.account },
      context: {
        version,
        serviceLevel: p.context.serviceLevel,
        currencies: [...p.context.currencies],
        debtorCountry: p.context.debtorCountry,
        creditorCountry: p.context.creditorCountry,
      },
    },
    partyRole: p.partyRole,
    name: p.name,
    // The `PstlAdr` children's text exactly as read: never trimmed (R5).
    originalLines: [...p.originalLines],
    countryHint: p.countryHint,
  };
}

/** Read, check the limits and turn each party into Record values. */
export function checkPain001(bytes: Uint8Array): Pain001Check {
  const r = readPain001(bytes);
  if (!r.ok) {
    const code = r.findings[0]?.code ?? "ingest.pain001.not_well_formed";
    return { ok: false, reason: code.replace(/^ingest\./, "") };
  }
  const { document: doc } = r;
  if (doc.parties.length === 0) return { ok: false, reason: PAIN001_REASONS.noParties };
  if (doc.parties.length > MAX_PARTIES) return { ok: false, reason: ROWS_LIMIT_REASON };
  return {
    ok: true,
    version: doc.version,
    eol: doc.eol,
    signed: doc.signed,
    records: doc.parties.map((p) => recordValuesOf(doc.version, p)),
  };
}
