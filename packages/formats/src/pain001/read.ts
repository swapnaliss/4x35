/**
 * pain.001 reader (M2-03, ADR 0010, `.kiro/specs/ingest-pain001/`). Pure: bytes in, parties out.
 *
 * For each party that carries a `PstlAdr` (InitgPty, Dbtr, DbtrAgt, UltmtDbtr, CdtrAgt, Cdtr,
 * UltmtCdtr) it reports the exact byte range of the `PstlAdr` element in the original bytes, its
 * XPath, PmtInf/transaction indexes, the party name, the address lines exactly as written, the
 * account and the payment context. Nothing is inferred: a country is only a `Ctry` the file holds.
 */
import type { MessageVersion, PartyRole } from "@4x35/core";
import {
  ByteOffsets,
  containsDoctype,
  decodeXml,
  type OpenElement,
  PAIN001_FINDINGS,
  Pain001Error,
  type Pain001Finding,
  scanXml,
} from "./scan.js";

export const PAIN001_NAMESPACE_PREFIX = "urn:iso:std:iso:20022:tech:xsd:";
export const PAIN001_NAMESPACES: Readonly<Record<MessageVersion, string>> = Object.freeze({
  "pain.001.001.03": `${PAIN001_NAMESPACE_PREFIX}pain.001.001.03`,
  "pain.001.001.09": `${PAIN001_NAMESPACE_PREFIX}pain.001.001.09`,
  "pain.001.001.12": `${PAIN001_NAMESPACE_PREFIX}pain.001.001.12`,
});
export const XMLDSIG_NAMESPACE = "http://www.w3.org/2000/09/xmldsig#";

/** Core's six pack-targetable roles, plus the initiating party (no pack rule targets it). */
export type Pain001PartyRole = PartyRole | "initiating_party";

export interface Pain001Location {
  readonly kind: "xml";
  /** Prefix-free local names; 1-based positions on `PmtInf` and `CdtTrfTxInf`. */
  readonly xpath: string;
  /** Offset of `<` of the `PstlAdr` start tag in the original bytes. */
  readonly byteStart: number;
  /** Offset just after the `>` of its end tag (exclusive). */
  readonly byteEnd: number;
  /** 0-based; null for the initiating party. */
  readonly pmtInfIndex: number | null;
  /** 0-based; null for a party of the PmtInf or the group header. */
  readonly txIndex: number | null;
  readonly partyRole: Pain001PartyRole;
}

export interface PartyAccount {
  readonly iban: string | null;
  /** `Othr/Id` when there is no IBAN. */
  readonly other: string | null;
  /** An agent's BIC (`BIC` in .03, `BICFI` in .09/.12). */
  readonly bic: string | null;
}

export interface PaymentContext {
  /** `SvcLvl/Cd` (or `Prtry`): the transaction's, else its PmtInf's. */
  readonly serviceLevel: string | null;
  /** Distinct instructed currencies, in document order. */
  readonly currencies: readonly string[];
  /** The debtor's `PstlAdr/Ctry`; null when absent or, for a group-level party, not unique. */
  readonly debtorCountry: string | null;
  /** The creditor's `PstlAdr/Ctry`; null when absent or, above transaction level, not unique. */
  readonly creditorCountry: string | null;
}

export interface PstlAdrLayout {
  readonly prefix: string;
  readonly indent: string;
  readonly childIndent: string | null;
  readonly eol: string;
}

export interface Pain001Party {
  readonly location: Pain001Location;
  readonly partyRole: Pain001PartyRole;
  readonly name: string | null;
  /** The `PstlAdr` children's text in document order, never trimmed (R5). */
  readonly originalLines: readonly string[];
  /** The element name of each line (`AdrLine`, `StrtNm`, …), parallel to `originalLines`. */
  readonly lineElements: readonly string[];
  /** `Ctry` when it is two capitals, else null. */
  readonly countryHint: string | null;
  readonly account: PartyAccount;
  readonly context: PaymentContext;
  readonly layout: PstlAdrLayout;
}

export interface TextRange {
  readonly value: string;
  /** The text's bytes (between the start and end tags). */
  readonly byteStart: number;
  readonly byteEnd: number;
}

/**
 * One `CdtTrfTxInf` (M2-21): what pre-flight needs beside the parties. Account countries are the
 * first two letters of an IBAN (never the IBAN itself); BICs are the agents' `BIC`/`BICFI`.
 */
