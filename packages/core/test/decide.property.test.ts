/**
 * M2-17 AC 1: properties V1-V4 of `.kiro/specs/review/design.md`, 1,000 runs each over generated
 * decision sequences, and each run against a planted bug that it must catch.
 *
 * A scenario is a record (any of the eight statuses, any version, 1..4 generated address lines in
 * NFC or NFD, Latin, CJK, Cyrillic, Devanagari, Arabic) with a Proposal of span fields, a batch (any
 * status, uploader u1 or u2, structured or hybrid, a pain.001 version or none, a pack that allows
 * AdrLine overflow or not, a charset or none), four-eyes on or off, and a sequence of 1..8 requests
 * by u1, u2 or a token: every action, current or stale versions, and edits with unchanged, new,
 * over-length and out-of-charset values in any element, BldgNm and Flr included.
 */
import { isDeepStrictEqual } from "node:util";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  batchStatusAfter,
  buildProposal,
  bulkApproveVerdict,
  type Candidate,
  CHARSET_IDS,
  type CharsetId,
  canTransitionRecord,
  charactersOutside,
  type DecideInput,
  type DecideResult,
  decide,
  type EditField,
  ELEMENT_MAX_LENGTH,
  ELEMENT_UNAVAILABLE,
  type Element,
  isSettled,
  MESSAGE_VERSIONS,
  type MessageVersion,
  nfc,
  type PlacementPack,
  RECORD_STATES,
  type RecordStatus,
  type ReviewAction,
  type ReviewActor,
  recordInput,
  type StoredField,
  targetStatus,
  valueLength,
} from "../src/index.js";
import { NUM_RUNS, originalLines, spanOf, valueOfLength, word } from "./arbitraries.js";

type Decide = typeof decide;

const PACK = { id: "cbpr-plus-generic", version: "1.1.0" };
const EDIT_ELEMENTS = [
  "StrtNm",
  "BldgNb",
  "BldgNm",
  "Flr",
  "PstCd",
  "TwnNm",
  "CtrySubDvsn",
  "Ctry",
  "AdrLine",
] as const satisfies readonly Element[];
const ACTORS: readonly ReviewActor[] = [
  { kind: "session", id: "00000000-0000-4000-8000-0000000000a1" },
  { kind: "session", id: "00000000-0000-4000-8000-0000000000a2" },
  { kind: "token", id: "00000000-0000-4000-8000-0000000000f1" },
];
const UPLOADERS = [ACTORS[0]?.id ?? "", ACTORS[1]?.id ?? ""];

interface State {
  status: RecordStatus;
  version: number;
  fields: readonly StoredField[];
  findings: DecideInput["proposal"]["findings"];
}

interface Step {
  actor: ReviewActor;
  action: ReviewAction;
  /** 0 = the current version; otherwise this offset is added (a stale version). */
  staleBy: number;
  /** Prior fields kept (by position) and the new values of the edit. */
  keep: boolean[];
  added: EditField[];
}

interface Scenario {
  lines: readonly string[];
  initial: State;
  batch: DecideInput["batch"];
  fourEyes: boolean;
  placement: PlacementPack;
  charset: CharsetId | null;
  steps: Step[];
}

/** An edit value: a word, a value over the element's limit, or one with characters outside sets. */
const editValue = (e: Element) =>
  fc.oneof(
    { weight: 3, arbitrary: word },
    { weight: 2, arbitrary: valueOfLength(ELEMENT_MAX_LENGTH[e] + 1) },
    {
      weight: 1,
      arbitrary: fc
        .integer({ min: 2, max: 9 })
        .chain((n) => valueOfLength(ELEMENT_MAX_LENGTH[e] + n)),
    },
    {
      weight: 2,
      arbitrary: fc.constantFrom(
        "Straße 5",
        "東京都千代田区",
        "Тверская",
        "Rue d'Été",
        "Main St #4",
      ),
    },
  );

const editField: fc.Arbitrary<EditField> = fc.constantFrom(...EDIT_ELEMENTS).chain((element) =>
  fc.record({
    element: fc.constant(element),
    index: element === "AdrLine" ? fc.integer({ min: 0, max: 2 }) : fc.constant(0),
    value: editValue(element),
  }),
);

