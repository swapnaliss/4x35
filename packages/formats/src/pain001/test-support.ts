/**
 * Test support for the pain.001 codec (M2-03): a builder that writes synthetic pain.001 documents
 * in any version, prefix, EOL and indentation, with the parties it wrote (the oracle the reader is
 * checked against), and the fast-check arbitraries of the property tests. Every name, address and
 * account is invented. This file has no relative imports so `fixtures/ingest/pain001/
 * make-fixtures.ts` can run it with plain `node`.
 */
import fc from "fast-check";

export type Version = "pain.001.001.03" | "pain.001.001.09" | "pain.001.001.12";
export type Role =
  | "initiating_party"
  | "debtor"
  | "debtor_agent"
  | "ultimate_debtor"
  | "creditor_agent"
  | "creditor"
  | "ultimate_creditor";

export const NUM_RUNS = Math.max(500, Number(process.env.FC_NUM_RUNS ?? 0) || 0);

/** A party: its name and its `PstlAdr` children `[element, value]` (null: no `PstlAdr`). */
export interface PartySpec {
  readonly name: string;
  readonly address: ReadonlyArray<readonly [string, string]> | null;
}

export interface AgentSpec {
  readonly bic: string;
  readonly party: PartySpec | null;
}

export interface TxSpec {
  readonly ccy: string;
  readonly amount: string;
  readonly serviceLevel?: string;
  readonly ultmtDbtr?: PartySpec;
  readonly cdtrAgt?: AgentSpec;
  readonly cdtr: PartySpec;
  readonly cdtrIban?: string;
  readonly cdtrOther?: string;
  readonly ultmtCdtr?: PartySpec;
}

export interface PmtInfSpec {
  readonly serviceLevel?: string;
  readonly dbtr: PartySpec;
  readonly dbtrIban: string;
  readonly dbtrAgt: AgentSpec;
  readonly ultmtDbtr?: PartySpec;
  readonly txs: readonly TxSpec[];
}

export interface DocSpec {
  readonly version: Version;
  /** Namespace prefix, "" for the default namespace. */
  readonly prefix: string;
  readonly eol: string;
  /** One indentation step (spaces or a tab). */
  readonly unit: string;
  readonly msgId: string;
  readonly initg: PartySpec;
  readonly pmtInfs: readonly PmtInfSpec[];
  readonly signed?: boolean;
  readonly comment?: string;
}

export interface ExpectedParty {
  readonly role: Role;
  readonly xpath: string;
  readonly name: string;
  readonly pmtInfIndex: number | null;
  readonly txIndex: number | null;
  readonly lines: readonly string[];
  readonly elements: readonly string[];
}

export const NAMESPACE = (v: Version) => `urn:iso:std:iso:20022:tech:xsd:${v}`;

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "&#13;")
    .replace(/\n/g, "&#10;")
    .replace(/\t/g, "&#9;");
}

