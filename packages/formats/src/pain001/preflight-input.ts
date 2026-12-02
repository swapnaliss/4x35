// The core pre-flight input (`runPreflight`, M2-21) read from a pain.001 document. Pure. Shared by
// the hosted pre-flight (`apps/server`) and the MCP `preflight_pain001` tool (`apps/mcp`), so both
// check the same parties and transactions with the same payment context (BL-01 7308693891).
import {
  type PreflightParty,
  type PreflightTransaction,
  type RuleAddress,
  STRUCTURED_ELEMENTS,
  type StructuredElement,
} from "@4x35/core";
import type { Pain001Document } from "./read.js";

type Pain001Party = Pain001Document["parties"][number];

const STRUCTURED: ReadonlySet<string> = new Set(STRUCTURED_ELEMENTS);

/** A party's address exactly as the file holds it (each `PstlAdr` child under its element). */
export function fileAddress(p: Pain001Party): RuleAddress {
  const fields: Partial<Record<StructuredElement, string>> = {};
  const adrLine: string[] = [];
  p.lineElements.forEach((element, i) => {
    const value = p.originalLines[i] ?? "";
    if (element === "AdrLine") adrLine.push(value);
    else if (STRUCTURED.has(element)) fields[element as StructuredElement] = value;
  });
  return { ...(p.name ? { name: p.name } : {}), fields, adrLine };
}

/** The default party id: the `PstlAdr` byte offset, unique in a file. */
export const partyIdByOffset = (p: Pain001Party): string => `byte-${p.location.byteStart}`;

/** Every party of the file as a core pre-flight party, keyed by `idOf`, in file order. */
export function preflightPartiesOf(
  doc: Pain001Document,
  idOf: (p: Pain001Party) => string = partyIdByOffset,
): PreflightParty[] {
  return doc.parties.map((p) => ({
    id: idOf(p),
    order: p.location.byteStart,
    role: p.partyRole,
    pmtInfIndex: p.location.pmtInfIndex,
    txIndex: p.location.txIndex,
    name: p.name,
    address: fileAddress(p),
    bic: p.account.bic,
  }));
}

/** Every `CdtTrfTxInf` of the file as a core pre-flight transaction. */
export function preflightTransactionsOf(doc: Pain001Document): PreflightTransaction[] {
  return doc.transactions.map((t) => ({
    pmtInfIndex: t.pmtInfIndex,
    txIndex: t.txIndex,
    endToEndId: t.endToEndId,
    amount: t.amount,
    currency: t.currency,
    serviceLevel: t.serviceLevel,
    debtorAgentBic: t.debtorAgentBic,
    debtorAccountCountry: t.debtorAccountCountry,
    creditorAccountCountry: t.creditorAccountCountry,
  }));
}
