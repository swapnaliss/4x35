/**
 * MT101 reader against the synthetic fixtures (M2-04 AC 3): the expected parties (tag, option,
 * account, name, lines, byte range) for every fixture, and none for 50C, 50G, 50L and 59A.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readMt101 } from "./read.js";
import { MT101_FINDINGS, type Mt101Party } from "./types.js";

const FIXTURES = new URL("../../../../fixtures/ingest/mt101/", import.meta.url);
const fixture = (file: string) => new Uint8Array(readFileSync(new URL(file, FIXTURES)));
const enc = (s: string) => new TextEncoder().encode(s);

interface Expected {
  readonly message: number;
  readonly txIndex: number;
  readonly tag: string;
  readonly option: string;
  readonly partyRole: "debtor" | "creditor";
  readonly account: string | null;
  readonly partyIdentifier?: string;
  readonly name: string | null;
  readonly addressLines: readonly string[];
  readonly countryHint: string | null;
  /** The whole field as it stands in the file (lines joined by CRLF). */
  readonly field: readonly string[];
}

const EXPECTED: Readonly<Record<string, readonly Expected[]>> = {
  "seq-a-ordering-customer-crlf.txt": [
    {
      message: 0,
      txIndex: 0,
      tag: "50",
      option: "H",
      partyRole: "debtor",
      account: "SYNTHACC00010001",
      name: "EXAMPLE TRADING LTD",
      addressLines: ["UNIT 4 FICTIONAL PARK", "SAMPLETON SA1 2BC"],
      countryHint: null,
      field: [
        ":50H:/SYNTHACC00010001",
        "EXAMPLE TRADING LTD",
        "UNIT 4 FICTIONAL PARK",
        "SAMPLETON SA1 2BC",
      ],
    },
    {
      message: 0,
      txIndex: 1,
      tag: "59",
      option: "F",
      partyRole: "creditor",
      account: "SYNTHACC00020002",
      name: "MUSTER WERKZEUG GMBH",
      addressLines: ["2/BEISPIELWEG 12", "3/DE/10115 BERLIN"],
      countryHint: "DE",
      field: [
        ":59F:/SYNTHACC00020002",
        "1/MUSTER WERKZEUG GMBH",
        "2/BEISPIELWEG 12",
        "3/DE/10115 BERLIN",
      ],
    },
    {
      // The 4 × 35 address with C/O and a PO box.
      message: 0,
      txIndex: 2,
      tag: "59",
      option: "",
      partyRole: "creditor",
      account: "SYNTHACC00030003",
      name: "SOCIETE EXEMPLE SARL",
      addressLines: ["C/O CABINET IMAGINAIRE", "BP 4521", "75001 PARIS"],
      countryHint: null,
      field: [
        ":59:/SYNTHACC00030003",
        "SOCIETE EXEMPLE SARL",
        "C/O CABINET IMAGINAIRE",
        "BP 4521",
        "75001 PARIS",
      ],
    },
  ],
  "seq-b-ordering-customers-crlf.txt": [
    {
      message: 0,
      txIndex: 1,
      tag: "50",
      option: "F",
      partyRole: "debtor",
      account: "SYNTHACC10010001",
      name: "BEISPIEL HANDEL AG",
      addressLines: ["2/MUSTERALLEE 7", "3/DE/80331 MUENCHEN"],
      countryHint: "DE",
      field: [
        ":50F:/SYNTHACC10010001",
        "1/BEISPIEL HANDEL AG",
        "2/MUSTERALLEE 7",
        "3/DE/80331 MUENCHEN",
      ],
    },
    {
      // 59F without an account line: the first line is already a coded line.
      message: 0,
      txIndex: 1,
      tag: "59",
      option: "F",
      partyRole: "creditor",
      account: null,
      name: "FICTIVE SUPPLIES SAS",
      addressLines: ["2/12 RUE IMAGINAIRE", "3/FR/69001 LYON"],
      countryHint: "FR",
      field: [":59F:1/FICTIVE SUPPLIES SAS", "2/12 RUE IMAGINAIRE", "3/FR/69001 LYON"],
    },
    {
      // 59 without an account: the first line is the name.
      message: 0,
      txIndex: 2,
      tag: "59",
      option: "",
      partyRole: "creditor",
      account: null,
      name: "EXEMPEL VERKSTAD AB",
      addressLines: ["PATTERNGATAN 3", "PO BOX 812", "111 22 STOCKHOLM"],
      countryHint: null,
      field: [":59:EXEMPEL VERKSTAD AB", "PATTERNGATAN 3", "PO BOX 812", "111 22 STOCKHOLM"],
    },
    {
      // A party identifier is not an account; two name lines; the code 4 line is not an address line.
      message: 0,
      txIndex: 3,
      tag: "50",
      option: "F",
      partyRole: "debtor",
      account: null,
      partyIdentifier: "IDNO/GB/SYNTH00012345",
      name: "JANE EXAMPLE\nAND JOHN SPECIMEN",
      addressLines: ["2/FLAT 2, 9 FICTION ROAD", "3/GB/SAMPLEBURY"],
      countryHint: "GB",
      field: [
        ":50F:IDNO/GB/SYNTH00012345",
        "1/JANE EXAMPLE",
        "1/AND JOHN SPECIMEN",
        "2/FLAT 2, 9 FICTION ROAD",
        "3/GB/SAMPLEBURY",
        "4/19800101",
      ],
    },
    {
      message: 0,
      txIndex: 3,
      tag: "59",
      option: "F",
      partyRole: "creditor",
      account: "SYNTHACC10030003",
      name: "PLACEHOLDER IMPORTS SPA",
      addressLines: ["2/VIA ESEMPIO 45", "3/IT/00184 ROMA"],
      countryHint: "IT",
      field: [
        ":59F:/SYNTHACC10030003",
        "1/PLACEHOLDER IMPORTS SPA",
        "2/VIA ESEMPIO 45",
        "3/IT/00184 ROMA",
      ],
    },
  ],
  "two-messages-crlf.txt": [
    {
      message: 0,
      txIndex: 0,
      tag: "50",
      option: "F",
      partyRole: "debtor",
      account: "SYNTHACC20010001",
      name: "EJEMPLO COMERCIAL SL",
      addressLines: ["2/CALLE FICTICIA 21", "3/ES/28013 MADRID"],
      countryHint: "ES",
      field: [
        ":50F:/SYNTHACC20010001",
        "1/EJEMPLO COMERCIAL SL",
        "2/CALLE FICTICIA 21",
        "3/ES/28013 MADRID",
      ],
    },
    {
      message: 0,
      txIndex: 1,
      tag: "59",
      option: "",
      partyRole: "creditor",
      account: "SYNTHACC20020002",
      name: "EXEMPLO LDA",
      addressLines: ["RUA INVENTADA 5", "1100-148 LISBOA"],
      countryHint: null,
      field: [":59:/SYNTHACC20020002", "EXEMPLO LDA", "RUA INVENTADA 5", "1100-148 LISBOA"],
    },
    {
      message: 1,
      txIndex: 0,
      tag: "50",
      option: "F",
      partyRole: "debtor",
      account: "SYNTHACC20010001",
      name: "EJEMPLO COMERCIAL SL",
      addressLines: ["2/CALLE FICTICIA 21", "3/ES/28013 MADRID"],
      countryHint: "ES",
      field: [
        ":50F:/SYNTHACC20010001",
        "1/EJEMPLO COMERCIAL SL",
        "2/CALLE FICTICIA 21",
        "3/ES/28013 MADRID",
      ],
    },
    {
      message: 1,
      txIndex: 1,
      tag: "59",
      option: "F",
      partyRole: "creditor",
      account: "SYNTHACC20030003",
      name: "MODELO SERVICOS SA",
      addressLines: ["2/AVENIDA DO EXEMPLO 300", "3/PT/4000-322 PORTO"],
      // PT is not in core's bundled country list (M1-07's demo countries): no hint.
      countryHint: null,
      field: [
        ":59F:/SYNTHACC20030003",
        "1/MODELO SERVICOS SA",
        "2/AVENIDA DO EXEMPLO 300",
        "3/PT/4000-322 PORTO",
      ],
    },
  ],
};

