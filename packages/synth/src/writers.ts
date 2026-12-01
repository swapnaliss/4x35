/**
 * Writers of the demo set (M2-24 scope 4): every file is built in memory from the DemoSet with no
 * clock, locale or machine input, so the same seed gives the same bytes (S1).
 */
import { isXLine } from "@4x35/formats";
import iconv from "iconv-lite";
import * as XLSX from "xlsx";
import { COUNTRIES, COUNTRY_BY_CODE } from "../lists/countries.js";
import { GEONAMES_SHA256 } from "../lists/geonames.js";
import { JAPAN_POST_SHA256 } from "../lists/japan-post.js";
import { PAYER } from "../lists/names.js";
import { type DemoSet, GENERATOR_VERSION, type GoldRow, type Payment } from "./generate.js";
import { ibanOf } from "./iban.js";

export const FILES = [
  "contractors.csv",
  "contractors-win1252.csv",
  "contractors.xlsx",
  "payroll.pain.001.001.09.xml",
  "payroll.pain.001.001.03.xml",
  "payroll.mt101.txt",
  "gold.jsonl",
  "README.md",
] as const;

export const CSV_HEADER = [
  "id",
  "name",
  "account",
  "address1",
  "address2",
  "address3",
  "address4",
] as const;
/** The payer's IBAN: a fixed synthetic BBAN with computed check digits. */
export const PAYER_IBAN = ibanOf("DE", "500105175407324931");
const CREATED = "2026-12-01T09:00:00";
const EXECUTION = "2026-12-15";

function csvRow(row: GoldRow): string[] {
  const l = row.lines;
  return [row.id, row.name, row.account, l[0] ?? "", l[1] ?? "", l[2] ?? "", l[3] ?? ""];
}

