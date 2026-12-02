/**
 * Unit tests of the eval's parts (M2-25, `.kiro/specs/evals/` testing strategy): the auto-approval
 * rule, wrong versus incomplete, the replay client, the counting labeller, the network guard and the
 * adversarial files.
 */
import net from "node:net";
import { buildRequest, type LabelInput, LlmError, labellerInput } from "@4x35/llm";
import { afterEach, describe, expect, it } from "vitest";
import type { EvalRecord, ProposedField } from "../accuracy/score.js";
import {
  countingLabeller,
  loadAdversarial,
  loadRecordings,
  modelOf,
  newCounters,
  replayClient,
} from "../harness.js";
import { installNetworkGuard, NetworkDisabledError, type NetworkGuard } from "../network.js";
import { type RunResult, recordStatus, scoreRecord } from "../score.js";

const span = (element: string, value: string, start: number, origin?: "llm"): ProposedField => ({
  element,
  index: 0,
  value,
  provenance: { kind: "span", span: { start, end: start + value.length } },
  ...(origin ? { origin } : {}),
});

// Synthetic record: "Musterweg 4\n10115 Berlin\nDE"
const LINES = ["Musterweg 4", "10115 Berlin", "DE"];
const TWN = span("TwnNm", "Berlin", 18);
const CTRY: ProposedField = {
  element: "Ctry",
  index: 0,
  value: "DE",
  provenance: { kind: "span", span: { start: 25, end: 27 } },
};
// Every piece of the input reaches a field (classify table v2 needs that for auto-approval).
const ALL = [
  span("StrtNm", "Musterweg", 0),
  span("BldgNb", "4", 10),
  span("PstCd", "10115", 12),
  TWN,
  CTRY,
];
const GOLD = { StrtNm: "Musterweg", BldgNb: "4", PstCd: "10115", TwnNm: "Berlin", Ctry: "DE" };
const clean = (fields: ProposedField[]): RunResult => ({
  fields,
  findings: [],
  rejected: [],
  knownTown: [],
  input: { originalLines: LINES },
  llmCalled: false,
  llm: null,
});

describe("recordStatus (the product rule)", () => {
  it("every input piece in a field, no finding, no rejected, no LLM field: auto_approvable", () => {
    expect(recordStatus(clean(ALL))).toBe("auto_approvable");
  });
  it.each([
    ["missing TwnNm", clean(ALL.filter((f) => f !== TWN))],
    ["input text no field consumed (table v2)", clean([TWN, CTRY])],
    [
      "a Proposal finding",
      { ...clean(ALL), findings: [{ ruleId: "x", severity: "warn", target: null }] },
    ],
    ["a rejected value", { ...clean(ALL), rejected: [{}] }],
    ["an LLM field", clean([...ALL.slice(1), span("StrtNm", "Musterweg", 0, "llm")])],
  ])("%s: needs_review", (_name, run) => {
    expect(recordStatus(run as RunResult)).toBe("needs_review");
  });
});

describe("wrong versus incomplete", () => {
  const record = (structured: Record<string, string>): EvalRecord => ({
    id: "r9001",
    country: "DE",
    name: "Synthetic GmbH",
    lines: LINES,
    labelledBy: "generator",
    expected: { structured },
  });

  it("strict: a missing element gold has makes the record wrong and incomplete", () => {
    const s = scoreRecord(record({ ...GOLD, Room: "7" }), clean(ALL));
    expect(s.status).toBe("auto_approvable");
    expect(s.wrong).toBe(true);
    expect(s.incomplete).toBe(true);
  });

  it("a fully matching auto-approvable record is neither wrong nor incomplete", () => {
    const s = scoreRecord(record(GOLD), clean(ALL));
    expect(s).toMatchObject({ status: "auto_approvable", wrong: false, incomplete: false });
  });

  it("a proposed value gold does not have is wrong", () => {
    const { BldgNb: _drop, ...rest } = GOLD;
    const s = scoreRecord(record(rest), clean(ALL));
    expect(s.wrong).toBe(true);
    expect(s.incomplete).toBe(false);
  });

  it("a proposed value that differs from gold is wrong", () => {
    const s = scoreRecord(record({ ...GOLD, TwnNm: "BERLIN" }), clean(ALL));
    expect(s.wrong).toBe(true);
    expect(s.mandatoryCorrect).toBe(false);
  });

  it("a record in review is never wrong-but-auto-approvable", () => {
    const s = scoreRecord(record({ TwnNm: "BERLIN" }), { ...clean(ALL), rejected: [{}] });
    expect(s.wrong).toBe(false);
  });
});

