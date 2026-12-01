// transform-table@2 (M2-10): closed membership, chain ids, and replay through the Proposal
// constructor.
import { describe, expect, it } from "vitest";
import { buildProposal } from "../proposal.js";
import { proposeField } from "../provenance.js";
import {
  CHAIN_VERSION,
  chainId,
  getTransform,
  TRANSFORM_TABLE_VERSION,
  TRANSFORMS,
  transformChain,
  transformRef,
} from "./table.js";

describe("transform-table@2", () => {
  it("is closed and versioned: these entries, each at version 1, nothing else", () => {
    expect(TRANSFORM_TABLE_VERSION).toBe("transform-table@2");
    expect(TRANSFORMS.map((t) => `${t.id}@${t.version}`)).toEqual([
      "nfc@1",
      "whitespace.collapse@1",
      "case.upper@1",
      "country-alias@1",
      "iso9-cyrillic@1",
      "latin-ascii@1",
      ...[
        "at",
        "be",
        "br",
        "ch",
        "cz",
        "de",
        "dk",
        "es",
        "fi",
        "fr",
        "gb",
        "hu",
        "it",
        "lu",
        "nl",
        "no",
        "pl",
        "pt",
        "se",
      ].map((cc) => `postcode-format.${cc}@1`),
    ]);
    expect(Object.isFrozen(TRANSFORMS)).toBe(true);
    for (const t of TRANSFORMS) expect(Object.isFrozen(t)).toBe(true);
  });

  it("every entry is total: it returns a string for odd input and never throws", () => {
    for (const t of TRANSFORMS) {
      for (const s of ["", " ", "\u0000", "🏠", "á", "東京", "Щ"]) {
        expect(typeof t.apply(s)).toBe("string");
      }
    }
  });
});

describe("chains", () => {
  const members = [
    { id: "iso9-cyrillic", version: 1 },
    { id: "latin-ascii", version: 1 },
  ];

  it("a chain id lists members as id@version joined by > at the table version", () => {
    expect(chainId(members)).toBe("iso9-cyrillic@1>latin-ascii@1");
    expect(transformRef(members)).toEqual({ id: "iso9-cyrillic@1>latin-ascii@1", version: 2 });
    expect(CHAIN_VERSION).toBe(2);
    expect(transformRef([{ id: "nfc", version: 1 }])).toEqual({ id: "nfc", version: 1 });
  });

  it("getTransform composes the members in order", () => {
    const t = getTransform("iso9-cyrillic@1>latin-ascii@1", 2);
    expect(t?.apply("Щёлково")).toBe("Selkovo");
    expect(getTransform("latin-ascii@1>iso9-cyrillic@1", 2)?.apply("Щёлково")).toBe("Ŝëlkovo");
  });

  it("transformChain lists the members; an unknown member or version resolves nothing", () => {
    expect(transformChain({ id: "iso9-cyrillic@1>latin-ascii@1", version: 2 })).toEqual(members);
    expect(transformChain({ id: "nfc", version: 1 })).toEqual([{ id: "nfc", version: 1 }]);
    expect(transformChain({ id: "iso9-cyrillic@1>latin-ascii@1", version: 1 })).toBeUndefined();
    expect(transformChain({ id: "iso9-cyrillic@1>romaji@1", version: 2 })).toBeUndefined();
    expect(transformChain({ id: "iso9-cyrillic@2>latin-ascii@1", version: 2 })).toBeUndefined();
    expect(transformChain({ id: "nfc@1", version: 2 })).toBeUndefined();
    expect(getTransform("iso9-cyrillic@1>romaji@1", 2)).toBeUndefined();
  });

  it("the Proposal constructor replays a chain and rejects a wrong value or an unknown chain", () => {
    const input = "ул. Примерная 1\nЩёлково";
    const source = { start: 16, end: 23 };
    const ref = { id: "iso9-cyrillic@1>latin-ascii@1", version: 2 };
    const ok = proposeField(input, "TwnNm", "Selkovo", {
      kind: "transform",
      transform: ref,
      source,
    });
    expect(ok.ok).toBe(true);
    const bad = proposeField(input, "TwnNm", "Shchyolkovo", {
      kind: "transform",
      transform: ref,
      source,
    });
    expect(bad).toEqual({ ok: false, reason: "transform.mismatch" });
    const unknown = proposeField(input, "TwnNm", "Selkovo", {
      kind: "transform",
      transform: { id: "iso9-cyrillic@1>romaji@1", version: 2 },
      source,
    });
    expect(unknown).toEqual({ ok: false, reason: "transform.unknown" });
    const p = buildProposal({ id: "r1", originalLines: input.split("\n") }, PACK, [
      {
        element: "TwnNm",
        value: "Selkovo",
        provenance: { kind: "transform", transform: ref, source },
      },
    ]);
    expect(p.fields[0]?.provenance).toEqual({ kind: "transform", transform: ref, source });
  });
});

const PACK = { id: "cbpr-plus-generic", version: "1.0.0" };
