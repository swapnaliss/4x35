/**
 * M2-21 AC 1: properties F1–F3 of `.kiro/specs/preflight/design.md`, 1,000 runs each.
 *
 * Inputs are generated over the three message versions, 1–2 PmtInf with 1–4 transactions, parties
 * in every role (agents with and without a BIC), file addresses that are lines only, hybrid or
 * structured, and links in every state (matched, ambiguous, none, kept original) to master records
 * in every record status, with Proposal values that include over-length values, elements .03 lacks
 * and too many address lines. Each property also catches a planted bug (seed 20261202).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type AddressForm,
  type AfterAddress,
  type AppliedField,
  afterAddresses,
  buildAfter,
  ELEMENT_MAP,
  type EvaluablePack,
  fieldsToAddress,
  isApplicable,
  MESSAGE_VERSIONS,
  type MessageVersion,
  type PreflightInput,
  type PreflightLink,
  type PreflightParty,
  type PreflightTransaction,
  type PreflightTxResult,
  partiesOf,
  placedToAddress,
  RECORD_STATES,
  type ResolvedRule,
  type RuleAddress,
  runPreflight,
  sideAddress,
  valueLength,
} from "../../src/index.js";

const RUNS = 1000;
const TIMEOUT = 120_000;
const SEED = 20261202;

const rule = (r: Partial<ResolvedRule> & Pick<ResolvedRule, "id" | "check">): ResolvedRule => ({
  params: {},
  parties: ["debtor", "creditor", "ultimate_debtor", "ultimate_creditor"],
  severity: "reject",
  sourceRef: "src",
  note: "property test pack",
  origin: "_preflight@0.0.1",
  ...r,
});

/** A pack shaped like the launch packs: hybrid/structured rules, an agent rule, a country rule. */
const PACK: EvaluablePack = {
  id: "_preflight",
  version: "0.0.1",
  charset: "cbpr-plus",
  messageVersions: {
    "pain.001.001.03": { forms: ["structured", "hybrid"], adrLineOverflow: true },
    "pain.001.001.09": { forms: ["structured", "hybrid"], adrLineOverflow: true },
    "pain.001.001.12": { forms: ["structured", "hybrid"], adrLineOverflow: true },
  },
  rules: [
    rule({
      id: "hybrid-town-country",
      check: "required-elements",
      params: { elements: ["TwnNm", "Ctry"] },
      when: { form: ["hybrid"] },
    }),
    rule({
      id: "structured-town-country",
      check: "required-elements",
      params: { elements: ["TwnNm", "Ctry"], ifAddressPresent: true },
      when: { form: ["structured"] },
    }),
    rule({
      id: "hybrid-max-two-lines",
      check: "max-adrline",
      params: { max: 2 },
      when: { form: ["hybrid"] },
    }),
    rule({
      id: "unstructured",
      check: "required-elements",
      params: { elements: ["TwnNm", "Ctry"] },
      when: { form: ["unstructured"] },
      severity: "warn",
    }),
    rule({
      id: "agent-without-bic",
      check: "required-elements",
      params: { elements: ["TwnNm", "Ctry"] },
      parties: ["debtor_agent", "creditor_agent"],
      when: { partyBic: false },
    }),
    rule({
      id: "beneficiary-country",
      check: "address-required-when",
      parties: ["creditor"],
      when: { creditorCountry: ["IN", "AE"] },
    }),
  ],
};

const LONG = "Langestraßenname ".repeat(6).trim(); // > 70 code points
const LINE_POOL = [
  "4-4-17 ARAKURA",
  "78, Juniper Road",
  "Arapur 732128",
  "West Bengal",
  "JAPAN",
  "",
];
const FIELD_POOL: Record<string, readonly string[]> = {
  StrtNm: ["Juniper Road", "Ardenweg", LONG],
  BldgNb: ["78", "14", "12345678901234567"],
  BldgNm: ["Brandomir Court", "Tower B"],
  Flr: ["5"],
  PstCd: ["60318", "732128"],
  TwnNm: ["Frankfurt am Main", "Arapur", ""],
  CtrySubDvsn: ["West Bengal"],
  Ctry: ["DE", "IN", "AE", "JP"],
};

