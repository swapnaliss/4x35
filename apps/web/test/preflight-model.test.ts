// Pre-flight screen helpers (M2-21, docs/design/screens/preflight.md A1 and A5).
import { describe, expect, it } from "vitest";
import {
  changedLines,
  linkCell,
  matches,
  needsReview,
  sortTransactions,
  xmlLines,
} from "../src/features/preflight/model";
import type { PreflightLinkState, PreflightStatus, PreflightTransaction } from "../src/lib/api";

function tx(
  id: string,
  beforeStatus: PreflightStatus,
  status: PreflightStatus,
  links: PreflightLinkState[],
): PreflightTransaction {
  return {
    txId: id,
    pmtInfIndex: 1,
    txIndex: 1,
    endToEndId: id,
    amount: "1.00",
    currency: "EUR",
    before: [],
    after: [],
    beforeStatus,
    status,
    parties: links.map((link, i) => ({
      partyId: `${id}-${i}`,
      role: i === 0 ? "debtor" : "creditor",
      link,
      masterRecordId: null,
      notAppliedReason: null,
      placed: null,
    })),
  };
}

describe("pre-flight model", () => {
  it("the Link cell shows the state that needs most attention, and how many differ", () => {
    expect(linkCell(tx("a", "red", "green", ["unlinked", "applied"]))).toEqual({
      state: "unlinked",
      more: 1,
    });
    expect(linkCell(tx("b", "red", "red", ["applied", "not_applied", "none"])).state).toBe(
      "not_applied",
    );
    expect(linkCell(tx("c", "green", "green", ["applied"]))).toEqual({ state: "applied", more: 0 });
  });

  it("needs review only for ambiguous, unmatched or unapproved parties", () => {
    expect(needsReview(tx("a", "red", "red", ["not_approved"]))).toBe(true);
    expect(needsReview(tx("b", "red", "red", ["ambiguous"]))).toBe(true);
    expect(needsReview(tx("c", "red", "red", ["none"]))).toBe(true);
    expect(needsReview(tx("d", "red", "red", ["not_applied", "unlinked", "kept_original"]))).toBe(
      false,
    );
  });

  it("filters: still failing, fixed (red before, not red after), needs review, all", () => {
    const fixed = tx("f", "red", "amber", ["applied"]);
    const failing = tx("x", "red", "red", ["none"]);
    const pass = tx("p", "green", "green", ["unlinked"]);
    expect(matches(fixed, "fixed")).toBe(true);
    expect(matches(failing, "fixed")).toBe(false);
    expect(matches(failing, "failing")).toBe(true);
    expect(matches(failing, "review")).toBe(true);
    expect(matches(pass, "failing")).toBe(false);
    expect([fixed, failing, pass].every((t) => matches(t, "all"))).toBe(true);
  });

  it("sorts failing After first and keeps the file order within a status", () => {
    const rows = [
      tx("1", "green", "green", []),
      tx("2", "red", "red", []),
      tx("3", "red", "amber", []),
      tx("4", "red", "red", []),
    ];
    expect(sortTransactions(rows).map((r) => r.txId)).toEqual(["2", "4", "3", "1"]);
  });

  it("marks only the lines that changed between before and after", () => {
    const before = xmlLines(
      "<PstlAdr>\n  <AdrLine>1 Road</AdrLine>\n  <AdrLine>Town</AdrLine>\n</PstlAdr>",
    );
    const after = xmlLines(
      "<PstlAdr>\n  <TwnNm>Town</TwnNm>\n  <AdrLine>1 Road</AdrLine>\n</PstlAdr>",
    );
    const m = changedLines(before, after);
    expect(m.before).toEqual([false, false, true, false]);
    expect(m.after).toEqual([false, true, false, false]);
    // A repeated line is unchanged only as often as it was there.
    expect(changedLines(["<a/>"], ["<a/>", "<a/>"]).after).toEqual([false, true]);
  });
});