const step: fc.Arbitrary<Step> = fc.record({
  actor: fc.constantFrom(...ACTORS),
  action: fc.constantFrom<ReviewAction>("approve", "edit", "edit", "unknown", "reopen"),
  staleBy: fc.oneof(
    { weight: 3, arbitrary: fc.constant(0) },
    { weight: 1, arbitrary: fc.integer({ min: -3, max: 3 }) },
  ),
  keep: fc.array(fc.boolean(), { maxLength: 8 }),
  added: fc.array(editField, { maxLength: 4 }),
});

const scenario: fc.Arbitrary<Scenario> = originalLines.chain((lines) => {
  const text = nfc(recordInput(lines));
  const spanField = fc.tuple(fc.constantFrom(...EDIT_ELEMENTS), spanOf(text));
  return fc.record({
    lines: fc.constant(lines),
    initial: fc
      .record({
        status: fc.constantFrom(...RECORD_STATES),
        version: fc.integer({ min: 0, max: 20 }),
        spans: fc.array(spanField, { maxLength: 5 }),
      })
      .map(({ status, version, spans }) => {
        const candidates: Candidate[] = spans.map(([element, span]) => ({
          element: { element, index: 0 },
          value: text.slice(span.start, span.end),
          provenance: { kind: "span", span },
        }));
        const p = buildProposal({ id: "r1", originalLines: lines }, PACK, candidates);
        return { status, version, fields: p.fields, findings: p.findings };
      }),
    batch: fc.record({
      status: fc.oneof(
        { weight: 4, arbitrary: fc.constantFrom("ready_for_review" as const, "reviewed" as const) },
        {
          weight: 1,
          arbitrary: fc.constantFrom(
            "structuring" as const,
            "exported" as const,
            "purged" as const,
          ),
        },
      ),
      createdBy: fc.constantFrom(...UPLOADERS),
      form: fc.constantFrom("structured" as const, "hybrid" as const),
      messageVersion: fc.option(fc.constantFrom<MessageVersion>(...MESSAGE_VERSIONS), {
        nil: null,
      }),
    }),
    fourEyes: fc.boolean(),
    placement: fc.boolean().map(
      (overflow): PlacementPack => ({
        ...PACK,
        messageVersions: Object.fromEntries(
          MESSAGE_VERSIONS.map((v) => [
            v,
            { forms: ["structured", "hybrid"], adrLineOverflow: overflow },
          ]),
        ),
      }),
    ),
    charset: fc.option(fc.constantFrom<CharsetId>(...CHARSET_IDS), { nil: null }),
    steps: fc.array(step, { minLength: 1, maxLength: 8 }),
  });
});

/** The request of a step against the current state. */
function inputOf(s: Scenario, state: State, st: Step): DecideInput {
  const fields =
    st.action === "edit"
      ? dedupe([
          ...state.fields
            .filter((_, i) => st.keep[i] === true)
            .map((f) => ({ element: f.element, index: f.index, value: f.value })),
          ...st.added,
        ])
      : undefined;
  return {
    record: { id: "r1", status: state.status, version: state.version, originalLines: s.lines },
    batch: s.batch,
    proposal: { pack: PACK, fields: state.fields, findings: state.findings },
    actor: st.actor,
    fourEyes: s.fourEyes,
    placement: s.placement,
    charset: s.charset,
    request: {
      action: st.action,
      proposalVersion: state.version + st.staleBy,
      ...(fields === undefined ? {} : { fields }),
    },
  };
}

function dedupe(fields: EditField[]): EditField[] {
  const out = new Map<string, EditField>();
  for (const f of fields) out.set(`${f.element}#${f.index}`, f);
  return [...out.values()];
}

/** Runs a scenario through `d`, calling `check` with every step's input, result and prior state. */
function run(
  s: Scenario,
  d: Decide,
  check: (input: DecideInput, result: DecideResult, before: State) => void,
): void {
  let state: State = s.initial;
  for (const st of s.steps) {
    const input = inputOf(s, state, st);
    const result = d(input);
    check(input, result, state);
    if (result.ok) {
      state = {
        status: result.status,
        version: result.version,
        fields: result.proposal?.fields ?? state.fields,
        findings: result.proposal?.findings ?? state.findings,
      };
    }
  }
}

const v1 = (d: Decide) =>
  fc.property(scenario, (s) =>
    run(s, d, (input, result, before) => {
      if (!result.ok) return;
      expect(RECORD_STATES).toContain(result.status);
      // Only drawn edges; the one non-move is a token edit that leaves needs_review where it is.
      const stays = input.actor.kind === "token" && input.request.action === "edit";
      const moved = canTransitionRecord(before.status, result.status);
      expect(
        moved || (stays && before.status === "needs_review" && result.status === "needs_review"),
      ).toBe(true);
      expect(["ready_for_review", "reviewed"]).toContain(input.batch.status);
      expect(result.version).toBe(before.version + 1);
    }),
  );

