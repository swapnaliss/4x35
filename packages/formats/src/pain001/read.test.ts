/**
 * pain.001 reader (M2-03). AC 4: for every accepted fixture the reader returns the parties, roles,
 * XPaths and byte ranges the builder wrote, and each range slices from `<…PstlAdr` to
 * `</…PstlAdr>`. Plus version detection, encodings and the payment context.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readPain001 } from "./read.js";
import { buildPain001, type ExpectedParty, FIXTURE_DIR } from "./test-support.js";

interface Manifest {
  accepted: Array<{
    file: string;
    version: string;
    prefix: string;
    signed: boolean;
    msgId: string;
    parties: ExpectedParty[];
  }>;
  rejected: Array<{ file: string; finding: string }>;
}

const manifest = JSON.parse(
  readFileSync(new URL("manifest.json", FIXTURE_DIR), "utf8"),
) as Manifest;
const fixture = (file: string) => new Uint8Array(readFileSync(new URL(file, FIXTURE_DIR)));
const latin1 = (b: Uint8Array) => Buffer.from(b).toString("latin1");
const utf8 = (b: Uint8Array) => Buffer.from(b).toString("utf8");

/** Independent oracle: every `<p:PstlAdr>`…`</p:PstlAdr>` pair found by a plain byte search. */
function pstlAdrRanges(bytes: Uint8Array, prefix: string): Array<[number, number]> {
  const s = latin1(bytes); // one char per byte, so indexes are byte offsets
  const p = prefix === "" ? "" : `${prefix}:`;
  const open = `<${p}PstlAdr>`;
  const close = `</${p}PstlAdr>`;
  const out: Array<[number, number]> = [];
  for (let i = s.indexOf(open); i !== -1; i = s.indexOf(open, i + 1)) {
    out.push([i, s.indexOf(close, i) + close.length]);
  }
  return out;
}

describe("readPain001 on the fixtures (AC 4)", () => {
  it("the manifest lists every fixture kind the ticket names", () => {
    const files = [
      ...manifest.accepted.map((a) => a.file),
      ...manifest.rejected.map((r) => r.file),
    ];
    for (const v of ["03", "09", "12"]) expect(files.some((f) => f.includes(`.${v}-`))).toBe(true);
    expect(manifest.accepted.some((a) => a.prefix === "")).toBe(true);
    expect(manifest.accepted.some((a) => a.prefix === "ns2")).toBe(true);
    expect(files.some((f) => f.includes("crlf"))).toBe(true);
    expect(files.some((f) => f.includes("-lf-"))).toBe(true);
    expect(files.some((f) => f.includes("tabs"))).toBe(true);
    expect(files.some((f) => f.includes("spaces"))).toBe(true);
    expect(files).toEqual(
      expect.arrayContaining([
        "pain.001.001.09-signed.xml",
        "pain.001.001.09-doctype.xml",
        "pain.001.001.09-xxe.xml",
        "pain.001.001.09-iso-8859-1.xml",
      ]),
    );
    expect(manifest.accepted.find((a) => a.file.includes("09-default"))?.parties.length).toBe(12);
  });

  for (const entry of manifest.accepted) {
    it(`${entry.file}: parties, roles, XPaths, names, lines and byte ranges`, () => {
      const bytes = fixture(entry.file);
      const r = readPain001(bytes);
      if (!r.ok) throw new Error(JSON.stringify(r.findings));
      const doc = r.document;
      expect(doc.version).toBe(entry.version);
      expect(doc.signed).toBe(entry.signed);
      expect(doc.msgId?.value).toBe(entry.msgId);
      expect(
        doc.parties.map((p) => ({
          role: p.partyRole,
          xpath: p.location.xpath,
          name: p.name,
          pmtInfIndex: p.location.pmtInfIndex,
          txIndex: p.location.txIndex,
          lines: p.originalLines,
          elements: p.lineElements,
        })),
      ).toEqual(entry.parties);
      expect(doc.parties.map((p) => [p.location.byteStart, p.location.byteEnd])).toEqual(
        pstlAdrRanges(bytes, entry.prefix),
      );
      const p = entry.prefix === "" ? "" : `${entry.prefix}:`;
      for (const party of doc.parties) {
        expect(party.location.partyRole).toBe(party.partyRole);
        const slice = utf8(bytes.subarray(party.location.byteStart, party.location.byteEnd));
        expect(slice.startsWith(`<${p}PstlAdr`)).toBe(true);
        expect(slice.endsWith(`</${p}PstlAdr>`)).toBe(true);
        expect(party.layout.prefix).toBe(entry.prefix);
      }
    });
  }

  for (const entry of manifest.rejected) {
    it(`${entry.file} is rejected with ${entry.finding}`, () => {
      const r = readPain001(fixture(entry.file));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.findings.map((f) => f.code)).toEqual([entry.finding]);
    });
  }
});