const fileAddress: fc.Arbitrary<RuleAddress> = fc
  .record({
    lines: fc.array(fc.constantFrom(...LINE_POOL), { maxLength: 4 }),
    fields: fc.subarray(["StrtNm", "BldgNb", "PstCd", "TwnNm", "Ctry"] as const),
    pick: fc.nat(),
  })
  .map(({ lines, fields, pick }) => ({
    fields: Object.fromEntries(
      fields.map((e, i) => {
        const pool = FIELD_POOL[e] ?? [""];
        return [e, pool[(pick + i) % pool.length] ?? ""];
      }),
    ),
    adrLine: lines,
  }));

const proposalFields: fc.Arbitrary<AppliedField[]> = fc
  .record({
    elements: fc.subarray(Object.keys(FIELD_POOL)),
    lines: fc.array(fc.constantFrom(...LINE_POOL.filter((l) => l !== "")), { maxLength: 3 }),
    pick: fc.nat(),
  })
  .map(({ elements, lines, pick }) => [
    ...elements.map((element, i) => {
      const pool = FIELD_POOL[element] ?? [""];
      return { element, index: 0, value: pool[(pick + i) % pool.length] ?? "" };
    }),
    ...lines.map((value, index) => ({ element: "AdrLine", index, value })),
  ]);

interface Shape {
  version: MessageVersion;
  pmtInfs: number[];
}

const shape: fc.Arbitrary<Shape> = fc.record({
  version: fc.constantFrom(...MESSAGE_VERSIONS),
  pmtInfs: fc.array(fc.integer({ min: 1, max: 4 }), { minLength: 1, maxLength: 2 }),
});

const PMTINF_ROLES = ["debtor", "debtor_agent", "ultimate_debtor"] as const;
const TX_ROLES = ["creditor", "creditor_agent", "ultimate_creditor"] as const;
const LINKABLE = new Set(["debtor", "creditor", "ultimate_debtor", "ultimate_creditor"]);

const input: fc.Arbitrary<PreflightInput> = shape.chain(({ version, pmtInfs }) => {
  const slots: { role: string; pmtInfIndex: number | null; txIndex: number | null }[] = [
    { role: "initiating_party", pmtInfIndex: null, txIndex: null },
  ];
  const transactions: PreflightTransaction[] = [];
  pmtInfs.forEach((n, p) => {
    for (const role of PMTINF_ROLES) slots.push({ role, pmtInfIndex: p, txIndex: null });
    for (let t = 0; t < n; t++) {
      for (const role of TX_ROLES) slots.push({ role, pmtInfIndex: p, txIndex: t });
    }
  });
  return fc
    .record({
      present: fc.array(fc.boolean(), { minLength: slots.length, maxLength: slots.length }),
      addresses: fc.array(fileAddress, { minLength: slots.length, maxLength: slots.length }),
      bics: fc.array(fc.option(fc.constantFrom("VLMRDEF1XXX", "SYNTINBBXXX")), {
        minLength: slots.length,
        maxLength: slots.length,
      }),
      txFacts: fc.array(
        fc.record({
          creditorAccountCountry: fc.option(fc.constantFrom("DE", "IN", "AE")),
          serviceLevel: fc.option(fc.constantFrom("SEPA", "URGP")),
        }),
        { minLength: 8, maxLength: 8 },
      ),
      links: fc.array(
        fc.record({
          linked: fc.boolean(),
          status: fc.constantFrom("matched", "ambiguous", "none") as fc.Arbitrary<
            PreflightLink["status"]
          >,
          choice: fc.constantFrom("open", "keep", "pick"),
          masterStatus: fc.constantFrom(...RECORD_STATES),
          fields: fc.option(proposalFields, { freq: 6 }),
          form: fc.constantFrom("structured", "hybrid") as fc.Arbitrary<AddressForm>,
        }),
        { minLength: slots.length, maxLength: slots.length },
      ),
    })
    .map(({ present, addresses, bics, txFacts, links }) => {
      const parties: PreflightParty[] = [];
      const ls: PreflightLink[] = [];
      slots.forEach((s, i) => {
        if (!present[i] && s.role !== "creditor") return;
        const id = `p${String(i).padStart(3, "0")}`;
        const isAgent = s.role.endsWith("_agent");
        parties.push({
          id,
          order: i,
          role: s.role,
          pmtInfIndex: s.pmtInfIndex,
          txIndex: s.txIndex,
          name: `Party ${i}`,
          address: addresses[i] as RuleAddress,
          bic: isAgent ? (bics[i] ?? null) : null,
        });
        const l = links[i];
        if (l === undefined || !l.linked || !LINKABLE.has(s.role)) return;
        const hasRecord = l.status === "matched" || l.choice === "pick";
        ls.push({
          partyId: id,
          status: l.status,
          masterRecordId: hasRecord ? `m${i}` : null,
          masterStatus: hasRecord ? l.masterStatus : null,
          fields: hasRecord ? l.fields : null,
          form: l.form,
          resolution:
            l.status === "matched" || l.choice === "open"
              ? null
              : l.choice === "keep"
                ? "keep_original"
                : "master_record",
        });
      });
      pmtInfs.forEach((n, p) => {
        for (let t = 0; t < n; t++) {
          const f = txFacts[(p * 4 + t) % txFacts.length];
          transactions.push({
            pmtInfIndex: p,
            txIndex: t,
            endToEndId: `E2E-${p}-${t}`,
            amount: "100.00",
            currency: "EUR",
            serviceLevel: f?.serviceLevel ?? null,
            debtorAgentBic: "VLMRDEF1XXX",
            debtorAccountCountry: "DE",
            creditorAccountCountry: f?.creditorAccountCountry ?? null,
          });
        }
      });
      return { pack: PACK, version, transactions, parties, links: ls };
    });
});

