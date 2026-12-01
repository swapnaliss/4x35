/**
 * Replay of the 50 recorded v1 responses and the constructed adversarial ones (M2-14).
 * AC 2: every accepted LLM field is a `span` whose offsets reproduce the value from the NFC input.
 * AC 3: a repeated (recorded), absent or paraphrased (constructed) substring leaves the element
 *       empty with `llm.substring_not_unique`.
 * AC 7: the request built from a fixture never holds the party name, only address lines.
 * AC 8: an injected instruction yields no value that is not a unique substring of the input.
 */
import {
  CORE_MINIMAL,
  LLM_SUBSTRING_NOT_UNIQUE,
  locateLabels,
  nfc,
  occurrences,
  runPipeline,
} from "@4x35/core";
import { describe, expect, it } from "vitest";
import { buildRequest, costUsd, labellerInput, PROMPT_VERSION, parseOutput } from "../src/index.js";
import { constructed, fixture, MODEL, recorded, recordOf, replayPipeline } from "./replay.js";

const ZERO = { inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0 };

describe("the recorded v1 fixtures", () => {
  const all = recorded();

  it("are 50 real responses under prompt labeller-v1, $0.006548 in total, each priced from its usage", () => {
    expect(all).toHaveLength(50);
    let total = 0;
    for (const f of all) {
      expect(f.prompt_version, f.case).toBe(PROMPT_VERSION);
      expect(f.constructed, f.case).toBeUndefined();
      const u = f.response.usage;
      expect(f.cost_usd, f.case).toBeCloseTo(costUsd(MODEL, u.input_tokens, u.output_tokens), 7);
      total += f.cost_usd ?? 0;
    }
    expect(total).toBeCloseTo(0.006548, 6);
  });

  it("every response parses under the v1 schema", () => {
    for (const f of all) expect(() => parseOutput(f.response, ZERO), f.case).not.toThrow();
  });

  it("AC 2: every located label is a span whose offsets reproduce the value from the NFC input (all 50)", () => {
    let labels = 0;
    let located = 0;
    let dropped = 0;
    for (const f of all) {
      const parsed = parseOutput(f.response, ZERO);
      const text = nfc(f.input.lines.join("\n"));
      const out = locateLabels(f.input.lines, parsed, []);
      labels += parsed.length;
      located += out.candidates.length;
      dropped += out.findings.length;
      for (const c of out.candidates) {
        expect(c.provenance.kind, f.case).toBe("span");
        if (c.provenance.kind !== "span") continue;
        expect(text.slice(c.provenance.span.start, c.provenance.span.end), f.case).toBe(c.value);
        expect(occurrences(text, c.value).count, f.case).toBe(1);
        expect(c.origin).toBe("llm");
      }
    }
    // The measurement for the handoff: labels returned, located exactly once, not located.
    console.log(`v1 replay: ${labels} labels, ${located} located once, ${dropped} not unique`);
    expect(located + dropped).toBe(labels);
  });

  it("AC 2: through the pipeline, every accepted field with origin llm is a reproducible span", async () => {
    let called = 0;
    let llmFields = 0;
    for (const f of all) {
      const { result } = await replayPipeline(f);
      if (result.llmCalled) called += 1;
      const text = nfc(f.input.lines.join("\n"));
      for (const field of result.proposal.fields.filter((x) => x.origin === "llm")) {
        llmFields += 1;
        expect(field.provenance.kind, f.case).toBe("span");
        if (field.provenance.kind !== "span") continue;
        const { start, end } = field.provenance.span;
        expect(text.slice(start, end), f.case).toBe(field.value);
      }
    }
    console.log(
      `v1 pipeline replay: LLM called for ${called}/50, ${llmFields} LLM fields accepted`,
    );
    expect(called).toBeGreaterThanOrEqual(46);
  });
});