describe("readPain001: account, payment context and layout", () => {
  const r = readPain001(fixture("pain.001.001.09-default-lf-spaces.xml"));
  if (!r.ok) throw new Error("fixture rejected");
  const parties = r.document.parties;
  const byRole = (role: string, i = 0) => parties.filter((p) => p.partyRole === role)[i];

  it("debtor: IBAN, PmtInf service level, its transactions' currencies and the creditor country only when unique", () => {
    const d = byRole("debtor");
    expect(d?.account).toEqual({ iban: "NO9386011117947", other: null, bic: null });
    expect(d?.context).toEqual({
      serviceLevel: "SEPA",
      currencies: ["EUR"],
      debtorCountry: "NO",
      creditorCountry: null, // creditors in DE (no Ctry: null) and FR disagree
    });
    expect(d?.countryHint).toBe("NO");
  });

  it("creditor: its own transaction's context; Othr/Id when there is no IBAN", () => {
    const fr = parties.find((p) => p.name === "Société Exemple SARL");
    expect(fr?.context).toEqual({
      serviceLevel: "SEPA",
      currencies: ["EUR"],
      debtorCountry: "NO",
      creditorCountry: "FR",
    });
    expect(fr?.account.iban).toBe("FR7630006000011234567890189");
    const jp = parties.find((p) => p.name === "東京サンプル商事株式会社");
    expect(jp?.account).toEqual({ iban: null, other: "1234567", bic: null });
    expect(jp?.context).toEqual({
      serviceLevel: "URGP",
      currencies: ["JPY"],
      debtorCountry: "NO",
      creditorCountry: null, // no Ctry in the file: never inferred
    });
    expect(jp?.countryHint).toBeNull();
  });

  it("agents carry their BIC; the initiating party sees the whole file", () => {
    expect(byRole("debtor_agent")?.account).toEqual({
      iban: null,
      other: null,
      bic: "FJRDNOKKXXX",
    });
    expect(byRole("creditor_agent")?.account.bic).toBe("MUSTDEMMXXX");
    expect(byRole("initiating_party")?.location.pmtInfIndex).toBeNull();
    expect(byRole("initiating_party")?.context).toEqual({
      serviceLevel: null,
      currencies: ["EUR", "JPY", "INR"],
      debtorCountry: "NO",
      creditorCountry: null,
    });
  });

  it("lines are never trimmed: runs of spaces and tabs survive", () => {
    const de = parties.find((p) => p.name === "Müller & Weiß GmbH");
    expect(de?.originalLines).toEqual(["Hauptstraße 27, Hinterhof", "80331  München\tDE"]);
  });

  it("layout: the PstlAdr's own indentation, its children's and the EOL", () => {
    expect(byRole("debtor")?.layout).toEqual({
      prefix: "",
      indent: " ".repeat(8),
      childIndent: " ".repeat(10),
      eol: "\n",
    });
    const crlf = readPain001(fixture("pain.001.001.09-ns2-crlf-tabs.xml"));
    if (!crlf.ok) throw new Error("fixture rejected");
    expect(crlf.document.parties[0]?.layout).toEqual({
      prefix: "ns2",
      indent: "\t\t\t\t",
      childIndent: "\t\t\t\t\t",
      eol: "\r\n",
    });
    expect(crlf.document.eol).toBe("crlf");
  });
});

