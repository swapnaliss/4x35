// Pure helpers of the pre-flight screen (M2-21, docs/design/screens/preflight.md "M2-21 additions"):
// the status mapping (A1), the link state that needs most attention (A5), the filters and the default
// sort, and the changed-line marking of the before / after `PstlAdr` in the drawer.
import type { Status } from "../../components/StatusBadge";
import type { PreflightLinkState, PreflightStatus, PreflightTransaction } from "../../lib/api";

/** A1: red → Fail, amber → Warning, green → Pass. Nothing else changes these badges. */
export const BADGE: Record<PreflightStatus, Status> = {
  red: "fail",
  amber: "warning",
  green: "pass",
};

/** A5: the order in which a transaction's Link cell picks the state that needs most attention. */
export const LINK_ORDER: readonly PreflightLinkState[] = [
  "not_applied",
  "ambiguous",
  "none",
  "not_approved",
  "unlinked",
  "kept_original",
  "applied",
];

/** A5: the icon tone of each link state (never colour alone: the text sits beside it). */
export const LINK_TONE: Record<PreflightLinkState, Status> = {
  applied: "pass",
  not_approved: "review",
  not_applied: "fail",
  ambiguous: "review",
  none: "review",
  kept_original: "empty",
  unlinked: "empty",
};

/** The state the Link cell shows, and how many parties are in another state. */
export function linkCell(tx: PreflightTransaction): { state: PreflightLinkState; more: number } {
  const states = tx.parties.map((p) => p.link);
  const state = LINK_ORDER.find((s) => states.includes(s)) ?? "unlinked";
  return { state, more: states.filter((s) => s !== state).length };
}

/** A1: "Needs review" when a party is ambiguous, unmatched or linked to an unapproved record. */
export const needsReview = (tx: PreflightTransaction): boolean =>
  tx.parties.some((p) => p.link === "ambiguous" || p.link === "none" || p.link === "not_approved");

/** "Fixed": failed as uploaded, no longer fails with the approved addresses (core `fixed`). */
export const isFixed = (tx: PreflightTransaction): boolean =>
  tx.beforeStatus === "red" && tx.status !== "red";

export type Filter = "failing" | "fixed" | "review" | "all";
export const FILTERS: readonly Filter[] = ["failing", "fixed", "review", "all"];

export function matches(tx: PreflightTransaction, f: Filter): boolean {
  switch (f) {
    case "failing":
      return tx.status === "red";
    case "fixed":
      return isFixed(tx);
    case "review":
      return needsReview(tx);
    case "all":
      return true;
  }
}

const RANK: Record<PreflightStatus, number> = { red: 0, amber: 1, green: 2 };

/** Default sort: failing After first, then the file's order (stable). */
export function sortTransactions(txs: readonly PreflightTransaction[]): PreflightTransaction[] {
  return txs
    .map((tx, i) => ({ tx, i }))
    .sort((a, b) => RANK[a.tx.status] - RANK[b.tx.status] || a.i - b.i)
    .map((x) => x.tx);
}

/** The transaction's party for the Party column: its first creditor, else its first party. */
export function primaryParty(tx: PreflightTransaction): string | undefined {
  return (tx.parties.find((p) => p.role === "creditor") ?? tx.parties[0])?.partyId;
}

/** The `PstlAdr` XML as lines, without the indentation the file happened to use. */
export const xmlLines = (xml: string): string[] =>
  xml
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

/**
 * Marks each line of `after` that does not occur in `before` (and the reverse), as a multiset so a
 * repeated line is only unchanged as often as it was there.
 */
export function changedLines(
  before: readonly string[],
  after: readonly string[],
): { before: boolean[]; after: boolean[] } {
  const mark = (from: readonly string[], against: readonly string[]) => {
    const left = new Map<string, number>();
    for (const l of against) left.set(l, (left.get(l) ?? 0) + 1);
    return from.map((l) => {
      const n = left.get(l) ?? 0;
      if (n > 0) {
        left.set(l, n - 1);
        return false;
      }
      return true;
    });
  };
  return { before: mark(before, after), after: mark(after, before) };
}
