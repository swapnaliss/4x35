// M2-18: the review queue's pure helpers (filters from the URL, reason codes, bands, next row).
import { describe, expect, it } from "vitest";
import { bandOf, nextOpen, reasonKey, toFilter } from "../src/components/review/model";
import type { QueueItem } from "../src/lib/api";

const row = (
  id: string,
  status: QueueItem["status"],
  country: string | null = "DE",
): QueueItem => ({
  id,
  status,
  version: 0,
  partyRole: "party",
  name: id,
  originalLines: [],
  country,
  risk: 0,
  confidence: null,
  reasons: [],
  ruleIds: [],
});

describe("toFilter", () => {
  it("sends record statuses, countries and rule ids to the API", () => {
    const f = toFilter({ status: "needs_review", country: "JP", ruleId: "charset" });
    expect(f.query).toEqual({ status: "needs_review", country: "JP", ruleId: "charset" });
    expect(f.browser).toBe(false);
    expect(f.chips.every((c) => c.applied)).toBe(true);
  });

  it("filters health buckets and country=none in the browser", () => {
    const f = toFilter({ status: "reviewed", country: "none" });
    expect(f.query).toEqual({});
    expect(f.browser).toBe(true);
    expect(f.keep(row("a", "approved", null))).toBe(true);
    expect(f.keep(row("b", "approved", "DE"))).toBe(false);
    expect(f.keep(row("c", "needs_review", null))).toBe(false);
    expect(toFilter({ status: "pending" }).keep(row("d", "proposed"))).toBe(true);
  });

  it("marks before/after buckets and malformed countries as not applied", () => {
    const f = toFilter({ status: "after_fail", country: "germany", ruleId: "charset" });
    expect(f.query).toEqual({ ruleId: "charset" });
    expect(f.chips.filter((c) => !c.applied).map((c) => c.param)).toEqual(["status", "country"]);
  });
});

describe("reasonKey", () => {
  it("maps classify.reason.<snake> to reviewQueue.reason.<lowerCamel>", () => {
    expect(reasonKey("classify.reason.mandatory_missing")).toBe(
      "reviewQueue.reason.mandatoryMissing",
    );
    expect(reasonKey("classify.reason.unconsumed_input")).toBe(
      "reviewQueue.reason.unconsumedInput",
    );
  });

  it("returns null for a code without a copy key (the fallback shows the raw code)", () => {
    expect(reasonKey("classify.reason.brand_new_code")).toBeNull();
    expect(reasonKey("something.else")).toBeNull();
  });
});

describe("bandOf", () => {
  it("groups the ordinal score into words only", () => {
    expect([bandOf(0.8), bandOf(0.79), bandOf(0.5), bandOf(0.49), bandOf(null)]).toEqual([
      "high",
      "medium",
      "medium",
      "low",
      "none",
    ]);
  });
});

describe("nextOpen", () => {
  it("finds the next row still needing review below, wrapping to above", () => {
    const rows = [row("a", "needs_review"), row("b", "approved"), row("c", "auto_approvable")];
    expect(nextOpen(rows, 0)).toBe(2);
    expect(nextOpen(rows, 2)).toBe(0);
    expect(nextOpen([row("x", "approved")], 0)).toBe(-1);
  });
});