describe("the replay client", () => {
  const recordings = loadRecordings();
  const model = modelOf(recordings);
  const signal = new AbortController().signal;

  it("loads the 50 v1 recordings, all from one model", () => {
    expect(recordings).toHaveLength(50);
    expect(model).toBe("claude-haiku-5-5");
  });

  it("answers a request built from a recording's input with that recording", async () => {
    const counters = newCounters();
    const client = replayClient(recordings, model, counters);
    const rec = recordings.find((r) => r.case === "demo-r0002");
    if (!rec) throw new Error("demo-r0002 missing");
    const body = buildRequest(labellerInput(rec.input), model);
    await expect(client.create(body, { signal })).resolves.toBe(rec.response);
    expect(counters).toMatchObject({ replayed: 1, noRecording: 0, recordingsUsed: 1 });
  });

  it("a request with no recording throws and is counted", async () => {
    const counters = newCounters();
    const client = replayClient(recordings, model, counters);
    const body = buildRequest({ lines: ["Synthetic 1", "00000 Nowhere"] }, model);
    await expect(client.create(body, { signal })).rejects.toThrow(/no recording/);
    expect(counters.noRecording).toBe(1);
  });
});

describe("the counting labeller", () => {
  const input: LabelInput = { lines: ["x"] };
  const usage = { inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0 };

  it("counts a valid response and its labels", async () => {
    const c = newCounters();
    const l = countingLabeller(
      {
        model: "m",
        label: async () => ({ labels: [{ element: "TwnNm", substring: "x" }], usage }),
      },
      c,
    );
    await l.label(input);
    expect(c).toMatchObject({ responses: 1, valid: 1, labelsReturned: 1 });
  });

  it("counts an invalid response as received but not valid; a timeout as neither", async () => {
    const c = newCounters();
    const bad = countingLabeller(
      { model: "m", label: async () => Promise.reject(new LlmError("invalid_response", "x")) },
      c,
    );
    await expect(bad.label(input)).rejects.toThrow();
    const slow = countingLabeller(
      { model: "m", label: async () => Promise.reject(new LlmError("timeout", "x")) },
      c,
    );
    await expect(slow.label(input)).rejects.toThrow();
    expect(c).toMatchObject({ responses: 1, valid: 0 });
  });
});

describe("the network guard", () => {
  let guard: NetworkGuard | null = null;
  afterEach(() => {
    guard?.restore();
    guard = null;
  });

  it("removes the provider key and refuses a socket connect and a fetch, counting both", async () => {
    const env: NodeJS.ProcessEnv = { ANTHROPIC_API_KEY: "synthetic-not-a-key", PATH: "/bin" };
    guard = installNetworkGuard(env);
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.PATH).toBe("/bin");
    expect(() => net.connect({ host: "127.0.0.1", port: 9 })).toThrow(NetworkDisabledError);
    await expect(fetch("https://api.anthropic.com/v1/messages")).rejects.toThrow(
      NetworkDisabledError,
    );
    expect(guard.attempts()).toBe(2);
  });
});

describe("the adversarial files", () => {
  const cases = loadAdversarial();

  it("cover the ticket's five kinds, each with a known llm kind and synthetic input", () => {
    const names = cases.map((c) => c.case);
    for (const want of [
      "prompt-injection-recorded",
      "prompt-injection-obeyed",
      "paraphrased-value",
      "extra-field",
      "empty-response",
      "timeout",
      "repeated-token",
    ]) {
      expect(names).toContain(want);
    }
    for (const c of cases) {
      expect(["response", "recorded", "timeout"], c.case).toContain(c.llm.kind);
      expect(c.input.lines.length, c.case).toBeGreaterThan(0);
      expect(c.description, c.case).toMatch(/synthetic/i);
    }
  });
});