const v2 = (d: Decide) =>
  fc.property(scenario, (s) =>
    run(s, d, (input, result, before) => {
      if (input.request.proposalVersion === before.version) return;
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.currentVersion).toBe(before.version);
        expect(result.currentStatus).toBe(before.status);
        expect("proposal" in result).toBe(false);
      }
    }),
  );

const v3 = (d: Decide) =>
  fc.property(
    scenario.map((s) => ({ ...s, fourEyes: true })),
    (s) =>
      run(s, d, (input, result) => {
        if (input.request.action !== "approve") return;
        if (input.actor.kind === "token" || input.actor.id === input.batch.createdBy) {
          expect(result.ok).toBe(false);
        }
      }),
  );

const v4 = (d: Decide) =>
  fc.property(scenario, (s) =>
    run(s, d, (input, result, before) => {
      if (!result.ok || input.request.action !== "edit" || !result.proposal) return;
      const p = result.proposal;
      const prior = new Map(before.fields.map((f) => [`${f.element}#${f.index}`, f]));
      const expected =
        input.actor.kind === "token"
          ? { kind: "external", tokenId: input.actor.id }
          : { kind: "human", actorId: input.actor.id };
      // Each changed value claims its own stored field: a kept field with the same value (an
      // earlier edit's, earlier provenance) must not stand in for it (BL-01 7347564787).
      const claimed = new Set<StoredField>();
      for (const f of input.request.fields ?? []) {
        const old = prior.get(`${f.element}#${f.index}`);
        if (old !== undefined && old.value === f.value) continue;
        // The changed value is stored whole, at its occurrence or (element map) on an AdrLine,
        // with this actor's provenance.
        const stored = p.fields.find(
          (x) =>
            !claimed.has(x) &&
            x.value === f.value &&
            (x.element === f.element || x.element === "AdrLine") &&
            isDeepStrictEqual(x.provenance, expected),
        );
        expect(stored, `${f.element} kept whole with ${JSON.stringify(expected)}`).toBeDefined();
        if (!stored) continue;
        claimed.add(stored);
        if (valueLength(f.value) > ELEMENT_MAX_LENGTH[stored.element]) {
          expect(
            p.findings.some(
              (x) =>
                x.ruleId === "length.exceeded" &&
                x.target?.element === stored.element &&
                x.target.index === stored.index,
            ),
          ).toBe(true);
        }
        if (input.charset !== null && charactersOutside(f.value, input.charset).length > 0) {
          expect(
            p.findings.some(
              (x) =>
                x.ruleId === "charset.outside" &&
                x.target?.element === stored.element &&
                x.target.index === stored.index,
            ),
          ).toBe(true);
        }
      }
      // No value enters as human or external except the edit's own (or an earlier edit's, kept).
      for (const x of p.fields) {
        if (x.provenance.kind !== "human" && x.provenance.kind !== "external") continue;
        const old = prior.get(`${x.element}#${x.index}`);
        const kept = old !== undefined && old.value === x.value;
        if (!kept) expect(x.provenance).toEqual(expected);
      }
      expect(result.decision.fields?.map((f) => f.value)).toEqual(p.fields.map((f) => f.value));
    }),
  );

function expectCaught(name: string, property: fc.IPropertyWithHooks<[Scenario]>, seed: number) {
  const out = fc.check(property, { numRuns: NUM_RUNS, seed });
  expect(out.failed, `${name}: the planted bug was not caught`).toBe(true);
  console.log(`${name}: planted bug caught after ${out.numRuns} runs; seed=${out.seed}`);
}

// Planted bugs: each is a plausible mistake in `decide`, wrapped around the real one.
/** Approve from any state (the transition check forgotten). */
const anyApprove: Decide = (input) => {
  const r = decide(input);
  if (r.ok || input.request.action !== "approve" || r.reason !== "illegal_transition") return r;
  return {
    ok: true,
    status: "approved",
    version: input.record.version + 1,
    decision: { action: "approve", fields: null },
    proposal: null,
  };
};
/** The version check forgotten. */
const noVersionCheck: Decide = (input) =>
  decide({ ...input, request: { ...input.request, proposalVersion: input.record.version } });