describe("readPain001: versions, encodings and well-formedness", () => {
  const small = buildPain001({
    version: "pain.001.001.09",
    prefix: "",
    eol: "\n",
    unit: " ",
    msgId: "M",
    initg: { name: "Ø", address: [["TwnNm", "Å"]] },
    pmtInfs: [
      {
        dbtr: { name: "D", address: null },
        dbtrIban: "NO9386011117947",
        dbtrAgt: { bic: "FJRDNOKKXXX", party: null },
        txs: [{ ccy: "EUR", amount: "1", cdtr: { name: "C", address: null } }],
      },
    ],
  }).xml;
  const enc = (s: string) => new TextEncoder().encode(s);
  const code = (b: Uint8Array) => {
    const r = readPain001(b);
    return r.ok ? "ok" : r.findings[0]?.code;
  };

  it("a UTF-8 BOM shifts every range by 3 bytes", () => {
    const plain = readPain001(enc(small));
    const bom = readPain001(Uint8Array.from([0xef, 0xbb, 0xbf, ...enc(small)]));
    if (!plain.ok || !bom.ok) throw new Error("rejected");
    expect(bom.document.parties[0]?.location.byteStart).toBe(
      (plain.document.parties[0]?.location.byteStart ?? 0) + 3,
    );
  });

  it("other pain.001 versions and other messages are rejected", () => {
    expect(code(enc(small.replace("pain.001.001.09", "pain.001.001.11")))).toBe(
      "ingest.pain001.unsupported_version",
    );
    expect(code(enc(small.replace("pain.001.001.09", "pacs.008.001.08")))).toBe(
      "ingest.pain001.not_pain001",
    );
    expect(code(enc(small.replace(/CstmrCdtTrfInitn/g, "CstmrDrctDbtInitn")))).toBe(
      "ingest.pain001.not_pain001",
    );
  });

  it("non-UTF-8 declarations, UTF-16 and invalid UTF-8 are rejected", () => {
    for (const e of ["ISO-8859-1", "windows-1252", "UTF-16", "Shift_JIS"]) {
      expect(code(enc(small.replace("UTF-8", e)))).toBe("ingest.pain001.encoding_unsupported");
    }
    expect(code(enc(small.replace("UTF-8", "utf8")))).toBe("ok");
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(small, "utf16le")]);
    expect(code(new Uint8Array(utf16))).toBe("ingest.pain001.encoding_unsupported");
    const bad = enc(small.replace("Ø", "\u0001X"));
    bad[bad.indexOf(0x01)] = 0xc3; // a lone lead byte
    expect(code(bad)).toBe("ingest.pain001.decode_error");
  });

  it("malformed XML and an undeclared entity are not well-formed (never resolved)", () => {
    expect(code(enc(small.replace("</Document>", "")))).toBe("ingest.pain001.not_well_formed");
    expect(code(enc(small.replace("<Nm>Ø</Nm>", "<Nm>&xxe;</Nm>")))).toBe(
      "ingest.pain001.not_well_formed",
    );
  });
});

describe("transactions (M2-21)", () => {
  const demo = (v: string) =>
    new Uint8Array(
      readFileSync(new URL(`../../../../data/demo/payroll.pain.001.001.${v}.xml`, import.meta.url)),
    );

  it("lists every CdtTrfTxInf with its EndToEndId, amount, agent BIC and account countries", () => {
    for (const v of ["03", "09"]) {
      const bytes = demo(v);
      const read = readPain001(bytes);
      if (!read.ok) throw new Error("demo file not read");
      const text = utf8(bytes);
      // Independent oracle: a plain text search per transaction block.
      const blocks = [...text.matchAll(/<CdtTrfTxInf>([\s\S]*?)<\/CdtTrfTxInf>/g)].map((m) => m[1]);
      expect(read.document.transactions).toHaveLength(blocks.length);
      read.document.transactions.forEach((t, i) => {
        const b = blocks[i] ?? "";
        expect(t.pmtInfIndex).toBe(0);
        expect(t.txIndex).toBe(i);
        expect(t.endToEndId).toBe(/<EndToEndId>([^<]*)</.exec(b)?.[1]);
        expect(t.amount).toBe(/<InstdAmt Ccy="[A-Z]{3}">([^<]*)</.exec(b)?.[1]);
        expect(t.currency).toBe("EUR");
        expect(t.debtorAgentBic).toBe("VLMRDEF1XXX");
        expect(t.debtorAccountCountry).toBe("DE");
        const iban = /<CdtrAcct>\s*<Id>\s*<IBAN>([A-Z]{2})/.exec(b)?.[1] ?? null;
        expect(t.creditorAccountCountry).toBe(iban);
      });
    }
  });
});
