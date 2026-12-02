/**
 * Pre-flight run (M2-21, `.kiro/specs/preflight/`). Pure and deterministic (F3).
 *
 * Each transaction (one `CdtTrfTxInf`) is checked against one pack version twice: "before" with
 * every party's address as the file holds it, and "after" with the approved addresses of linked
 * parties applied (`buildAfter`). A transaction's parties are its own (creditor, creditor agent,
 * ultimate creditor, a transaction-level ultimate debtor) plus its PmtInf's (debtor, debtor agent,
 * ultimate debtor). The initiating party is not checked: no pack rule targets it.
 *
 * Status: red = any `reject`; amber = `strip` or `warn` only; green = no finding. A result is
 * "checked against <pack>@<version>", never a statement about what a bank will do.
 */

import type {
  MessageVersion,
  PlacedElement,
  PlacementFinding,
  RuleAddress,
} from "../rules/element-map.js";
import {
  type EvaluablePack,
  type EvaluationContext,
  evaluate,
  PARTY_ROLES,
  type PartyRole,
  type RuleFinding,
  type Severity,
} from "../rules/evaluate.js";
import {
  type AfterAddress,
  buildAfter,
  type NotAppliedReason,
  type PreflightLink,
} from "./apply.js";

/** One party with a `PstlAdr` in the file. */
export interface PreflightParty {
  /** Stable key (the server uses the record id). */
  readonly id: string;
  /** Position in the file (the server uses the `PstlAdr` byte offset): findings follow it. */
  readonly order: number;
  /** The pain.001 role; `initiating_party` is carried but never checked. */
  readonly role: string;
  readonly pmtInfIndex: number | null;
  readonly txIndex: number | null;
  readonly name: string | null;
  /** The address as the file holds it. */
  readonly address: RuleAddress;
  /** An agent's BIC (`BIC`/`BICFI`), else null. */
  readonly bic: string | null;
}

/** One `CdtTrfTxInf` (the reader's `Pain001Transaction`). */
export interface PreflightTransaction {
  readonly pmtInfIndex: number;
  readonly txIndex: number;
  readonly endToEndId: string | null;
  readonly amount: string | null;
  readonly currency: string | null;
  readonly serviceLevel: string | null;
  readonly debtorAgentBic: string | null;
  readonly debtorAccountCountry: string | null;
  readonly creditorAccountCountry: string | null;
}

export interface PreflightInput {
  readonly pack: EvaluablePack;
  readonly version: MessageVersion;
  readonly transactions: readonly PreflightTransaction[];
  readonly parties: readonly PreflightParty[];
  readonly links: readonly PreflightLink[];
}

export type PreflightStatus = "red" | "amber" | "green";

export interface PreflightFinding {
  readonly partyId: string;
  readonly role: PartyRole;
  /** The rule id, or the placement code (`length.exceeded`, …) for a party that was not applied. */
  readonly ruleId: string;
  /** The rule's check id; null for a placement finding. */
  readonly check: string | null;
  readonly severity: Severity;
  /** i18n key (`rules.check.*`, `rules.placement.*`). */
  readonly messageKey: string;
  readonly params: Readonly<Record<string, string | number>>;
  readonly element: string | null;
  readonly source: "rule" | "placement";
}

export type PartyLinkState =
  | "applied"
  | "not_approved"
  | "not_applied"
  | "ambiguous"
  | "none"
  | "kept_original"
  | "unlinked";

export interface PreflightPartyResult {
  readonly partyId: string;
  readonly role: PartyRole;
  readonly link: PartyLinkState;
  readonly masterRecordId: string | null;
  /** Why a linked party kept its original address; null when applied or not linked. */
  readonly notAppliedReason: NotAppliedReason | null;
  /** The placed "after" elements of an applied party (render input for M2-22), else null. */
  readonly placed: readonly PlacedElement[] | null;
}

export interface PreflightTxResult {
  /** `<pmtInfIndex>:<txIndex>` (0-based): unique in the file. */
  readonly txId: string;
  readonly pmtInfIndex: number;
  readonly txIndex: number;
  readonly endToEndId: string | null;
  readonly amount: string | null;
  readonly currency: string | null;
  readonly before: readonly PreflightFinding[];
  readonly after: readonly PreflightFinding[];
  readonly beforeStatus: PreflightStatus;
  /** The "after" status (the ticket's `status`). */
  readonly status: PreflightStatus;
  readonly parties: readonly PreflightPartyResult[];
}