/** Four-eyes read from the wrong setting (always off). */
const noFourEyes: Decide = (input) => decide({ ...input, fourEyes: false });
/** Edited values cut to the element's limit before they are stored. */
const truncating: Decide = (input) =>
  decide({
    ...input,
    request: {
      ...input.request,
      ...(input.request.fields
        ? {
            fields: input.request.fields.map((f) => ({
              ...f,
              value: [...f.value].slice(0, ELEMENT_MAX_LENGTH[f.element]).join(""),
            })),
          }
        : {}),
    },
  });

/**
 * BL-01 7347564787: the V4 counterexample from CI (seed -1802989492), shrunk by fast-check.
 * A's edit puts BldgNm on AdrLine#0 (pain.001.001.03 element map); after a reopen, B keeps it and
 * adds Flr with the same value, which lands on AdrLine#1 as B's. The old oracle matched the kept
 * AdrLine#0 (A's) for B's Flr; `decide` was right.
 */
const V4_CX_7347564787: Scenario = {
  lines: [
    "\u093fJEw21   \u064a6\u0441s m-u\u030bcd \u0435\u0308\u0435u\u030b\u0442-\u5730\t\t\t\u5927\u5e02/C\u0327\u04323 1\u0433KmC\u0327F\u00a0\u00a0\u00a039\u00f8\u0902 \u0917\u5e02\u4eacA\u030a\u092c\u8defoa\u0327\u030a\u6d66au\u030b \u043a\u0433,N\u0303\u0627\u962a\u0639\u044f\u0434U\u030b\u533a ",
    " (\u5343Sn\u0303Q\u65b0'\u0627\u0924w 4j\u7530\u0308R\u4e00i5C\u0327E\u0302(\u4e0a\u202f\u00a0Q\u00a0\u00a0\u00a0\u0443\u4e8c\u0440\u0308\u3000",
  ],
  initial: {
    status: "needs_review",
    version: 0,
    fields: [],
    findings: [],
  },
  batch: {
    status: "ready_for_review",
    createdBy: "00000000-0000-4000-8000-0000000000a1",
    form: "hybrid",
    messageVersion: "pain.001.001.03",
  },
  fourEyes: false,
  placement: {
    id: "cbpr-plus-generic",
    version: "1.1.0",
    messageVersions: {
      "pain.001.001.03": {
        forms: ["structured", "hybrid"],
        adrLineOverflow: true,
      },
      "pain.001.001.09": {
        forms: ["structured", "hybrid"],
        adrLineOverflow: true,
      },
      "pain.001.001.12": {
        forms: ["structured", "hybrid"],
        adrLineOverflow: true,
      },
    },
  },
  charset: null,
  steps: [
    {
      actor: {
        kind: "session",
        id: "00000000-0000-4000-8000-0000000000a1",
      },
      action: "edit",
      staleBy: 0,
      keep: [],
      added: [
        {
          element: "BldgNm",
          index: 0,
          value: "\u0422\u0432\u0435\u0440\u0441\u043a\u0430\u044f",
        },
      ],
    },
    {
      actor: {
        kind: "session",
        id: "00000000-0000-4000-8000-0000000000a1",
      },
      action: "reopen",
      staleBy: 0,
      keep: [],
      added: [],
    },
    {
      actor: {
        kind: "session",
        id: "00000000-0000-4000-8000-0000000000a2",
      },
      action: "edit",
      staleBy: 0,
      keep: [true],
      added: [
        {
          element: "Flr",
          index: 0,
          value: "\u0422\u0432\u0435\u0440\u0441\u043a\u0430\u044f",
        },
      ],
    },
    {
      actor: {
        kind: "session",
        id: "00000000-0000-4000-8000-0000000000a1",
      },
      action: "approve",
      staleBy: 0,
      keep: [],
      added: [],
    },
  ],
};

