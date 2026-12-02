/**
 * M2-20 AC 1, properties L1, L2 and L4 of `.kiro/specs/payment-file-link/design.md`, 1,000 runs
 * each. Parties and master records are generated over a small pool of accounts (valid IBANs, IBANs
 * with spaces or in lower case, domestic numbers) and names (case, whitespace and legal-form
 * variants of a few names), so matched, ambiguous and none all occur. Each property is checked
 * against a brute-force oracle and catches a planted bug.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  accountKey,
  isApplicable,
  type LinkMaster,
  type LinkParty,
  linkParties,
  normaliseName,
  type PartyLink,
  RECORD_STATES,
} from "../../src/index.js";

const RUNS = 1000;

const ACCOUNTS = [
  { iban: "DE44500105175407324931", other: null },
  { iban: "DE44 5001 0517 5407 3249 31", other: null },
  { iban: null, other: "de44500105175407324931" },
  { iban: "GB82WEST12345698765432", other: null },
  { iban: null, other: "39546991786716" },
  { iban: null, other: "3144342" },
  { iban: null, other: " 3144342" },
  { iban: null, other: null },
];
const NAMES = [
  "Tessaline Trading Pvt Ltd",
  "tessaline  TRADING",
  "Nils Harrowind",
  "NILS HARROWIND",
  "Velmora Payroll Services GmbH",
  "Velmora Payroll Services",
  "Müller AG",
  null,
];
const account = fc.constantFrom(...ACCOUNTS);
const nm = fc.constantFrom(...NAMES);
const masters = fc
  .array(fc.record({ account, name: nm }), { maxLength: 12 })
  .map((xs): LinkMaster[] => xs.map((x, i) => ({ id: `m${String(i).padStart(3, "0")}`, ...x })));
const parties = fc
  .array(fc.record({ account, name: nm }), { minLength: 1, maxLength: 12 })
  .map((xs): LinkParty[] => xs.map((x, i) => ({ id: `p${String(i).padStart(3, "0")}`, ...x })));

/** The brute-force oracle: every master with an equal account key and equal normalised name. */
function hitsOf(p: LinkParty, ms: readonly LinkMaster[]): string[] {
  const k = accountKey(p.account);
  const n = normaliseName(p.name);
  if (k === null || n === null) return [];
  return ms
    .filter((m) => accountKey(m.account) === k && normaliseName(m.name) === n)
    .map((m) => m.id)
    .sort();
}

function checkL1(link: (p: readonly LinkParty[], m: readonly LinkMaster[]) => PartyLink[]) {
  return fc.property(parties, masters, (ps, ms) => {
    const out = link(ps, ms);
    if (out.length !== ps.length) return false;
    return ps.every((p, i) => {
      const l = out[i];
      const hits = hitsOf(p, ms);
      if (!l || l.partyId !== p.id) return false;
      if (hits.length === 1) return l.status === "matched" && l.masterRecordId === hits[0];
      if (hits.length > 1) {
        return (
          l.status === "ambiguous" &&
          l.masterRecordId === null &&
          JSON.stringify(l.candidateIds) === JSON.stringify(hits)
        );
      }
      return l.status === "none" && l.masterRecordId === null && l.candidateIds.length === 0;
    });
  });
}