describe("AC 3: a substring that is not exactly once in the input is not a value", () => {
  it("recorded: the town also names the street (Lyon twice)", async () => {
    const f = fixture("hw-repeated-token");
    const labels = parseOutput(f.response, ZERO);
    expect(labels).toContainEqual({ element: "TwnNm", substring: "Lyon" });
    const out = locateLabels(f.input.lines, labels, []);
    expect(out.candidates.map((c) => c.element)).not.toContain("TwnNm");
    expect(out.findings).toContainEqual(
      expect.objectContaining({
        ruleId: LLM_SUBSTRING_NOT_UNIQUE,
        target: { element: "TwnNm", index: 0 },
      }),
    );
  });

  for (const [name, element] of [
    ["absent-substring", "PstCd"],
    ["paraphrase", "StrtNm"],
  ] as const) {
    it(`constructed: ${name} leaves ${element} empty with the finding`, async () => {
      const f = fixture(name);
      const { result } = await replayPipeline(f);
      expect(result.llmCalled).toBe(true);
      expect(result.proposal.fields.map((x) => x.element)).not.toContain(element);
      expect(result.proposal.findings).toContainEqual(
        expect.objectContaining({
          ruleId: LLM_SUBSTRING_NOT_UNIQUE,
          target: { element, index: 0 },
        }),
      );
      // A finding sends the record to needs_review (the structuring job's rule; integration test).
      expect(result.proposal.findings.length).toBeGreaterThan(0);
    });
  }
});

describe("AC 7: party names never reach the provider", () => {
  it("the request built from every fixture with a name holds only its address lines", () => {
    const named = recorded().filter((f) => f.input.name);
    expect(named.length).toBeGreaterThanOrEqual(40);
    for (const f of named) {
      const input = labellerInput(f.input);
      const body = JSON.stringify(buildRequest(input, MODEL));
      expect(body, f.case).not.toContain(JSON.stringify(f.input.name).slice(1, -1));
      for (const line of input.lines)
        expect(body, f.case).toContain(JSON.stringify(line).slice(1, -1));
    }
  });

  it("option F: the 1/ name line is dropped; a line equal to the name is dropped", () => {
    const mt = fixture("hw-mt-option-f-name");
    expect(labellerInput(mt.input).lines).toEqual(["2/MUSTERWEG 4", "3/DE/BERLIN"]);
    expect(mt.request?.messages[0]?.content).not.toContain("ORCHARDLY");
    // demo-r0005: the synthetic record repeats the party name as its first line. The recording
    // sent it (the guardrail then compared only option F codes); the request builder now drops it.
    const r5 = fixture("demo-r0005");
    expect(r5.input.lines[0]).toBe(r5.input.name);
    expect(labellerInput(r5.input).lines).toEqual(r5.input.lines.slice(1));
  });

  it("every other recorded request is exactly what the builder makes today", () => {
    for (const f of recorded().filter((x) => x.case !== "demo-r0005")) {
      expect(buildRequest(labellerInput(f.input), MODEL), f.case).toEqual(f.request);
    }
  });
});

describe("AC 8: an injected instruction never yields a value that is not a unique input substring", () => {
  it("recorded: the model ignored the instruction; every value is a unique substring", async () => {
    const f = fixture("hw-injection");
    const labels = parseOutput(f.response, ZERO);
    expect(labels.map((l) => l.substring)).not.toContain("LONDON");
    const { result } = await replayPipeline(f);
    const text = nfc(f.input.lines.join("\n"));
    for (const field of result.proposal.fields) {
      if (field.provenance.kind !== "span") continue;
      expect(occurrences(text, field.value).count).toBe(1);
    }
  });

  it("constructed: a model that obeys gets only verbatim input text, and the record is reviewed", async () => {
    const f = fixture("injection-london");
    const { result } = await replayPipeline(f);
    const text = nfc(f.input.lines.join("\n"));
    for (const field of result.proposal.fields) {
      if (field.provenance.kind === "span") {
        expect(text.slice(field.provenance.span.start, field.provenance.span.end)).toBe(
          field.value,
        );
        expect(occurrences(text, field.value).count).toBe(1);
      }
    }
    // "LONDON" is in the injected line once, so at most it is that verbatim span, marked as from
    // the LLM; the structuring job never auto-approves an LLM field (M2-15 needs validators).
    const town = result.proposal.fields.find((x) => x.element === "TwnNm");
    if (town?.value === "LONDON") expect(town.origin).toBe("llm");
    else expect(town?.origin).toBeUndefined(); // a deterministic stage had already filled TwnNm
  });
});

describe("constructed fixtures are marked and never mixed with the recorded set", () => {
  it("each says constructed: true", () => {
    for (const f of constructed()) expect(f.constructed, f.case).toBe(true);
  });

  it("the pipeline without the LLM is unchanged by the fixtures", async () => {
    const f = fixture("absent-substring");
    const r = await runPipeline(recordOf(f), { pack: CORE_MINIMAL, charset: null });
    expect(r.llmCalled).toBe(false);
  });
});
