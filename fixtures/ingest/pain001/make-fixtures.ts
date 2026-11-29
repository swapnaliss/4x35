// Synthetic pain.001 fixtures for M2-03 (`node fixtures/ingest/pain001/make-fixtures.ts [--check]`).
// Every party, account and address below is invented. Each accepted fixture is written by the
// builder in `packages/formats/src/pain001/test-support.ts` and listed in `manifest.json` with the
// parties the builder wrote (the reader's oracle). The rejected ones (DOCTYPE, XXE, a non-UTF-8
// declaration) are derived from an accepted one. `--check` regenerates everything in memory and
// fails on any difference from the files on disk.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  buildPain001,
  type DocSpec,
  type PartySpec,
  type Version,
} from "../../../packages/formats/src/pain001/test-support.ts";

const DIR = fileURLToPath(new URL(".", import.meta.url));
const COMMENT = "Synthetic test data (M2-03): every party, account and address below is invented.";

const party = (name: string, address: PartySpec["address"]): PartySpec => ({ name, address });

/** A rich multi-PmtInf document: every role, non-ASCII names, hybrid and unstructured addresses. */
function rich(version: Version, prefix: string, eol: string, unit: string, msgId: string): DocSpec {
  const v03 = version === "pain.001.001.03";
  return {
    version,
    prefix,
    eol,
    unit,
    msgId,
    comment: COMMENT,
    initg: party("Fjordvik Handel AS", [
      ["AdrLine", "Sjøgata 14"],
      ["AdrLine", "4005 Stavanger"],
    ]),
    pmtInfs: [
      {
        serviceLevel: "SEPA",
        dbtr: party("Fjordvik Handel AS", [
          ["TwnNm", "Stavanger"],
          ["Ctry", "NO"],
          ["AdrLine", "Sjøgata 14"],
        ]),
        dbtrIban: "NO9386011117947",
        dbtrAgt: {
          bic: "FJRDNOKKXXX",
          party: party("Eksempelbanken ASA", [
            ["StrtNm", "Bankgata"],
            ["BldgNb", "1"],
            ["PstCd", "0150"],
            ["TwnNm", "Oslo"],
            ["Ctry", "NO"],
          ]),
        },
        ultmtDbtr: party("Fjordvik Holding AS", [["AdrLine", "Postboks 77, 4001 Stavanger"]]),
        txs: [
          {
            ccy: "EUR",
            amount: "1250.00",
            cdtrAgt: {
              bic: "MUSTDEMMXXX",
              party: party("Musterbank AG", [
                ["AdrLine", "Bankplatz 5"],
                ["AdrLine", "80331 München"],
              ]),
            },
            cdtr: party("Müller & Weiß GmbH", [
              ["AdrLine", "Hauptstraße 27, Hinterhof"],
              ["AdrLine", "80331  München\tDE"],
            ]),
            cdtrIban: "DE75512108001245126199",
            ultmtCdtr: party("Weiß Logistik KG", [
              ["TwnNm", "München"],
              ["Ctry", "DE"],
            ]),
          },
          {
            ccy: "EUR",
            amount: "310.25",
            ultmtDbtr: party("Fjordvik Shipping AS", [["AdrLine", "Strandkaien 2, Stavanger"]]),
            cdtr: party("Société Exemple SARL", [
              ["StrtNm", "Rue de l'Exemple"],
              ["BldgNb", "9"],
              ["PstCd", "75002"],
              ["TwnNm", "Paris"],
              ["Ctry", "FR"],
            ]),
            cdtrIban: "FR7630006000011234567890189",
          },
        ],
      },
      {
        serviceLevel: "URGP",
        dbtr: party("Fjordvik Handel AS", [
          ["TwnNm", "Stavanger"],
          ["Ctry", "NO"],
        ]),
        dbtrIban: "NO8330001234567",
        dbtrAgt: { bic: "FJRDNOKKXXX", party: null },
        txs: [
          {
            ccy: "JPY",
            amount: "150000",
            cdtr: party("東京サンプル商事株式会社", [
              ["AdrLine", "千代田区丸の内1-1-1"],
              ["AdrLine", v03 ? "100-0005 東京都" : "100-0005 東京都 千代田区"],
            ]),
            cdtrOther: "1234567",
          },
          {
            ccy: "INR",
            amount: "80000.00",
            cdtr: party("नमूना ट्रेडर्स प्राइवेट लिमिटेड", [
              ["Ctry", "IN"],
              ["AdrLine", "12, एमजी रोड"],
              ["AdrLine", "बेंगलुरु 560001"],
            ]),
            cdtrOther: "000123456789",
          },
        ],
      },
    ],
  };
}