/** The n-th occurrence (0-based) of `needle` in `hay`. */
function nthIndexOf(hay: string, needle: string, n: number): number {
  let i = -1;
  for (let k = 0; k <= n; k++) i = hay.indexOf(needle, i + 1);
  return i;
}

describe("readMt101 on the fixtures (AC 3)", () => {
  for (const [file, expected] of Object.entries(EXPECTED)) {
    it(`${file}: the expected parties with byte ranges`, () => {
      const bytes = fixture(file);
      const text = new TextDecoder().decode(bytes);
      const r = readMt101(bytes);
      if (!r.ok) throw new Error(`read failed: ${JSON.stringify(r.findings)}`);
      expect(r.eol).toBe("\r\n");
      expect(r.parties).toHaveLength(expected.length);
      const seen = new Map<string, number>();
      r.parties.forEach((p: Mt101Party, i) => {
        const e = expected[i] as Expected;
        const fieldText = e.field.join("\r\n");
        const n = seen.get(fieldText) ?? 0;
        seen.set(fieldText, n + 1);
        const start = nthIndexOf(text, fieldText, n);
        expect(start).toBeGreaterThan(0);
        expect(p.location).toEqual({
          kind: "mt",
          message: e.message,
          txIndex: e.txIndex,
          tag: e.tag,
          option: e.option,
          byteStart: start,
          byteEnd: start + fieldText.length,
        });
        // The range is exactly the field: it starts at its `:` and the EOL after it is outside.
        expect(
          new TextDecoder().decode(bytes.subarray(p.location.byteStart, p.location.byteEnd)),
        ).toBe(fieldText);
        expect(text.slice(p.location.byteEnd, p.location.byteEnd + 2)).toBe("\r\n");
        expect(p.partyRole).toBe(e.partyRole);
        expect(p.account).toBe(e.account);
        expect(p.partyIdentifier).toBe(e.partyIdentifier ?? null);
        expect(p.name).toBe(e.name);
        expect(p.addressLines).toEqual(e.addressLines);
        expect(p.countryHint).toBe(e.countryHint);
        const head = `:${e.tag}${e.option}:`;
        expect(p.lines).toEqual([(e.field[0] as string).slice(head.length), ...e.field.slice(1)]);
      });
    });
  }

  it("gives no party for 50C, 50G, 50L and 59A, though the reader sees those fields", () => {
    const options = new Set<string>();
    for (const file of Object.keys(EXPECTED)) {
      const r = readMt101(fixture(file));
      if (!r.ok) throw new Error("read failed");
      for (const m of r.messages)
        for (const f of m.fields) options.add(`${f.location.tag}${f.location.option}`);
      const parties = r.parties.map((p) => `${p.location.tag}${p.location.option}`);
      for (const none of ["50C", "50G", "50L", "59A"]) expect(parties).not.toContain(none);
    }
    // Every option of 50a and 59a appears in the fixtures.
    for (const o of ["50C", "50F", "50G", "50H", "50L", "59", "59A", "59F"])
      expect(options).toContain(o);
  });

  it("counts transactions per message and reads every block-4 field", () => {
    const r = readMt101(fixture("seq-a-ordering-customer-crlf.txt"));
    if (!r.ok) throw new Error("read failed");
    expect(r.messages).toHaveLength(1);
    expect(r.messages[0]?.transactions).toBe(3);
    expect(r.messages[0]?.fields.map((f) => `${f.location.tag}${f.location.option}`)).toEqual([
      "20",
      "28D",
      "50C",
      "50H",
      "30",
      "21",
      "32B",
      "59F",
      "71A",
      "21",
      "32B",
      "59",
      "71A",
      "21",
      "32B",
      "59A",
      "71A",
    ]);
  });
});