function csvCell(v: string): string {
  return /[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function csvText(rows: readonly string[][]): string {
  // Raw `;` join, no escapeCell: these CSVs are synthetic *input* standing in for a customer's own
  // master list, so cells must equal the gold exactly (escaping turns `'s-Gravenhage` into
  // `''s-Gravenhage`). Dev-only; nothing shipped imports this package (synth-isolation.test.ts).
  return (
    // escape-exempt: synthetic input (M2-24)
    [CSV_HEADER as readonly string[], ...rows].map((r) => r.map(csvCell).join(";")).join("\r\n") +
    "\r\n"
  );
}

const encodes1252 = (v: string): boolean =>
  iconv.decode(iconv.encode(v, "windows-1252"), "windows-1252") === v;

/** The rows of the windows-1252 file: those whose every cell round-trips through windows-1252. */
export function win1252Rows(set: DemoSet): GoldRow[] {
  return set.rows.filter((r) => csvRow(r).every(encodes1252));
}

function xlsx(set: DemoSet): Uint8Array {
  const aoa = [CSV_HEADER as readonly string[], ...set.rows.map(csvRow)];
  // Raw sheet build, no escapeCell: the workbook is synthetic input like the CSV above, and its
  // cells must equal the gold lines exactly (outputs.test.ts checks them).
  // escape-exempt: synthetic input (M2-24)
  const ws = XLSX.utils.aoa_to_sheet(
    aoa.map((r) => [...r]),
    { cellDates: false },
  );
  // Every cell is text: an account or postcode must never turn into a number.
  for (const key of Object.keys(ws)) {
    if (key.startsWith("!")) continue;
    const cell = ws[key] as XLSX.CellObject;
    cell.t = "s";
    cell.v = String(cell.v ?? "");
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Contractors");
  return new Uint8Array(
    XLSX.write(wb, { type: "array", bookType: "xlsx", compression: true }) as ArrayBuffer,
  );
}

const xml = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const money = (cents: number): string =>
  `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

const hasIban = (country: string): boolean => COUNTRY_BY_CODE.get(country)?.iban != null;

function pain001(set: DemoSet, version: "09" | "03"): string {
  const ns = `urn:iso:std:iso:20022:tech:xsd:pain.001.001.${version}`;
  const total = money(set.payments.reduce((s, p) => s + p.cents, 0));
  const n = set.payments.length;
  const bic = version === "09" ? "BICFI" : "BIC";
  const date =
    version === "09"
      ? `<ReqdExctnDt>\n        <Dt>${EXECUTION}</Dt>\n      </ReqdExctnDt>`
      : `<ReqdExctnDt>${EXECUTION}</ReqdExctnDt>`;
  const tx = (p: Payment): string => {
    const acct = hasIban(p.country)
      ? `<IBAN>${p.account}</IBAN>`
      : `<Othr>\n              <Id>${p.account}</Id>\n            </Othr>`;
    return [
      "      <CdtTrfTxInf>",
      "        <PmtId>",
      `          <EndToEndId>${p.endToEndId}</EndToEndId>`,
      "        </PmtId>",
      "        <Amt>",
      `          <InstdAmt Ccy="EUR">${money(p.cents)}</InstdAmt>`,
      "        </Amt>",
      "        <Cdtr>",
      `          <Nm>${xml(p.name)}</Nm>`,
      "          <PstlAdr>",
      ...p.lines.map((l) => `            <AdrLine>${xml(l)}</AdrLine>`),
      "          </PstlAdr>",
      "        </Cdtr>",
      "        <CdtrAcct>",
      "          <Id>",
      `            ${acct}`,
      "          </Id>",
      "        </CdtrAcct>",
      "      </CdtTrfTxInf>",
    ].join("\n");
  };
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<!-- Synthetic demo data (M2-24): every party, account and amount below is invented. -->",
    `<Document xmlns="${ns}">`,
    "  <CstmrCdtTrfInitn>",
    "    <GrpHdr>",
    `      <MsgId>SYNTH-${set.seed}-${version}</MsgId>`,
    `      <CreDtTm>${CREATED}</CreDtTm>`,
    `      <NbOfTxs>${n}</NbOfTxs>`,
    `      <CtrlSum>${total}</CtrlSum>`,
    "      <InitgPty>",
    `        <Nm>${xml(PAYER.name)}</Nm>`,
    "      </InitgPty>",
    "    </GrpHdr>",
    "    <PmtInf>",
    `      <PmtInfId>SYNTH-${set.seed}-PAYROLL</PmtInfId>`,
    "      <PmtMtd>TRF</PmtMtd>",
    `      <NbOfTxs>${n}</NbOfTxs>`,
    `      <CtrlSum>${total}</CtrlSum>`,
    `      ${date}`,
    "      <Dbtr>",
    `        <Nm>${xml(PAYER.name)}</Nm>`,
    "        <PstlAdr>",
    `          <StrtNm>${xml(PAYER.street)}</StrtNm>`,
    `          <BldgNb>${PAYER.number}</BldgNb>`,
    `          <PstCd>${PAYER.postcode}</PstCd>`,
    `          <TwnNm>${xml(PAYER.town)}</TwnNm>`,
    `          <Ctry>${PAYER.country}</Ctry>`,
    "        </PstlAdr>",
    "      </Dbtr>",
    "      <DbtrAcct>",
    "        <Id>",
    `          <IBAN>${PAYER_IBAN}</IBAN>`,
    "        </Id>",
    "      </DbtrAcct>",
    "      <DbtrAgt>",
    "        <FinInstnId>",
    `          <${bic}>${PAYER.bic}</${bic}>`,
    "        </FinInstnId>",
    "      </DbtrAgt>",
    ...set.payments.map(tx),
    "    </PmtInf>",
    "  </CstmrCdtTrfInitn>",
    "</Document>",
    "",
  ].join("\n");
}

/** True when the party fits MT field 59: X characters only, name plus lines at most 4 × 35. */
export function fitsField59(name: string, lines: readonly string[]): boolean {
  const all = [name, ...lines];
  return all.length <= 4 && all.every((l) => [...l].length <= 35 && isXLine(l));
}

export function mt101Payments(set: DemoSet): Payment[] {
  return set.payments.filter((p) => fitsField59(p.name, p.lines));
}

function mt101(set: DemoSet): string {
  const ps = mt101Payments(set);
  const yymmdd = EXECUTION.slice(2).replace(/-/g, "");
  const out = [
    "{1:F01VLMRDEF1AXXX0000000000}{2:I101SYNBDEFFXXXXN}{4:",
    `:20:SYNTH-${set.seed}`,
    ":28D:1/1",
    `:50H:/${PAYER_IBAN}`,
    PAYER.name,
    `${PAYER.street} ${PAYER.number}`,
    `${PAYER.postcode} ${PAYER.town}`,
    `:30:${yymmdd}`,
  ];
  for (const p of ps) {
    out.push(
      `:21:${p.endToEndId}`,
      `:32B:EUR${money(p.cents).replace(".", ",")}`,
      `:59:/${p.account}`,
      p.name,
      ...p.lines,
      ":71A:SHA",
    );
  }
  out.push("-}{5:{CHK:000000000000}}");
  return `${out.join("\r\n")}\r\n`;
}

function goldJsonl(set: DemoSet): string {
  return `${set.rows.map((r) => JSON.stringify(r)).join("\n")}\n`;
}

/** Rows per country, in COUNTRY_ORDER. */
export function countsPerCountry(set: DemoSet): [string, number][] {
  return COUNTRIES.map(
    (c) => [c.code, set.rows.filter((r) => r.country === c.code).length] as [string, number],
  ).filter(([, n]) => n > 0);
}

function readme(set: DemoSet): string {
  const counts = countsPerCountry(set);
  const status = (s: string) => set.rows.filter((r) => r.link.status === s).length;
  const scripts = (s: string) =>
    set.rows.filter((r) => r.renderOps.some((o) => o.op === "script" && o.script === s)).length;
  const op = (k: string) => set.rows.filter((r) => r.renderOps.some((o) => o.op === k)).length;
  const synthPc = set.rows.filter((r) => r.sources.PstCd === "synthetic").length;
  return [
    "# Synthetic demo set (M2-24)",
    "",
    "**Every record in this directory is synthetic.** No supplier, employee, account or payment is real;",
    "person and company names are built from invented lists in `packages/synth/lists/`. Town and postcode",
    "pairs are public reference data (see Licences). Nothing here was copied from any customer or person.",
    "",
    "Generated by `npm run synth -w packages/synth -- --seed " +
      set.seed +
      " --rows " +
      set.rows.length +
      " --out data/demo`.",
    "This README is generated too; the other files must match a fresh run byte for byte.",
    "",
    `- Seed: ${set.seed}`,
    `- Generator version: ${GENERATOR_VERSION}`,
    `- Master records (gold rows): ${set.rows.length}; countries: ${counts.length}`,
    `- Payments in the pain.001 files: ${set.payments.length} (one per party; an ambiguous pair shares one)`,
    `- Payments in \`payroll.mt101.txt\`: ${mt101Payments(set).length} (only parties whose name and lines fit field 59: SWIFT X characters, at most 4 × 35; nothing is truncated or transliterated)`,
    `- Rows in \`contractors-win1252.csv\`: ${win1252Rows(set).length} (rows whose every cell is encodable in windows-1252)`,
    `- Expected link status (gold \`link.status\`): matched ${status("matched")}, ambiguous ${status("ambiguous")}, none ${status("none")}`,
    `- Rows with a non-Latin script: ja ${scripts("ja")}, hi ${scripts("hi")}, ar ${scripts("ar")}, ru (name) ${scripts("ru")}, ko ${scripts("ko")}`,
    `- Noise: upper case ${op("upper")}, abbreviation ${op("abbrev")}, country present ${op("country")}, element omitted ${op("omit")}, C/O ${op("care-of")}, PO box ${op("po-box")}, name in lines ${op("name-in-lines")}, account in lines ${op("account-in-lines")}`,
    `- Rows whose postcode is synthetic (\`sources.PstCd = "synthetic"\`): ${synthPc}`,
    "",
    "## Rows per country (n)",
    "",
    "| Country | n |",
    "|---|---|",
    ...counts.map(([cc, n]) => `| ${cc} | ${n} |`),
    "",
    "## Files",
    "",
    "| File | Content |",
    "|---|---|",
    "| `contractors.csv` | master list: UTF-8 with BOM, `;`, CRLF; columns `id;name;account;address1..address4` |",
    "| `contractors-win1252.csv` | the same columns, windows-1252, no BOM, Latin rows only |",
    "| `contractors.xlsx` | the master list as a workbook (sheet `Contractors`, text cells) |",
    "| `payroll.pain.001.001.09.xml`, `payroll.pain.001.001.03.xml` | one payment per party; creditor addresses as `AdrLine` (the same lines) |",
    "| `payroll.mt101.txt` | MT101 with the parties that fit field 59 |",
    "| `gold.jsonl` | one gold row per master record: `id`, `country`, `form`, `name`, `nameParts`, `account`, `elements`, `sources`, `lines`, `renderOps`, `link` |",
    "",
    "Gold rules: every gold element occurs in the lines (after the row's `renderOps`: case, abbreviation,",
    "country text), so the gold never asks for an invented value. `Ctry` is in the gold only when the",
    "country appears in the text. An omitted element (`omit` op) is absent from both. Accuracy measured",
    "on this set is reported apart from the hand-labelled set (ADR 0020).",
    "",
    "## Licences",
    "",
    `- Postal code data from GeoNames (https://www.geonames.org), CC-BY 4.0: allCountries.zip, sha256 \`${GEONAMES_SHA256}\`. GB, CA, NL and IE codes are truncated there and were completed with a synthetic suffix; AE, HK and TW have no usable GeoNames postcodes (TW codes are synthetic; AE and HK have none).`,
    `- Postal code data from Japan Post (日本郵便株式会社), KEN_ALL_ROME, no copyright claimed: sha256 \`${JAPAN_POST_SHA256}\`.`,
    "- Postcode patterns from Google's chromium-i18n libaddressinput data, CC-BY 4.0.",
    "- Everything else (names, streets, buildings, accounts, amounts) is generated and Apache-2.0 with the repository.",
    "",
  ].join("\n");
}

/** Every file of the demo set, by name, in FILES order. */
export function writeDemoSet(set: DemoSet): Map<string, Uint8Array> {
  const utf8 = (s: string) => new Uint8Array(Buffer.from(s, "utf8"));
  const out = new Map<string, Uint8Array>();
  out.set("contractors.csv", utf8(`\uFEFF${csvText(set.rows.map(csvRow))}`));
  out.set(
    "contractors-win1252.csv",
    new Uint8Array(iconv.encode(csvText(win1252Rows(set).map(csvRow)), "windows-1252")),
  );
  out.set("contractors.xlsx", xlsx(set));
  out.set("payroll.pain.001.001.09.xml", utf8(pain001(set, "09")));
  out.set("payroll.pain.001.001.03.xml", utf8(pain001(set, "03")));
  out.set("payroll.mt101.txt", utf8(mt101(set)));
  out.set("gold.jsonl", utf8(goldJsonl(set)));
  out.set("README.md", utf8(readme(set)));
  return out;
}