/** Build a document and the parties it holds, in document order. */
export function buildPain001(spec: DocSpec): { xml: string; expected: ExpectedParty[] } {
  const { prefix, eol, unit, version } = spec;
  const p = prefix === "" ? "" : `${prefix}:`;
  const out: string[] = [];
  const expected: ExpectedParty[] = [];
  const path: string[] = [];
  const line = (depth: number, s: string) => out.push(`${unit.repeat(depth)}${s}`);
  const leaf = (depth: number, name: string, value: string, attrs = "") =>
    line(depth, `<${p}${name}${attrs}>${escapeXml(value)}</${p}${name}>`);
  const open = (depth: number, name: string, step = name) => {
    line(depth, `<${p}${name}>`);
    path.push(step);
  };
  const close = (depth: number, name: string) => {
    line(depth, `</${p}${name}>`);
    path.pop();
  };
  const bicName = version === "pain.001.001.03" ? "BIC" : "BICFI";

  const party = (
    depth: number,
    name: string,
    spec: PartySpec,
    role: Role,
    pmt: number | null,
    tx: number | null,
  ) => {
    open(depth, name);
    leaf(depth + 1, "Nm", spec.name);
    addr(depth + 1, spec, role, pmt, tx);
    close(depth, name);
  };
  const addr = (
    depth: number,
    spec: PartySpec,
    role: Role,
    pmt: number | null,
    tx: number | null,
  ) => {
    if (spec.address === null) return;
    open(depth, "PstlAdr");
    for (const [el, v] of spec.address) leaf(depth + 1, el, v);
    expected.push({
      role,
      xpath: `/${path.join("/")}`,
      name: spec.name,
      pmtInfIndex: pmt,
      txIndex: tx,
      lines: spec.address.map(([, v]) => v),
      elements: spec.address.map(([e]) => e),
    });
    close(depth, "PstlAdr");
  };
  const agent = (
    depth: number,
    name: string,
    a: AgentSpec,
    role: Role,
    pmt: number,
    tx: number | null,
  ) => {
    open(depth, name);
    open(depth + 1, "FinInstnId");
    leaf(depth + 2, bicName, a.bic);
    if (a.party !== null) {
      leaf(depth + 2, "Nm", a.party.name);
      addr(depth + 2, a.party, role, pmt, tx);
    }
    close(depth + 1, "FinInstnId");
    close(depth, name);
  };
  const svc = (depth: number, code: string | undefined) => {
    if (code === undefined) return;
    open(depth, "PmtTpInf");
    open(depth + 1, "SvcLvl");
    leaf(depth + 2, "Cd", code);
    close(depth + 1, "SvcLvl");
    close(depth, "PmtTpInf");
  };
  const account = (depth: number, name: string, iban: string | undefined, other?: string) => {
    if (iban === undefined && other === undefined) return;
    open(depth, name);
    open(depth + 1, "Id");
    if (iban !== undefined) leaf(depth + 2, "IBAN", iban);
    else if (other !== undefined) {
      open(depth + 2, "Othr");
      leaf(depth + 3, "Id", other);
      close(depth + 2, "Othr");
    }
    close(depth + 1, "Id");
    close(depth, name);
  };

  out.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  if (spec.comment !== undefined) out.push(`<!-- ${spec.comment} -->`);
  const nsDecl =
    prefix === "" ? `xmlns="${NAMESPACE(version)}"` : `xmlns:${prefix}="${NAMESPACE(version)}"`;
  line(0, `<${p}Document ${nsDecl}>`);
  path.push("Document");
  open(1, "CstmrCdtTrfInitn");
  open(2, "GrpHdr");
  leaf(3, "MsgId", spec.msgId);
  leaf(3, "CreDtTm", "2026-11-29T09:00:00");
  const nbOfTxs = spec.pmtInfs.reduce((n, pi) => n + pi.txs.length, 0);
  leaf(3, "NbOfTxs", String(nbOfTxs));
  party(3, "InitgPty", spec.initg, "initiating_party", null, null);
  close(2, "GrpHdr");
  spec.pmtInfs.forEach((pi, i) => {
    open(2, "PmtInf", `PmtInf[${i + 1}]`);
    leaf(3, "PmtInfId", `PMTINF-${i + 1}`);
    leaf(3, "PmtMtd", "TRF");
    svc(3, pi.serviceLevel);
    if (version === "pain.001.001.03") leaf(3, "ReqdExctnDt", "2026-12-01");
    else {
      open(3, "ReqdExctnDt");
      leaf(4, "Dt", "2026-12-01");
      close(3, "ReqdExctnDt");
    }
    party(3, "Dbtr", pi.dbtr, "debtor", i, null);
    account(3, "DbtrAcct", pi.dbtrIban);
    agent(3, "DbtrAgt", pi.dbtrAgt, "debtor_agent", i, null);
    if (pi.ultmtDbtr) party(3, "UltmtDbtr", pi.ultmtDbtr, "ultimate_debtor", i, null);
    pi.txs.forEach((tx, j) => {
      open(3, "CdtTrfTxInf", `CdtTrfTxInf[${j + 1}]`);
      open(4, "PmtId");
      leaf(5, "EndToEndId", `E2E-${i + 1}-${j + 1}`);
      close(4, "PmtId");
      svc(4, tx.serviceLevel);
      open(4, "Amt");
      leaf(5, "InstdAmt", tx.amount, ` Ccy="${tx.ccy}"`);
      close(4, "Amt");
      if (tx.ultmtDbtr) party(4, "UltmtDbtr", tx.ultmtDbtr, "ultimate_debtor", i, j);
      if (tx.cdtrAgt) agent(4, "CdtrAgt", tx.cdtrAgt, "creditor_agent", i, j);
      party(4, "Cdtr", tx.cdtr, "creditor", i, j);
      account(4, "CdtrAcct", tx.cdtrIban, tx.cdtrOther);
      if (tx.ultmtCdtr) party(4, "UltmtCdtr", tx.ultmtCdtr, "ultimate_creditor", i, j);
      close(3, "CdtTrfTxInf");
    });
    close(2, "PmtInf");
  });
  if (spec.signed) {
    open(2, "SplmtryData");
    open(3, "Envlp");
    line(4, `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">`);
    line(5, `<ds:SignedInfo>`);
    line(6, `<ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>`);
    line(6, `<ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>`);
    line(6, `<ds:Reference URI="">`);
    line(7, `<ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>`);
    line(7, `<ds:DigestValue>U3ludGhldGljRGlnZXN0Rm9yVGVzdHNPbmx5MDAwMDA=</ds:DigestValue>`);
    line(6, `</ds:Reference>`);
    line(5, `</ds:SignedInfo>`);
    line(5, `<ds:SignatureValue>U3ludGhldGljU2lnbmF0dXJlTm90UmVhbA==</ds:SignatureValue>`);
    line(4, `</ds:Signature>`);
    close(3, "Envlp");
    close(2, "SplmtryData");
  }
  close(1, "CstmrCdtTrfInitn");
  line(0, `</${p}Document>`);
  return { xml: `${out.join(eol)}${eol}`, expected };
}