describe("readMt101 edge cases", () => {
  const lf =
    "{1:F01EXMPGB2LAXXX0000000001}{2:I101EXMPDEFFXXXXN}{4:\n:20:R\n:21:T\n:59:/ACC\nNAME\nSTREET 1\n-}";

  it("reads LF files and reports LF", () => {
    const r = readMt101(enc(lf));
    if (!r.ok) throw new Error("read failed");
    expect(r.eol).toBe("\n");
    expect(r.parties[0]).toMatchObject({
      account: "ACC",
      name: "NAME",
      addressLines: ["STREET 1"],
    });
  });

  it("keeps offsets in bytes after a BOM and non-ASCII text", () => {
    const text = `\uFEFF{1:F01X}{2:I101X}{4:\r\n:20:RÉF\r\n:21:T\r\n:59:MÜLLER\r\nSTRAßE 1\r\n-}`;
    const bytes = enc(text);
    const r = readMt101(bytes);
    if (!r.ok) throw new Error("read failed");
    const p = r.parties[0] as Mt101Party;
    expect(new TextDecoder().decode(bytes.subarray(p.location.byteStart, p.location.byteEnd))).toBe(
      ":59:MÜLLER\r\nSTRAßE 1",
    );
    expect(p.name).toBe("MÜLLER");
  });

  it("malformed: no message, no block 4, block 4 not closed, text before the first field", () => {
    for (const bad of [
      "name,address1\nA,B\n",
      "{1:F01X}{2:I101X}",
      "{1:F01X}{2:I101X}{4:\r\n:20:R\r\n",
      "{1:F01X}{2:I101X}{4:\r\nHELLO\r\n:20:R\r\n-}",
    ]) {
      const r = readMt101(enc(bad));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.findings[0]?.code).toBe(MT101_FINDINGS.malformed);
    }
  });

  it("decode error: bytes that are not UTF-8", () => {
    const bytes = enc("{1:F01X}{2:I101X}{4:\r\n:20:R\r\n:59:NAME\r\n-}");
    const bad = new Uint8Array([...bytes.subarray(0, 30), 0xff, ...bytes.subarray(30)]);
    const r = readMt101(bad);
    expect(r).toEqual({ ok: false, findings: [{ code: MT101_FINDINGS.decodeError }] });
  });
});