type AfterBuilder = (i: PreflightInput) => Map<string, AfterAddress>;

/** F1: a party's "after" address differs from "before" only when its link is applicable. */
const checkF1 = (build: AfterBuilder) =>
  fc.property(input, (i) => {
    const after = build(i);
    const links = new Map(i.links.map((l) => [l.partyId, l]));
    for (const tx of i.transactions) {
      for (const p of partiesOf(tx, i.parties)) {
        const before = sideAddress(p, "before", after);
        const now = sideAddress(p, "after", after);
        if (JSON.stringify(before) === JSON.stringify(now)) continue;
        const l = links.get(p.id);
        if (!l || l.masterRecordId === null || !isApplicable(l.masterStatus ?? "")) return false;
      }
    }
    // Nothing outside the parties of a transaction changes: initiating party and unknown ids.
    for (const id of after.keys()) if (!links.has(id)) return false;
    return true;
  });

/** F2: every applied address fits the element map of the version, lengths included. */
const checkF2 = (build: AfterBuilder) =>
  fc.property(input, (i) => {
    const map = ELEMENT_MAP[i.version];
    for (const a of build(i).values()) {
      if (!a.applied) continue;
      const lines = a.placed.filter((e) => e.element === "AdrLine");
      if (lines.length > map.adrLine.maxOccurs) return false;
      if (a.form === "hybrid" && lines.length > 2) return false;
      if (a.form === "structured" && lines.length > 0) return false;
      for (const e of a.placed) {
        const max =
          e.element === "AdrLine"
            ? map.adrLine.max
            : map.elements.find((r) => r.element === e.element)?.max;
        if (max === undefined || valueLength(e.value) > max || e.value.trim() === "") return false;
      }
      const has = (el: string) => a.placed.some((e) => e.element === el);
      if (a.form === "hybrid" && !(has("TwnNm") && has("Ctry"))) return false;
    }
    return true;
  });

const shuffled = <T>(xs: readonly T[], seed: number): T[] =>
  xs
    .map((x, k) => ({ x, k: (k * 7919 + seed) % 104729 }))
    .sort((a, b) => a.k - b.k)
    .map((v) => v.x);

type Runner = (i: PreflightInput) => PreflightTxResult[];