// ---------------------------------------------------------------------------------------------
// Arbitraries (domain text per .kiro/steering/specs.md: scripts in scope, NFC/NFD, whitespace runs,
// tabs, NBSP, lengths around 16/35/70).

const SCRIPTS: readonly string[] = [
  "Müller & Söhne",
  "Brødrene Ølstad",
  "Société Générale d'Exemple",
  "東京サンプル商事",
  "北京示例贸易有限公司",
  "नमूना ट्रेडर्स",
  "شركة المثال",
  "ООО Пример",
  "Ελληνική Δοκιμή",
  "<Tag> & \"Quote\" 'Apos'",
];

const fragment = fc.oneof(
  fc.constantFrom(...SCRIPTS),
  fc.constantFrom(...SCRIPTS).map((s) => s.normalize("NFD")),
  fc.constantFrom("   ", "\t", " ", " \t  ", "12", "B-7", "Postboks 4"),
  fc.stringMatching(/^[A-Za-z0-9 ]{1,20}$/),
);

export const textArb = fc
  .array(fragment, { minLength: 1, maxLength: 4 })
  .map((parts) => parts.join(" "));

/** Text of exactly `n` code points (lengths around the XSD limits 16, 35 and 70). */
export const textOfLength = (n: number) =>
  fc
    .array(fragment, { minLength: 1, maxLength: 8 })
    .map((parts) => {
      let cps = [...parts.join(" ")];
      while (cps.length < n) cps = [...cps, ...cps];
      return cps.slice(0, n).join("");
    })
    .filter((s) => s.isWellFormed());

export const edgeLengthArb = fc
  .constantFrom(15, 16, 17, 34, 35, 36, 69, 70)
  .chain((n) => textOfLength(n));

const STRUCTURED: Readonly<Record<Version, readonly string[]>> = {
  "pain.001.001.03": ["StrtNm", "BldgNb", "PstCd", "TwnNm", "CtrySubDvsn", "Ctry"],
  "pain.001.001.09": [
    "StrtNm",
    "BldgNb",
    "BldgNm",
    "Flr",
    "PstBx",
    "Room",
    "PstCd",
    "TwnNm",
    "TwnLctnNm",
    "DstrctNm",
    "CtrySubDvsn",
    "Ctry",
  ],
  "pain.001.001.12": [
    "CareOf",
    "StrtNm",
    "BldgNb",
    "BldgNm",
    "Flr",
    "UnitNb",
    "PstBx",
    "Room",
    "PstCd",
    "TwnNm",
    "TwnLctnNm",
    "DstrctNm",
    "CtrySubDvsn",
    "Ctry",
  ],
};

