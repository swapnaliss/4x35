// Synthetic MT101 fixtures for M2-04 (`node fixtures/ingest/mt101/make-fixtures.ts [--check]`).
// Every party, account, BIC and reference below is fictional. The files are CRLF (the FIN standard).
// `--check` regenerates everything in memory and fails on any difference from the files on disk.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const EOL = "\r\n";
const message = (header: string, block4: readonly string[], trailer = "{5:{CHK:000000000000}}") =>
  `${header}{4:${EOL}${block4.join(EOL)}${EOL}-}${trailer}`;

/** Sequence A: 50C instructing party and 50H ordering customer; 59F, a 4 × 35 59 with C/O and a PO box, 59A. */
const SEQ_A = message("{1:F01EXMPGB2LAXXX0000000001}{2:I101EXMPDEFFXXXXN}{3:{108:SYNTH0001}}", [
  ":20:SYNTH-REF-0001",
  ":28D:1/1",
  ":50C:EXMPGB2L",
  ":50H:/SYNTHACC00010001",
  "EXAMPLE TRADING LTD",
  "UNIT 4 FICTIONAL PARK",
  "SAMPLETON SA1 2BC",
  ":30:261201",
  ":21:TX-0001",
  ":32B:EUR1250,00",
  ":59F:/SYNTHACC00020002",
  "1/MUSTER WERKZEUG GMBH",
  "2/BEISPIELWEG 12",
  "3/DE/10115 BERLIN",
  ":71A:SHA",
  ":21:TX-0002",
  ":32B:EUR300,",
  ":59:/SYNTHACC00030003",
  "SOCIETE EXEMPLE SARL",
  "C/O CABINET IMAGINAIRE",
  "BP 4521",
  "75001 PARIS",
  ":71A:SHA",
  ":21:TX-0003",
  ":32B:EUR99,",
  ":59A:/SYNTHACC00040004",
  "EXMPNL2A",
  ":71A:SHA",
]);

/** 50L instructing party in A; per transaction 50F (account), 50G, 50F (party identifier, code 4 line). */
const SEQ_B = message("{1:F01EXMPDEFFAXXX0000000002}{2:I101EXMPFRPPXXXXN}", [
  ":20:SYNTH-REF-0002",
  ":28D:1/1",
  ":50L:SYNTHPARTY01",
  ":30:261202",
  ":21:TX-1001",
  ":32B:EUR10,",
  ":50F:/SYNTHACC10010001",
  "1/BEISPIEL HANDEL AG",
  "2/MUSTERALLEE 7",
  "3/DE/80331 MUENCHEN",
  ":59F:1/FICTIVE SUPPLIES SAS",
  "2/12 RUE IMAGINAIRE",
  "3/FR/69001 LYON",
  ":71A:OUR",
  ":21:TX-1002",
  ":32B:EUR20,",
  ":50G:/SYNTHACC10020002",
  "EXMPDEFF",
  ":59:EXEMPEL VERKSTAD AB",
  "PATTERNGATAN 3",
  "PO BOX 812",
  "111 22 STOCKHOLM",
  ":71A:SHA",
  ":21:TX-1003",
  ":32B:EUR30,",
  ":50F:IDNO/GB/SYNTH00012345",
  "1/JANE EXAMPLE",
  "1/AND JOHN SPECIMEN",
  "2/FLAT 2, 9 FICTION ROAD",
  "3/GB/SAMPLEBURY",
  "4/19800101",
  ":59F:/SYNTHACC10030003",
  "1/PLACEHOLDER IMPORTS SPA",
  "2/VIA ESEMPIO 45",
  "3/IT/00184 ROMA",
  ":71A:SHA",
]);

/** Two messages in one file (`message` 0 and 1). */
const TWO = [
  message("{1:F01EXMPESMMAXXX0000000003}{2:I101EXMPPTPLXXXXN}", [
    ":20:SYNTH-REF-0003",
    ":28D:1/2",
    ":50F:/SYNTHACC20010001",
    "1/EJEMPLO COMERCIAL SL",
    "2/CALLE FICTICIA 21",
    "3/ES/28013 MADRID",
    ":30:261203",
    ":21:TX-2001",
    ":32B:EUR40,",
    ":59:/SYNTHACC20020002",
    "EXEMPLO LDA",
    "RUA INVENTADA 5",
    "1100-148 LISBOA",
    ":71A:SHA",
  ]),
  message("{1:F01EXMPESMMAXXX0000000004}{2:I101EXMPPTPLXXXXN}", [
    ":20:SYNTH-REF-0004",
    ":28D:2/2",
    ":50F:/SYNTHACC20010001",
    "1/EJEMPLO COMERCIAL SL",
    "2/CALLE FICTICIA 21",
    "3/ES/28013 MADRID",
    ":30:261203",
    ":21:TX-2002",
    ":32B:EUR50,",
    ":59F:/SYNTHACC20030003",
    "1/MODELO SERVICOS SA",
    "2/AVENIDA DO EXEMPLO 300",
    "3/PT/4000-322 PORTO",
    ":71A:SHA",
  ]),
].join(EOL);

export const FIXTURES: Readonly<Record<string, string>> = {
  "seq-a-ordering-customer-crlf.txt": SEQ_A,
  "seq-b-ordering-customers-crlf.txt": SEQ_B,
  "two-messages-crlf.txt": TWO,
};

const dir = fileURLToPath(new URL(".", import.meta.url));
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes("--check");
  let stale = 0;
  for (const [file, text] of Object.entries(FIXTURES)) {
    const path = `${dir}${file}`;
    const bytes = new TextEncoder().encode(text);
    if (check) {
      if (!existsSync(path) || !Buffer.from(readFileSync(path)).equals(Buffer.from(bytes))) {
        console.error(`stale: ${file}`);
        stale++;
      }
    } else {
      writeFileSync(path, bytes);
    }
  }
  if (stale > 0) process.exit(1);
}