describe("decide (M2-17 AC 1)", () => {
  it(`V1 the record state machine is never left (${NUM_RUNS} runs)`, () => {
    fc.assert(v1(decide), { numRuns: NUM_RUNS });
  });
  it(`V2 a decision with a stale proposalVersion changes nothing (${NUM_RUNS} runs)`, () => {
    fc.assert(v2(decide), { numRuns: NUM_RUNS });
  });
  it(`V3 with four-eyes on, the uploader's approve never succeeds (${NUM_RUNS} runs)`, () => {
    fc.assert(v3(decide), { numRuns: NUM_RUNS });
  });
  it(`V4 an edit stores human/external values whole; over-length and out-of-charset are findings (${NUM_RUNS} runs)`, () => {
    fc.assert(v4(decide), { numRuns: NUM_RUNS });
  });
  it("V4 regression (BL-01 7347564787): a same-value element-mapped edit next to a kept AdrLine", () => {
    fc.assert(v4(decide), { examples: [[V4_CX_7347564787]], numRuns: 1 });
  });

  it("V1 catches a planted bug: approve from any state", () => {
    expectCaught("V1", v1(anyApprove), 1701);
  });
  it("V2 catches a planted bug: the version check forgotten", () => {
    expectCaught("V2", v2(noVersionCheck), 1702);
  });
  it("V3 catches a planted bug: four-eyes ignored", () => {
    expectCaught("V3", v3(noFourEyes), 1703);
  });
  it("V4 catches a planted bug: edited values truncated", () => {
    expectCaught("V4", v4(truncating), 1704);
  });
});