export interface PreflightCounts {
  readonly red: number;
  readonly amber: number;
  readonly green: number;
}

export interface PreflightSummary {
  readonly transactions: number;
  readonly before: PreflightCounts;
  readonly after: PreflightCounts;
  /** Red before, not red after. */
  readonly fixed: number;
  /** Red after. */
  readonly remaining: number;
  /** Parties whose approved address was applied. */
  readonly appliedParties: number;
}

const ROLES: ReadonlySet<string> = new Set(PARTY_ROLES);
const isRole = (r: string): r is PartyRole => ROLES.has(r);
const AGENT_ROLES: ReadonlySet<string> = new Set(["debtor_agent", "creditor_agent"]);
const ALPHA2 = /^[A-Z]{2}$/;
const alpha2 = (v: string | null | undefined): string | undefined =>
  v !== null && v !== undefined && ALPHA2.test(v) ? v : undefined;

export const txIdOf = (pmtInfIndex: number, txIndex: number): string => `${pmtInfIndex}:${txIndex}`;

/** The parties of one transaction, in a fixed order: the PmtInf's, then its own, by file order. */
export function partiesOf(
  tx: { pmtInfIndex: number; txIndex: number },
  parties: readonly PreflightParty[],
): PreflightParty[] {
  return parties
    .filter(
      (p) =>
        isRole(p.role) &&
        p.pmtInfIndex === tx.pmtInfIndex &&
        (p.txIndex === null || p.txIndex === tx.txIndex),
    )
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Status of a finding list: red on any reject, amber on strip/warn only, green on none. */
export function statusOf(findings: readonly { severity: Severity }[]): PreflightStatus {
  if (findings.some((f) => f.severity === "reject")) return "red";
  return findings.length > 0 ? "amber" : "green";
}

/** The "after" address of every linked party (applicable links applied, the rest explained). */
export function afterAddresses(
  input: Pick<PreflightInput, "pack" | "version" | "parties" | "links">,
): Map<string, AfterAddress> {
  const names = new Map(input.parties.map((p) => [p.id, p.name]));
  const out = new Map<string, AfterAddress>();
  for (const link of input.links) {
    if (!names.has(link.partyId)) continue;
    out.set(link.partyId, buildAfter(link, input.version, input.pack, names.get(link.partyId)));
  }
  return out;
}

/** Each party's address on one side ("before": the file; "after": applied parties replaced). */
export function sideAddress(
  party: PreflightParty,
  side: "before" | "after",
  after: ReadonlyMap<string, AfterAddress>,
): RuleAddress {
  if (side === "before") return party.address;
  const a = after.get(party.id);
  return a?.applied ? a.address : party.address;
}

/** The payment context of one party call (M2-08/M2-09 handoffs); `form` stays unset. */
function contextFor(
  tx: PreflightTransaction,
  party: PreflightParty,
  addresses: ReadonlyMap<string, RuleAddress>,
  txParties: readonly PreflightParty[],
): EvaluationContext {
  const ctryOf = (role: string) => {
    const p = txParties.find((x) => x.role === role);
    return p ? alpha2(addresses.get(p.id)?.fields.Ctry) : undefined;
  };
  const debtorCountry = ctryOf("debtor");
  const creditorCountry = alpha2(tx.creditorAccountCountry) ?? ctryOf("creditor");
  const bicCountry = alpha2(tx.debtorAgentBic?.slice(4, 6).toUpperCase());
  const debtorAgentCountry = bicCountry ?? alpha2(tx.debtorAccountCountry);
  return {
    ...(tx.serviceLevel ? { serviceLevel: tx.serviceLevel } : {}),
    ...(tx.currency ? { currency: tx.currency } : {}),
    ...(debtorCountry ? { debtorCountry } : {}),
    ...(creditorCountry ? { creditorCountry } : {}),
    ...(debtorAgentCountry ? { debtorAgentCountry } : {}),
    ...(AGENT_ROLES.has(party.role) ? { partyBic: party.bic !== null && party.bic !== "" } : {}),
  };
}

const ruleFinding = (party: PreflightParty, role: PartyRole, f: RuleFinding): PreflightFinding => ({
  partyId: party.id,
  role,
  ruleId: f.ruleId,
  check: f.check,
  severity: f.severity,
  messageKey: f.messageKey,
  params: f.params,
  element: f.element ?? null,
  source: "rule",
});

const placementFinding = (
  party: PreflightParty,
  role: PartyRole,
  f: PlacementFinding,
): PreflightFinding => ({
  partyId: party.id,
  role,
  ruleId: f.code,
  check: null,
  severity: f.severity,
  messageKey: f.messageKey,
  params: f.params,
  element: f.element,
  source: "placement",
});

function linkState(
  link: PreflightLink | undefined,
  after: AfterAddress | undefined,
): PartyLinkState {
  if (link === undefined) return "unlinked";
  if (after?.applied) return "applied";
  if (link.resolution === "keep_original") return "kept_original";
  if (link.masterRecordId === null) return link.status === "ambiguous" ? "ambiguous" : "none";
  if (after !== undefined && !after.applied && after.reason === "not_approved") {
    return "not_approved";
  }
  return "not_applied";
}

/** Checks the given transactions (all, or one chunk) before and after. Deterministic (F3). */
export function runPreflight(
  input: PreflightInput,
  only?: ReadonlySet<string>,
): PreflightTxResult[] {
  const after = afterAddresses(input);
  const links = new Map(input.links.map((l) => [l.partyId, l]));
  const txs = [...input.transactions]
    .filter((t) => only === undefined || only.has(txIdOf(t.pmtInfIndex, t.txIndex)))
    .sort((a, b) => a.pmtInfIndex - b.pmtInfIndex || a.txIndex - b.txIndex);
  return txs.map((tx) => {
    const txParties = partiesOf(tx, input.parties);
    const side = (s: "before" | "after"): PreflightFinding[] => {
      const addresses = new Map(txParties.map((p) => [p.id, sideAddress(p, s, after)]));
      const out: PreflightFinding[] = [];
      for (const party of txParties) {
        const role = party.role as PartyRole;
        const address = addresses.get(party.id) as RuleAddress;
        const ctx = contextFor(tx, party, addresses, txParties);
        for (const f of evaluate(input.pack, input.version, role, address, ctx)) {
          out.push(ruleFinding(party, role, f));
        }
        const a = after.get(party.id);
        if (s === "after" && a !== undefined) {
          for (const f of a.findings) out.push(placementFinding(party, role, f));
        }
      }
      return out;
    };
    const before = side("before");
    const afterFindings = side("after");
    return {
      txId: txIdOf(tx.pmtInfIndex, tx.txIndex),
      pmtInfIndex: tx.pmtInfIndex,
      txIndex: tx.txIndex,
      endToEndId: tx.endToEndId,
      amount: tx.amount,
      currency: tx.currency,
      before,
      after: afterFindings,
      beforeStatus: statusOf(before),
      status: statusOf(afterFindings),
      parties: txParties.map((p): PreflightPartyResult => {
        const a = after.get(p.id);
        const link = links.get(p.id);
        return {
          partyId: p.id,
          role: p.role as PartyRole,
          link: linkState(link, a),
          masterRecordId: a?.masterRecordId ?? link?.masterRecordId ?? null,
          notAppliedReason: a !== undefined && !a.applied ? a.reason : null,
          placed: a?.applied ? a.placed : null,
        };
      }),
    };
  });
}

/** Counts over a run's results. */
export function summarise(results: readonly PreflightTxResult[]): PreflightSummary {
  const count = (pick: (r: PreflightTxResult) => PreflightStatus): PreflightCounts => ({
    red: results.filter((r) => pick(r) === "red").length,
    amber: results.filter((r) => pick(r) === "amber").length,
    green: results.filter((r) => pick(r) === "green").length,
  });
  const applied = new Set(
    results.flatMap((r) => r.parties.filter((p) => p.link === "applied").map((p) => p.partyId)),
  );
  return {
    transactions: results.length,
    before: count((r) => r.beforeStatus),
    after: count((r) => r.status),
    fixed: results.filter((r) => r.beforeStatus === "red" && r.status !== "red").length,
    remaining: results.filter((r) => r.status === "red").length,
    appliedParties: applied.size,
  };
}