describe("L1, L2, L4 linkParties", () => {
  it(`L1: matched iff exactly one master record has the same account key and normalised name (${RUNS} runs)`, () => {
    fc.assert(checkL1(linkParties), { numRuns: RUNS });
  });

  it("L1 catches a planted bug: matching on the account key alone", () => {
    const buggy = (ps: readonly LinkParty[], ms: readonly LinkMaster[]): PartyLink[] =>
      ps.map((p) => {
        const hits = ms
          .filter(
            (m) =>
              accountKey(m.account) === accountKey(p.account) && accountKey(p.account) !== null,
          )
          .map((m) => m.id)
          .sort();
        return hits.length === 1
          ? {
              partyId: p.id,
              status: "matched",
              masterRecordId: hits[0] ?? null,
              candidateIds: [],
              key: null,
            }
          : hits.length > 1
            ? {
                partyId: p.id,
                status: "ambiguous",
                masterRecordId: null,
                candidateIds: hits,
                key: null,
              }
            : { partyId: p.id, status: "none", masterRecordId: null, candidateIds: [], key: null };
      });
    expect(fc.check(checkL1(buggy), { numRuns: RUNS, seed: 20261202 }).failed).toBe(true);
  });

  const statusOf = fc.constantFrom(...RECORD_STATES);
  const applied = (status: string, link: PartyLink, apply: (s: string) => boolean) =>
    link.status === "matched" && apply(status);

  it(`L2: a master record not in approved | edited is never applied (${RUNS} runs)`, () => {
    fc.assert(
      fc.property(
        parties,
        masters,
        fc.array(statusOf, { minLength: 12, maxLength: 12 }),
        (ps, ms, st) => {
          const status = new Map(ms.map((m, i) => [m.id, st[i] ?? "pending"]));
          for (const l of linkParties(ps, ms)) {
            const s =
              l.masterRecordId === null ? "pending" : (status.get(l.masterRecordId) ?? "pending");
            if (applied(s, l, isApplicable) && s !== "approved" && s !== "edited") return false;
          }
          return RECORD_STATES.every(
            (s) => isApplicable(s) === (s === "approved" || s === "edited"),
          );
        },
      ),
      { numRuns: RUNS },
    );
  });

  it("L2 catches a planted bug: auto_approvable treated as applicable", () => {
    const buggy = (s: string) => s === "approved" || s === "edited" || s === "auto_approvable";
    const r = fc.check(
      fc.property(statusOf, (s) => buggy(s) === (s === "approved" || s === "edited")),
      { numRuns: RUNS, seed: 20261202 },
    );
    expect(r.failed).toBe(true);
  });

  const L4 = (link: (p: readonly LinkParty[], m: readonly LinkMaster[]) => PartyLink[]) =>
    fc.property(parties, masters, fc.integer(), (ps, ms, seed) => {
      const first = link(ps, ms);
      const again = link(ps, ms);
      // Shuffle the master records: the links per party do not change.
      const shuffled = [...ms].sort(
        (a, b) => ((a.id.charCodeAt(3) * 31 + seed) % 7) - ((b.id.charCodeAt(3) * 31 + seed) % 7),
      );
      const reordered = link(ps, shuffled);
      return (
        JSON.stringify(first) === JSON.stringify(again) &&
        JSON.stringify(first) === JSON.stringify(reordered)
      );
    });

  it(`L4: linking the same inputs twice, in any master order, gives the same links (${RUNS} runs)`, () => {
    fc.assert(L4(linkParties), { numRuns: RUNS });
  });

  it("L4 catches a planted bug: candidates in input order (not sorted)", () => {
    const buggy = (ps: readonly LinkParty[], ms: readonly LinkMaster[]): PartyLink[] =>
      linkParties(ps, ms).map((l) =>
        l.status === "ambiguous"
          ? { ...l, candidateIds: ms.filter((m) => l.candidateIds.includes(m.id)).map((m) => m.id) }
          : l,
      );
    expect(fc.check(L4(buggy), { numRuns: RUNS, seed: 20261202 }).failed).toBe(true);
  });

  it("examples: the demo's ambiguous pair, an IBAN with spaces, a party without an account", () => {
    const ms: LinkMaster[] = [
      {
        id: "a",
        account: { iban: null, other: "39546991786716" },
        name: "Tessaline Trading Pvt Ltd",
      },
      {
        id: "b",
        account: { iban: null, other: "39546991786716" },
        name: "tessaline  trading pvt ltd",
      },
      {
        id: "c",
        account: { iban: null, other: "DE44500105175407324931" },
        name: "Velmora Payroll Services",
      },
    ];
    const out = linkParties(
      [
        {
          id: "p1",
          account: { iban: null, other: "39546991786716" },
          name: "Tessaline Trading Pvt Ltd",
        },
        {
          id: "p2",
          account: { iban: "DE44 5001 0517 5407 3249 31", other: null },
          name: "VELMORA PAYROLL SERVICES GMBH",
        },
        { id: "p3", account: null, name: "Velmora Payroll Services" },
      ],
      ms,
    );
    expect(out.map((l) => l.status)).toEqual(["ambiguous", "matched", "none"]);
    expect(out[0]?.candidateIds).toEqual(["a", "b"]);
    expect(out[1]?.masterRecordId).toBe("c");
  });
});