/** A small document with one PmtInf and one transaction. */
function small(
  version: Version,
  prefix: string,
  eol: string,
  unit: string,
  signed = false,
): DocSpec {
  return {
    version,
    prefix,
    eol,
    unit,
    msgId: signed ? "4X35-SIGNED-0001" : "4X35-SMALL-0001",
    comment: COMMENT,
    signed,
    initg: party("Exempel Handel AB", null),
    pmtInfs: [
      {
        dbtr: party("Exempel Handel AB", [
          ["StrtNm", "Storgatan"],
          ["BldgNb", "4"],
          ["PstCd", "111 22"],
          ["TwnNm", "Stockholm"],
          ["Ctry", "SE"],
        ]),
        dbtrIban: "SE4550000000058398257466",
        dbtrAgt: { bic: "EXMPSESSXXX", party: null },
        txs: [
          {
            ccy: "SEK",
            amount: "4999.00",
            cdtr: party("ООО Пример", [
              ["AdrLine", "ул. Примерная, д. 5"],
              ["AdrLine", "190000 Санкт-Петербург"],
            ]),
            cdtrIban: "FI2112345600000785",
          },
        ],
      },
    ],
  };
}

interface Accepted {
  readonly file: string;
  readonly spec: DocSpec;
}

const ACCEPTED: readonly Accepted[] = [
  {
    file: "pain.001.001.03-default-crlf-spaces.xml",
    spec: rich("pain.001.001.03", "", "\r\n", "  ", "4X35-03-A"),
  },
  {
    file: "pain.001.001.03-ns2-lf-tabs.xml",
    spec: rich("pain.001.001.03", "ns2", "\n", "\t", "4X35-03-B"),
  },
  {
    file: "pain.001.001.09-default-lf-spaces.xml",
    spec: rich("pain.001.001.09", "", "\n", "  ", "4X35-09-A"),
  },
  {
    file: "pain.001.001.09-ns2-crlf-tabs.xml",
    spec: rich("pain.001.001.09", "ns2", "\r\n", "\t", "4X35-09-B"),
  },
  {
    file: "pain.001.001.12-default-lf-spaces.xml",
    spec: rich("pain.001.001.12", "", "\n", "    ", "4X35-12-A"),
  },
  {
    file: "pain.001.001.12-ns2-crlf-tabs.xml",
    spec: small("pain.001.001.12", "ns2", "\r\n", "\t"),
  },
  { file: "pain.001.001.09-signed.xml", spec: small("pain.001.001.09", "", "\n", "  ", true) },
];

const base = buildPain001(small("pain.001.001.09", "", "\n", "  ")).xml;
const afterDecl = base.indexOf("\n") + 1;

/** Rejected fixtures: the reason code the reader must report. */
const REJECTED: ReadonlyArray<{ file: string; bytes: Uint8Array; finding: string }> = [
  {
    file: "pain.001.001.09-doctype.xml",
    bytes: new TextEncoder().encode(
      `${base.slice(0, afterDecl)}<!DOCTYPE Document>\n${base.slice(afterDecl)}`,
    ),
    finding: "ingest.pain001.doctype_forbidden",
  },
  {
    file: "pain.001.001.09-xxe.xml",
    bytes: new TextEncoder().encode(
      `${base.slice(0, afterDecl)}<!DOCTYPE Document [\n  <!ENTITY xxe SYSTEM "file:///etc/hostname">\n  <!ENTITY remote SYSTEM "http://127.0.0.1:9/xxe">\n]>\n${base
        .slice(afterDecl)
        .replace("<Nm>Exempel Handel AB</Nm>", "<Nm>&xxe;&remote;</Nm>")}`,
    ),
    finding: "ingest.pain001.doctype_forbidden",
  },
  {
    // Latin-1 bytes (0xF6 for "ö") under an ISO-8859-1 declaration.
    file: "pain.001.001.09-iso-8859-1.xml",
    bytes: Uint8Array.from(
      [
        ...base
          .replace('encoding="UTF-8"', 'encoding="ISO-8859-1"')
          .replace("Storgatan", "Östgötagatan"),
      ].map((c) => {
        const code = c.codePointAt(0) ?? 0x3f;
        return code < 0x100 ? code : 0x3f;
      }),
    ),
    finding: "ingest.pain001.encoding_unsupported",
  },
];

const check = process.argv.includes("--check");
const manifest = {
  accepted: ACCEPTED.map(({ file, spec }) => {
    const { expected } = buildPain001(spec);
    return {
      file,
      version: spec.version,
      prefix: spec.prefix,
      signed: spec.signed === true,
      msgId: spec.msgId,
      parties: expected,
    };
  }),
  rejected: REJECTED.map(({ file, finding }) => ({ file, finding })),
};
const outputs: Array<[string, Uint8Array]> = [
  ...ACCEPTED.map(
    ({ file, spec }) =>
      [file, new TextEncoder().encode(buildPain001(spec).xml)] as [string, Uint8Array],
  ),
  ...REJECTED.map(({ file, bytes }) => [file, bytes] as [string, Uint8Array]),
  ["manifest.json", new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`)],
];

let drift = 0;
for (const [file, bytes] of outputs) {
  const path = `${DIR}${file}`;
  if (check) {
    if (!existsSync(path) || !Buffer.from(readFileSync(path)).equals(Buffer.from(bytes))) {
      console.error(`make-fixtures: ${file} differs from its generator`);
      drift++;
    }
  } else {
    writeFileSync(path, bytes);
  }
}
if (drift > 0) process.exit(1);
console.log(
  check
    ? `make-fixtures: ${outputs.length} files match`
    : `make-fixtures: wrote ${outputs.length} files`,
);