export const structuredElements = (v: Version) => STRUCTURED[v];

const countryArb = fc.constantFrom("DE", "NO", "JP", "IN", "AE", "BR", "US", "FI");

const addressArb = (v: Version): fc.Arbitrary<ReadonlyArray<readonly [string, string]>> =>
  fc
    .record({
      structured: fc.subarray([...STRUCTURED[v]], { minLength: 0 }),
      lines: fc.array(textArb, { minLength: 0, maxLength: 3 }),
      ctry: countryArb,
    })
    .chain(({ structured, lines, ctry }) =>
      fc
        .tuple(...structured.map(() => textArb))
        .map((values) => [
          ...structured.map((el, i) => [el, el === "Ctry" ? ctry : (values[i] ?? "x")] as const),
          ...lines.map((l) => ["AdrLine", l] as const),
        ]),
    );

const partyArb = (v: Version, withAddress = true): fc.Arbitrary<PartySpec> =>
  fc.record({
    name: textArb,
    address: withAddress ? addressArb(v) : fc.option(addressArb(v), { nil: null }),
  });

const ibanArb = fc.stringMatching(/^[A-Z]{2}[0-9]{2}[A-Z0-9]{8,20}$/);
const bicArb = fc.stringMatching(/^[A-Z]{6}[A-Z2-9][A-NP-Z0-9]([A-Z0-9]{3})?$/);
const ccyArb = fc.constantFrom("EUR", "NOK", "JPY", "INR", "USD");
const svcArb = fc.option(fc.constantFrom("SEPA", "URGP", "NURG"), { nil: undefined });

const agentArb = (v: Version): fc.Arbitrary<AgentSpec> =>
  fc.record({ bic: bicArb, party: fc.option(partyArb(v), { nil: null }) });

const optional = <T>(a: fc.Arbitrary<T>) => fc.option(a, { nil: undefined });

const txArb = (v: Version): fc.Arbitrary<TxSpec> =>
  fc
    .record({
      ccy: ccyArb,
      amount: fc.constantFrom("1.00", "125.50", "99999.99"),
      serviceLevel: svcArb,
      ultmtDbtr: optional(partyArb(v)),
      cdtrAgt: optional(agentArb(v)),
      cdtr: partyArb(v, false),
      cdtrIban: optional(ibanArb),
      ultmtCdtr: optional(partyArb(v)),
    })
    .map((o) => dropUndefined(o) as TxSpec);

const pmtInfArb = (v: Version): fc.Arbitrary<PmtInfSpec> =>
  fc
    .record({
      serviceLevel: svcArb,
      dbtr: partyArb(v, false),
      dbtrIban: ibanArb,
      dbtrAgt: agentArb(v),
      ultmtDbtr: optional(partyArb(v)),
      txs: fc.array(txArb(v), { minLength: 1, maxLength: 4 }),
    })
    .map((o) => dropUndefined(o) as PmtInfSpec);

function dropUndefined(o: object): object {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}

export const versionArb = fc.constantFrom<Version>(
  "pain.001.001.03",
  "pain.001.001.09",
  "pain.001.001.12",
);

export const docSpecArb: fc.Arbitrary<DocSpec> = versionArb.chain((version) =>
  fc.record({
    version: fc.constant(version),
    prefix: fc.constantFrom("", "ns2", "p", "pain", "doc"),
    eol: fc.constantFrom("\n", "\r\n"),
    unit: fc.constantFrom("  ", "    ", "\t", " \t"),
    msgId: fc.stringMatching(/^[A-Z0-9-]{1,35}$/),
    initg: partyArb(version, false),
    pmtInfs: fc.array(pmtInfArb(version), { minLength: 1, maxLength: 6 }),
    signed: fc.boolean(),
  }),
);

export const FIXTURE_DIR = new URL("../../../../fixtures/ingest/pain001/", import.meta.url);
