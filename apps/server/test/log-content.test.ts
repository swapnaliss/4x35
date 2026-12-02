/** The log-content check (BL-01 7334212311): planted cases for what it must and must not catch. */
import { describe, expect, it } from "vitest";
import { contentValues, logsContain } from "./log-content.js";

const line = (fields: Record<string, unknown>) =>
  JSON.stringify({ level: "info", time: "2026-12-02T03:36:59.962Z", ...fields });

describe("logsContain", () => {
  it("(a) catches an address token in a content field, numeric and short tokens included", () => {
    expect(logsContain([line({ msg: "lookup for 962 Sample Road" })], "962")).toBe(true);
    expect(logsContain([line({ llm: { reason: "bad 962" } })], "962")).toBe(true);
    expect(logsContain([line({ llm: { building: 962 } })], "962")).toBe(true);
    expect(logsContain([line({ err: { message: "Sample Road" } })], "Sample Road")).toBe(true);
    expect(logsContain(["plain text 962"], "962")).toBe(true);
  });

  it("(b) ignores a token that appears only in the timestamp or another non-content field", () => {
    const l = line({ msg: "llm call", llm: { batchId: "b-962", latencyMs: 962, outcome: "ok" } });
    expect(logsContain([l], "962")).toBe(false);
    expect(logsContain([l], "36")).toBe(false);
    expect(contentValues(l)).toEqual(["llm call", "ok"]);
  });

  it("splits a chunk holding several lines", () => {
    expect(logsContain([`${line({ msg: "a" })}\n${line({ msg: "Main 7" })}\n`], "Main 7")).toBe(
      true,
    );
  });
});