describe("decide: examples", () => {
  const lines = ["Sample Road 12", "10115 Testville", "DE"];
  const base = (over: Partial<DecideInput> = {}): DecideInput => ({
    record: { id: "r1", status: "needs_review", version: 3, originalLines: lines },
    batch: {
      status: "ready_for_review",
      createdBy: UPLOADERS[0] ?? "",
      form: "hybrid",
      messageVersion: null,
    },
    proposal: { pack: PACK, fields: [], findings: [] },
    actor: ACTORS[1] as ReviewActor,
    fourEyes: false,
    placement: null,
    charset: null,
    request: { action: "approve", proposalVersion: 3 },
    ...over,
  });

  it("a 71-character StrtNm is kept whole with length.exceeded", () => {
    const value = "S".repeat(71);
    const r = decide(
      base({
        request: {
          action: "edit",
          proposalVersion: 3,
          fields: [{ element: "StrtNm", index: 0, value }],
        },
      }),
    );
    expect(r.ok && r.status).toBe("edited");
    if (!r.ok || !r.proposal) throw new Error("edit refused");
    expect(r.proposal.fields[0]?.value).toBe(value);
    expect(r.proposal.findings.map((f) => f.ruleId)).toContain("length.exceeded");
  });

  it("BldgNm on pain.001.001.03: AdrLine in hybrid with overflow, otherwise a finding", () => {
    const placement = (overflow: boolean): PlacementPack => ({
      ...PACK,
      messageVersions: {
        "pain.001.001.03": { forms: ["structured", "hybrid"], adrLineOverflow: overflow },
      },
    });
    const edit = (form: "hybrid" | "structured", overflow: boolean) =>
      decide(
        base({
          batch: {
            status: "ready_for_review",
            createdBy: UPLOADERS[0] ?? "",
            form,
            messageVersion: "pain.001.001.03",
          },
          placement: placement(overflow),
          request: {
            action: "edit",
            proposalVersion: 3,
            fields: [{ element: "BldgNm", index: 0, value: "Merrowind Tower" }],
          },
        }),
      );
    const routed = edit("hybrid", true);
    if (!routed.ok || !routed.proposal) throw new Error("refused");
    expect(routed.proposal.fields.map((f) => [f.element, f.index, f.value])).toEqual([
      ["AdrLine", 0, "Merrowind Tower"],
    ]);
    for (const [form, overflow] of [
      ["hybrid", false],
      ["structured", true],
    ] as const) {
      const r = edit(form, overflow);
      if (!r.ok || !r.proposal) throw new Error("refused");
      expect(r.proposal.fields.map((f) => f.element)).toEqual(["BldgNm"]);
      expect(r.proposal.findings.map((f) => f.ruleId)).toContain(ELEMENT_UNAVAILABLE);
    }
  });

  it("refusals: stale, four-eyes, token approve, illegal move, batch not in review, bad fields", () => {
    const reason = (r: DecideResult) => (r.ok ? "ok" : r.reason);
    expect(reason(decide(base({ request: { action: "approve", proposalVersion: 2 } })))).toBe(
      "version_conflict",
    );
    expect(reason(decide(base({ fourEyes: true, actor: ACTORS[0] as ReviewActor })))).toBe(
      "four_eyes",
    );
    expect(reason(decide(base({ fourEyes: false, actor: ACTORS[0] as ReviewActor })))).toBe("ok");
    expect(reason(decide(base({ actor: ACTORS[2] as ReviewActor })))).toBe("token_cannot_approve");
    expect(
      reason(
        decide(
          base({ record: { id: "r1", status: "approved", version: 3, originalLines: lines } }),
        ),
      ),
    ).toBe("illegal_transition");
    expect(
      reason(
        decide(
          base({
            batch: { status: "exported", createdBy: "x", form: "hybrid", messageVersion: null },
          }),
        ),
      ),
    ).toBe("batch_not_in_review");
    expect(
      reason(
        decide(
          base({
            request: {
              action: "edit",
              proposalVersion: 3,
              fields: [{ element: "StrtNm", index: 0, value: "  " }],
            },
          }),
        ),
      ),
    ).toBe("invalid_fields");
  });

  it("M2-19 owner decision (#41): an edit of an auto-approvable record, session or token, moves it to needs_review", () => {
    const editOf = (actor: ReviewActor, status: "auto_approvable" | "needs_review") =>
      decide(
        base({
          actor,
          record: { id: "r1", status, version: 3, originalLines: lines },
          request: {
            action: "edit",
            proposalVersion: 3,
            fields: [{ element: "TwnNm", index: 0, value: "Testville" }],
          },
        }),
      );
    const session = ACTORS[1] as ReviewActor;
    const token = ACTORS[2] as ReviewActor;
    for (const [actor, kind] of [
      [session, "human"],
      [token, "external"],
    ] as const) {
      const r = editOf(actor, "auto_approvable");
      if (!r.ok || !r.proposal) throw new Error(`refused: ${r.ok ? "" : r.reason}`);
      expect(r.status).toBe("needs_review");
      expect(r.version).toBe(4);
      expect(r.decision.action).toBe("edit");
      expect(r.proposal.fields.find((f) => f.element === "TwnNm")?.provenance.kind).toBe(kind);
    }
    // From needs_review nothing changed: a session edit settles it, a token edit leaves it.
    const s = editOf(session, "needs_review");
    const t = editOf(token, "needs_review");
    expect(s.ok && s.status).toBe("edited");
    expect(t.ok && t.status).toBe("needs_review");
    expect(targetStatus("auto_approvable", "edit", "session")).toBe("needs_review");
    expect(targetStatus("auto_approvable", "edit", "token")).toBe("needs_review");
    expect(targetStatus("needs_review", "edit", "session")).toBe("edited");
    expect(targetStatus("approved", "edit", "session")).toBeUndefined();
  });

  it("a token edit stores external values and leaves the record in needs_review", () => {
    const r = decide(
      base({
        actor: ACTORS[2] as ReviewActor,
        request: {
          action: "edit",
          proposalVersion: 3,
          fields: [{ element: "TwnNm", index: 0, value: "Testville" }],
        },
      }),
    );
    if (!r.ok || !r.proposal) throw new Error("refused");
    expect(r.status).toBe("needs_review");
    expect(r.proposal.fields[0]?.provenance).toEqual({ kind: "external", tokenId: ACTORS[2]?.id });
  });

  it("batch status after a decision, settled states and bulk verdicts", () => {
    expect(batchStatusAfter("ready_for_review", true)).toBe("reviewed");
    expect(batchStatusAfter("reviewed", false)).toBe("ready_for_review");
    expect(batchStatusAfter("reviewed", true)).toBe("reviewed");
    expect(RECORD_STATES.filter(isSettled)).toEqual([
      "already_valid",
      "approved",
      "edited",
      "unknown",
    ]);
    const v = (
      status: RecordStatus,
      version: number,
      actor = ACTORS[1] as ReviewActor,
      fourEyes = false,
    ) =>
      bulkApproveVerdict({
        record: { status, version },
        proposalVersion: 1,
        actor,
        fourEyes,
        uploader: UPLOADERS[0] ?? "",
      });
    expect(v("auto_approvable", 1)).toBe("ok");
    expect(v("auto_approvable", 2)).toBe("conflict");
    expect(v("needs_review", 1)).toBe("not_auto_approvable");
    expect(v("auto_approvable", 1, ACTORS[0] as ReviewActor, true)).toBe("forbidden");
    expect(
      bulkApproveVerdict({
        record: undefined,
        proposalVersion: 1,
        actor: ACTORS[1] as ReviewActor,
        fourEyes: false,
        uploader: "",
      }),
    ).toBe("forbidden");
  });
});