export interface Pain001Transaction {
  /** 0-based. */
  readonly pmtInfIndex: number;
  /** 0-based within its PmtInf. */
  readonly txIndex: number;
  readonly endToEndId: string | null;
  /** `InstdAmt` (or `EqvtAmt/Amt`) text as the file has it. */
  readonly amount: string | null;
  readonly currency: string | null;
  /** `SvcLvl/Cd` (or `Prtry`): the transaction's, else its PmtInf's. */
  readonly serviceLevel: string | null;
  readonly debtorAgentBic: string | null;
  readonly creditorAgentBic: string | null;
  /** Country of the debtor's IBAN, else null. */
  readonly debtorAccountCountry: string | null;
  /** Country of the creditor's IBAN, else null. */
  readonly creditorAccountCountry: string | null;
}

export interface Pain001Document {
  readonly version: MessageVersion;
  readonly msgId: TextRange | null;
  /** True when any `Signature` element in the xmldsig namespace is present. */
  readonly signed: boolean;
  /** The first line break in the file. */
  readonly eol: "crlf" | "lf" | "cr" | null;
  readonly parties: readonly Pain001Party[];
  /** Every `CdtTrfTxInf` in document order (M2-21), whether or not its parties have an address. */
  readonly transactions: readonly Pain001Transaction[];
}

export type Pain001ReadResult =
  | { readonly ok: true; readonly document: Pain001Document }
  | { readonly ok: false; readonly findings: readonly Pain001Finding[] };

interface AdrDraft {
  start: number;
  end: number;
  xpath: string;
  prefix: string;
  layout: PstlAdrLayout;
  lines: string[];
  elements: string[];
  ctry: string | null;
}

interface PartyDraft {
  role: Pain001PartyRole;
  depth: number;
  pmtInf: PmtInfDraft | null;
  tx: TxDraft | null;
  name: string | null;
  bic: string | null;
  adr: AdrDraft | null;
}

interface AccountDraft {
  iban: string | null;
  other: string | null;
}

interface TxDraft {
  index: number;
  serviceLevel: string | null;
  currency: string | null;
  endToEndId: string | null;
  amount: string | null;
  creditorAgentBic: string | null;
  creditorCountry: string | null;
  account: AccountDraft;
}

interface PmtInfDraft {
  index: number;
  serviceLevel: string | null;
  debtorCountry: string | null;
  debtorAgentBic: string | null;
  account: AccountDraft;
  txs: TxDraft[];
}

const PMTINF_PARTIES: Readonly<Record<string, Pain001PartyRole>> = {
  Dbtr: "debtor",
  UltmtDbtr: "ultimate_debtor",
};
const TX_PARTIES: Readonly<Record<string, Pain001PartyRole>> = {
  Cdtr: "creditor",
  UltmtCdtr: "ultimate_creditor",
  UltmtDbtr: "ultimate_debtor",
};
const AGENTS: Readonly<Record<string, Pain001PartyRole>> = {
  DbtrAgt: "debtor_agent",
  CdtrAgt: "creditor_agent",
};

const COUNTRY = /^[A-Z]{2}$/;
const country = (v: string | null) => (v !== null && COUNTRY.test(v) ? v : null);

function unique(values: readonly (string | null)[]): string | null {
  const first = values[0];
  if (first === undefined || first === null) return null;
  return values.every((v) => v === first) ? first : null;
}

function distinct(values: readonly (string | null)[]): string[] {
  const out: string[] = [];
  for (const v of values) if (v !== null && !out.includes(v)) out.push(v);
  return out;
}

function lineIndent(text: string, start: number): { indent: string; eol: string } {
  let i = start;
  while (i > 0 && (text[i - 1] === " " || text[i - 1] === "\t")) i--;
  const indent = text.slice(i, start);
  if (i === 0) return { indent, eol: "" };
  if (text[i - 1] === "\n") return { indent, eol: text[i - 2] === "\r" ? "\r\n" : "\n" };
  if (text[i - 1] === "\r") return { indent, eol: "\r" };
  return { indent: "", eol: "" };
}

function layoutOf(text: string, el: OpenElement, firstChild: number | null): PstlAdrLayout {
  const own = lineIndent(text, el.start);
  if (firstChild !== null) {
    const gap = text.slice(el.openEnd, firstChild);
    const m = /(\r\n|\n|\r)([ \t]*)$/.exec(gap);
    if (m && /^[ \t\r\n]*$/.test(gap)) {
      return { prefix: el.prefix, indent: own.indent, childIndent: m[2] ?? "", eol: m[1] ?? "" };
    }
    return { prefix: el.prefix, indent: own.indent, childIndent: null, eol: "" };
  }
  return { prefix: el.prefix, indent: own.indent, childIndent: null, eol: own.eol };
}