/** F3: the same file, links and pack version give the same results, in any input order. */
const checkF3 = (run: Runner) =>
  fc.property(input, fc.nat(), (i, seed) => {
    const again: PreflightInput = {
      ...i,
      transactions: shuffled(i.transactions, seed),
      parties: shuffled(i.parties, seed + 1),
      links: shuffled(i.links, seed + 2),
    };
    return JSON.stringify(run(i)) === JSON.stringify(run(again));
  });

describe("pre-flight properties (M2-21 AC 1)", () => {
  it(
    "the generator reaches every outcome (the properties are not vacuous)",
    () => {
      const seen = new Set<string>();
      for (const i of fc.sample(input, { numRuns: 500, seed: SEED })) {
        for (const r of runPreflight(i)) {
          seen.add(`before:${r.beforeStatus}`);
          seen.add(`after:${r.status}`);
          for (const p of r.parties) {
            seen.add(`link:${p.link}`);
            if (p.notAppliedReason) seen.add(`reason:${p.notAppliedReason}`);
          }
        }
      }
      for (const want of [
        "before:red",
        "before:amber",
        "before:green",
        "after:green",
        "link:applied",
        "link:not_approved",
        "link:ambiguous",
        "link:kept_original",
        "link:unlinked",
        "reason:placement",
        "reason:hybrid_town_country",
      ]) {
        expect(seen, want).toContain(want);
      }
    },
    TIMEOUT,
  );

  it(
    "F1: after differs from before only in the PstlAdr of linked, applied parties (1,000 runs)",
    () => {
      fc.assert(checkF1(afterAddresses), { numRuns: RUNS });
    },
    TIMEOUT,
  );

  it(
    "F1 catches a planted bug: a link applied whatever the master record's status",
    () => {
      const buggy: AfterBuilder = (i) =>
        afterAddresses({ ...i, links: i.links.map((l) => ({ ...l, masterStatus: "approved" })) });
      expect(fc.check(checkF1(buggy), { numRuns: RUNS, seed: SEED }).failed).toBe(true);
    },
    TIMEOUT,
  );

  it(
    "F2: every applied address fits the element map and the XSD lengths (1,000 runs)",
    () => {
      fc.assert(checkF2(afterAddresses), { numRuns: RUNS });
    },
    TIMEOUT,
  );

  it(
    "F2 catches a planted bug: the Proposal applied without placement",
    () => {
      const buggy: AfterBuilder = (i) => {
        const out = new Map<string, AfterAddress>();
        for (const l of i.links) {
          const real = buildAfter(l, i.version, i.pack);
          if (l.fields === null || l.masterRecordId === null) {
            out.set(l.partyId, real);
            continue;
          }
          const address = fieldsToAddress(l.fields);
          const placed = [
            ...Object.entries(address.fields).map(([element, value]) => ({
              element: element as "StrtNm",
              value: value ?? "",
            })),
            ...address.adrLine.map((value) => ({ element: "AdrLine" as const, value })),
          ];
          out.set(l.partyId, {
            applied: true,
            masterRecordId: l.masterRecordId,
            address: placedToAddress(placed),
            placed,
            form: l.form,
            findings: [],
          });
        }
        return out;
      };
      expect(fc.check(checkF2(buggy), { numRuns: RUNS, seed: SEED }).failed).toBe(true);
    },
    TIMEOUT,
  );

  it(
    "F3: the same file, links and pack version give the same results (1,000 runs)",
    () => {
      fc.assert(
        checkF3((i) => runPreflight(i)),
        { numRuns: RUNS },
      );
    },
    TIMEOUT,
  );

  it(
    "F3 catches a planted bug: results in input order instead of file order",
    () => {
      const buggy: Runner = (i) => {
        const byId = new Map(runPreflight(i).map((r) => [r.txId, r]));
        return i.transactions.flatMap((t) => {
          const r = byId.get(`${t.pmtInfIndex}:${t.txIndex}`);
          return r ? [r] : [];
        });
      };
      expect(fc.check(checkF3(buggy), { numRuns: RUNS, seed: SEED }).failed).toBe(true);
    },
    TIMEOUT,
  );
});