function versionOf(uri: string): MessageVersion | undefined {
  for (const [v, ns] of Object.entries(PAIN001_NAMESPACES))
    if (ns === uri) return v as MessageVersion;
  return undefined;
}

function eolOf(text: string): Pain001Document["eol"] {
  const m = /\r\n|\n|\r/.exec(text);
  if (!m) return null;
  return m[0] === "\r\n" ? "crlf" : m[0] === "\n" ? "lf" : "cr";
}

/** Read a pain.001 file. Rejection order: DOCTYPE, encoding, well-formedness, version. */
export function readPain001(bytes: Uint8Array): Pain001ReadResult {
  try {
    return { ok: true, document: readOrThrow(bytes) };
  } catch (e) {
    if (e instanceof Pain001Error) return { ok: false, findings: [e.finding] };
    throw e;
  }
}

function readOrThrow(bytes: Uint8Array): Pain001Document {
  if (containsDoctype(bytes)) {
    throw new Pain001Error({ code: PAIN001_FINDINGS.doctypeForbidden });
  }
  const { text, base } = decodeXml(bytes);
  const offsets = new ByteOffsets(text, base);

  const root: { version: MessageVersion | undefined; ns: string } = { version: undefined, ns: "" };
  const stack: { el: OpenElement; path: string }[] = [];
  /** Local names from Document down, or null once inside a foreign-namespace element. */
  const names: (string | null)[] = [];
  let buffer = "";
  let signed = false;
  let msgId: TextRange | null = null;
  let msgIdOpen: OpenElement | null = null;

  const pmtInfs: PmtInfDraft[] = [];
  let pmtInf: PmtInfDraft | null = null;
  let tx: TxDraft | null = null;
  const parties: PartyDraft[] = [];
  let party: PartyDraft | null = null;
  let adr: {
    el: OpenElement;
    draft: AdrDraft;
    depth: number;
    firstChild: number | null;
    child: string | null;
    value: string;
  } | null = null;

  const rel = (): string => names.slice(2).join("/");

  scanXml(text, {
    open(el, depth) {
      buffer = "";
      if (el.uri === XMLDSIG_NAMESPACE && el.local === "Signature") signed = true;
      if (depth === 1) {
        if (el.local !== "Document") throw new Pain001Error({ code: PAIN001_FINDINGS.notPain001 });
        root.version = versionOf(el.uri);
        if (root.version === undefined) {
          const code = el.uri.startsWith(`${PAIN001_NAMESPACE_PREFIX}pain.001.`)
            ? PAIN001_FINDINGS.unsupportedVersion
            : PAIN001_FINDINGS.notPain001;
          throw new Pain001Error({ code });
        }
        root.ns = el.uri;
      }
      const parent = names[names.length - 1];
      const inNs = el.uri === root.ns && (depth === 1 || (parent !== null && parent !== undefined));
      if (depth === 2 && (!inNs || el.local !== "CstmrCdtTrfInitn")) {
        throw new Pain001Error({ code: PAIN001_FINDINGS.notPain001 });
      }
      names.push(inNs ? el.local : null);
      const parentPath = stack[stack.length - 1]?.path ?? "";
      let step = el.local;
      if (inNs && el.local === "PmtInf" && depth === 3) {
        pmtInf = {
          index: pmtInfs.length,
          serviceLevel: null,
          debtorCountry: null,
          debtorAgentBic: null,
          account: { iban: null, other: null },
          txs: [],
        };
        pmtInfs.push(pmtInf);
        step = `PmtInf[${pmtInf.index + 1}]`;
      } else if (inNs && el.local === "CdtTrfTxInf" && depth === 4 && pmtInf) {
        tx = {
          index: pmtInf.txs.length,
          serviceLevel: null,
          currency: null,
          endToEndId: null,
          amount: null,
          creditorAgentBic: null,
          creditorCountry: null,
          account: { iban: null, other: null },
        };
        pmtInf.txs.push(tx);
        step = `CdtTrfTxInf[${tx.index + 1}]`;
      }
      const path = `${parentPath}/${step}`;
      stack.push({ el, path });
      if (!inNs) return;
      const r = rel();

      if (adr !== null) {
        if (depth === adr.depth + 1) {
          adr.firstChild ??= el.start;
          adr.child = el.local;
          adr.value = "";
        }
        return;
      }
      if (party === null) {
        let role: Pain001PartyRole | undefined;
        if (r === "GrpHdr/InitgPty") role = "initiating_party";
        else if (depth === 4 && r.startsWith("PmtInf/")) role = PMTINF_PARTIES[el.local];
        else if (depth === 5 && r.startsWith("PmtInf/CdtTrfTxInf/")) role = TX_PARTIES[el.local];
        else if (el.local === "FinInstnId") {
          const agent = names[names.length - 2];
          if (
            agent &&
            ((depth === 5 && r === `PmtInf/${agent}/FinInstnId`) ||
              (depth === 6 && r === `PmtInf/CdtTrfTxInf/${agent}/FinInstnId`))
          ) {
            role = AGENTS[agent];
          }
        }
        if (role !== undefined) {
          party = {
            role,
            depth,
            pmtInf: role === "initiating_party" ? null : pmtInf,
            tx: depth >= 5 && r.startsWith("PmtInf/CdtTrfTxInf/") ? tx : null,
            name: null,
            bic: null,
            adr: null,
          };
        }
        if (r === "GrpHdr/MsgId") msgIdOpen = el;
        return;
      }
      if (depth === party.depth + 1 && el.local === "PstlAdr") {
        adr = {
          el,
          depth,
          firstChild: null,
          child: null,
          value: "",
          draft: {
            start: 0,
            end: 0,
            xpath: path,
            prefix: el.prefix,
            layout: { prefix: el.prefix, indent: "", childIndent: null, eol: "" },
            lines: [],
            elements: [],
            ctry: null,
          },
        };
      }
    },
    text(t) {
      buffer += t;
      if (adr !== null && adr.child !== null) adr.value += t;
    },
    close(el, closeStart, end, depth) {
      const value = buffer;
      buffer = "";
      const local = names.pop();
      stack.pop();
      if (local === null || local === undefined) return;
      const r = `${rel()}/${local}`.replace(/^\//, "");

      if (adr !== null) {
        if (depth === adr.depth + 1 && adr.child !== null) {
          adr.draft.lines.push(adr.value);
          adr.draft.elements.push(adr.child);
          if (adr.child === "Ctry") adr.draft.ctry = adr.value;
          adr.child = null;
          adr.value = "";
          return;
        }
        if (depth === adr.depth) {
          adr.draft.start = offsets.at(adr.el.start);
          adr.draft.end = offsets.at(end);
          adr.draft.layout = layoutOf(text, adr.el, adr.firstChild);
          if (party) party.adr = adr.draft;
          adr = null;
        }
        return;
      }
      if (msgIdOpen !== null && el === msgIdOpen) {
        msgId = {
          value,
          byteStart: offsets.at(el.openEnd),
          byteEnd: offsets.at(closeStart),
        };
        msgIdOpen = null;
        return;
      }
      if (party !== null) {
        if (depth === party.depth + 1 && local === "Nm") party.name = value;
        if (depth === party.depth + 1 && (local === "BIC" || local === "BICFI")) party.bic = value;
        if (depth === party.depth) {
          if (party.adr !== null) parties.push(party);
          if (party.role === "debtor_agent" && party.pmtInf)
            party.pmtInf.debtorAgentBic = party.bic;
          if (party.role === "creditor_agent" && party.tx) party.tx.creditorAgentBic = party.bic;
          if (party.adr?.ctry !== undefined && party.adr.ctry !== null) {
            if (party.role === "debtor" && party.pmtInf)
              party.pmtInf.debtorCountry = country(party.adr.ctry);
            if (party.role === "creditor" && party.tx)
              party.tx.creditorCountry = country(party.adr.ctry);
          }
          party = null;
        }
        return;
      }
      if (pmtInf !== null) {
        const cur: PmtInfDraft = pmtInf;
        if (r === "PmtInf/PmtTpInf/SvcLvl/Cd" || r === "PmtInf/PmtTpInf/SvcLvl/Prtry")
          cur.serviceLevel ??= value;
        else if (r === "PmtInf/DbtrAcct/Id/IBAN") cur.account.iban = value;
        else if (r === "PmtInf/DbtrAcct/Id/Othr/Id") cur.account.other = value;
        else if (tx !== null) {
          const t: TxDraft = tx;
          if (
            r === "PmtInf/CdtTrfTxInf/PmtTpInf/SvcLvl/Cd" ||
            r === "PmtInf/CdtTrfTxInf/PmtTpInf/SvcLvl/Prtry"
          )
            t.serviceLevel ??= value;
          else if (r === "PmtInf/CdtTrfTxInf/Amt/InstdAmt") {
            t.currency = el.attributes.Ccy ?? null;
            t.amount = value;
          } else if (r === "PmtInf/CdtTrfTxInf/Amt/EqvtAmt/Amt") t.amount ??= value;
          else if (r === "PmtInf/CdtTrfTxInf/Amt/EqvtAmt/CcyOfTrf") t.currency = value;
          else if (r === "PmtInf/CdtTrfTxInf/PmtId/EndToEndId") t.endToEndId = value;
          else if (r === "PmtInf/CdtTrfTxInf/CdtrAcct/Id/IBAN") t.account.iban = value;
          else if (r === "PmtInf/CdtTrfTxInf/CdtrAcct/Id/Othr/Id") t.account.other = value;
          else if (r === "PmtInf/CdtTrfTxInf") tx = null;
        }
        if (r === "PmtInf") pmtInf = null;
      }
    },
  });

  const version = root.version;
  if (version === undefined) throw new Pain001Error({ code: PAIN001_FINDINGS.notPain001 });

  const allTxs = pmtInfs.flatMap((p) => p.txs.map((t) => ({ p, t })));
  const svc = (p: PmtInfDraft, t: TxDraft) => t.serviceLevel ?? p.serviceLevel;

  const out: Pain001Party[] = parties.map((d) => {
    const a = d.adr as AdrDraft;
    let context: PaymentContext;
    if (d.tx !== null && d.pmtInf !== null) {
      context = {
        serviceLevel: svc(d.pmtInf, d.tx),
        currencies: distinct([d.tx.currency]),
        debtorCountry: d.pmtInf.debtorCountry,
        creditorCountry: d.tx.creditorCountry,
      };
    } else if (d.pmtInf !== null) {
      const p = d.pmtInf;
      context = {
        serviceLevel: p.serviceLevel ?? unique(p.txs.map((t) => t.serviceLevel)),
        currencies: distinct(p.txs.map((t) => t.currency)),
        debtorCountry: p.debtorCountry,
        creditorCountry: unique(p.txs.map((t) => t.creditorCountry)),
      };
    } else {
      context = {
        serviceLevel: unique(allTxs.map(({ p, t }) => svc(p, t))),
        currencies: distinct(allTxs.map(({ t }) => t.currency)),
        debtorCountry: unique(pmtInfs.map((p) => p.debtorCountry)),
        creditorCountry: unique(allTxs.map(({ t }) => t.creditorCountry)),
      };
    }
    let account: PartyAccount = { iban: null, other: null, bic: d.bic };
    if (d.role === "debtor" && d.pmtInf) account = { ...d.pmtInf.account, bic: null };
    if (d.role === "creditor" && d.tx) account = { ...d.tx.account, bic: null };
    return {
      location: {
        kind: "xml",
        xpath: a.xpath,
        byteStart: a.start,
        byteEnd: a.end,
        pmtInfIndex: d.pmtInf?.index ?? null,
        txIndex: d.tx?.index ?? null,
        partyRole: d.role,
      },
      partyRole: d.role,
      name: d.name,
      originalLines: a.lines,
      lineElements: a.elements,
      countryHint: country(a.ctry),
      account,
      context,
      layout: a.layout,
    };
  });
  out.sort((x, y) => x.location.byteStart - y.location.byteStart);
  const ibanCountry = (iban: string | null) => (iban === null ? null : country(iban.slice(0, 2)));
  const transactions: Pain001Transaction[] = allTxs.map(({ p, t }) => ({
    pmtInfIndex: p.index,
    txIndex: t.index,
    endToEndId: t.endToEndId,
    amount: t.amount,
    currency: t.currency,
    serviceLevel: svc(p, t),
    debtorAgentBic: p.debtorAgentBic,
    creditorAgentBic: t.creditorAgentBic,
    debtorAccountCountry: ibanCountry(p.account.iban),
    creditorAccountCountry: ibanCountry(t.account.iban),
  }));
  return { version, msgId, signed, eol: eolOf(text), parties: out, transactions };
}
