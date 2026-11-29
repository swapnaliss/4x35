// Synthetic CSV fixtures for M2-01 (`node fixtures/ingest/csv/make-fixtures.ts [--check]`).
// Every fixture is generated from the UTF-8 tables below (fictional names and addresses), written in
// one encoding / delimiter / quote / EOL / BOM variant, and listed in `manifest.json` with the
// format `detectCsvFormat` must report. `--check` regenerates everything in memory and fails on any
// difference from the files on disk, so the fixtures are reproducible byte for byte.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import iconv from "iconv-lite";

type Encoding = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252" | "iso-8859-1" | "shift_jis";

interface Variant {
  file: string;
  table: string[][];
  encoding: Encoding;
  bom: boolean;
  delimiter: string;
  quote: string;
  eol: string;
  quoteAll: boolean;
}

const HEADER = ["name", "address1", "address2", "address3", "country"];

/** Latin script with diacritics, embedded delimiters, quotes and a multi-line cell. */
const EUROPE: string[][] = [
  HEADER,
  ["Fjordvik Handel AS", "Sjøgata 14", "4005 Stavanger", "", "NO"],
  ["Brødrene Ølstad ANS", "Kirkevegen 3, 2. etasje", "7010 Trondheim", "", "NO"],
  ["Müller & Weiß GmbH", "Hauptstraße 27", "Hinterhof", "80331 München", "DE"],
  ["Café Hélène SARL", "12 rue de l'Église", "75004 Paris", "", "FR"],
  ['Atelier "Le Prés"', "3 place des Prés; bât. B", "69002 Lyon", "", "FR"],
  ["Søndergaard ApS", "Østergade 9\nbaghuset", "1100 København K", "", "DK"],
  ["Größer Logistik KG", "Am Fluß 5", "", "20095 Hamburg", "DE"],
  ["Peña y Núñez SL", "Calle Mayor 8, 3º", "28013 Madrid", "", "ES"],
  ["", "", "", "", ""],
  ["Åkerlund Trä AB", "Storgatan 41", "411 38 Göteborg", "", "SE"],
];

/** Windows-1252 only characters (0x80–0x9F): curly apostrophe, euro sign, dashes. */
const EUROPE_1252: string[][] = [
  ...EUROPE.slice(0, 4),
  ["O’Connell Trading Ltd", "Dock Road 2 – Unit 5", "Cork T12 X0Y1", "", "IE"],
  ["Prix €uro Brasserie", "8 quai d’Orsay", "75007 Paris", "", "FR"],
  ...EUROPE.slice(4),
];

/** Japanese master list (fictional companies, prefecture and city names only). */
const JAPAN: string[][] = [
  HEADER,
  [
    "架空商事株式会社",
    "東京都千代田区丸の内一丁目９番２号",
    "グラントウキョウビル１２階",
    "",
    "JP",
  ],
  ["山田精機合同会社", "大阪府大阪市北区梅田三丁目４番５号", "", "", "JP"],
  ["鈴木物産株式会社", "愛知県名古屋市中村区名駅二丁目３番", "第一ビル", "〒450-0002", "JP"],
  ["株式会社さくら運輸", "北海道札幌市中央区北一条西四丁目", "", "", "JP"],
  ["有限会社みどり農園", "福岡県福岡市博多区博多駅前二丁目１番", "博多ビル３階", "", "JP"],
  ["Tanaka Trading K.K.", "2-1 Marunouchi, Chiyoda-ku", "東京都", "", "JP"],
];

const VARIANTS: Variant[] = [
  v("utf8-comma-lf.csv", EUROPE, "utf-8", false, ",", '"', "\n"),
  v("utf8-bom-semicolon-crlf.csv", EUROPE, "utf-8", true, ";", '"', "\r\n"),
  v("utf8-singlequote-pipe-crlf.csv", EUROPE, "utf-8", false, "|", "'", "\r\n"),
  v("utf8-quoteall-tab-lf.csv", EUROPE, "utf-8", false, "\t", '"', "\n", true),
  v("utf16le-bom-tab-crlf.csv", EUROPE, "utf-16le", true, "\t", '"', "\r\n"),
  v("utf16be-bom-comma-lf.csv", JAPAN, "utf-16be", true, ",", '"', "\n"),
  v("windows-1252-semicolon-crlf.csv", EUROPE_1252, "windows-1252", false, ";", '"', "\r\n"),
  v("windows-1252-comma-lf.csv", EUROPE_1252, "windows-1252", false, ",", '"', "\n"),
  v("iso-8859-1-pipe-cr.csv", EUROPE, "iso-8859-1", false, "|", '"', "\r"),
  v("shift_jis-comma-crlf.csv", JAPAN, "shift_jis", false, ",", '"', "\r\n"),
  v("shift_jis-tab-lf.csv", JAPAN, "shift_jis", false, "\t", '"', "\n"),
];

function v(
  file: string,
  table: string[][],
  encoding: Encoding,
  bom: boolean,
  delimiter: string,
  quote: string,
  eol: string,
  quoteAll = false,
): Variant {
  return { file, table, encoding, bom, delimiter, quote, eol, quoteAll };
}

function serialise(x: Variant): string {
  const cell = (c: string) =>
    x.quoteAll || [x.delimiter, x.quote, "\r", "\n"].some((s) => c.includes(s))
      ? `${x.quote}${c.replaceAll(x.quote, x.quote + x.quote)}${x.quote}`
      : c;
  // A blank row of the source is an empty line (no delimiters): a blank record.
  return x.table
    .map((row) => (row.every((c) => c === "") ? "" : row.map(cell).join(x.delimiter)))
    .map((line) => line + x.eol)
    .join("");
}

const BOMS: Record<string, number[]> = {
  "utf-8": [0xef, 0xbb, 0xbf],
  "utf-16le": [0xff, 0xfe],
  "utf-16be": [0xfe, 0xff],
};

function bytesOf(x: Variant): Buffer {
  const text = serialise(x);
  const body = iconv.encode(text, x.encoding, { addBOM: false });
  if (iconv.decode(body, x.encoding, { stripBOM: false }) !== text) {
    throw new Error(`${x.file}: the source does not fit ${x.encoding}`);
  }
  return x.bom ? Buffer.concat([Buffer.from(BOMS[x.encoding] ?? []), body]) : body;
}

function manifest(): string {
  const entries = VARIANTS.map((x) => ({
    file: x.file,
    format: {
      encoding: x.encoding,
      bom: x.bom,
      delimiter: x.delimiter,
      quote: x.quote,
      eol: x.eol,
      quoteAll: x.quoteAll,
    },
    dataRows: x.table.slice(1).filter((r) => r.some((c) => c !== "")).length,
    table: x.table,
  }));
  return `${JSON.stringify(entries, null, 2)}\n`;
}

const dir = fileURLToPath(new URL(".", import.meta.url));
const outputs: [string, Buffer][] = [
  ...VARIANTS.map((x): [string, Buffer] => [x.file, bytesOf(x)]),
  ["manifest.json", Buffer.from(manifest(), "utf8")],
];

if (process.argv.includes("--check")) {
  const stale = outputs.filter(
    ([f, b]) => !existsSync(dir + f) || !readFileSync(dir + f).equals(b),
  );
  if (stale.length > 0) {
    console.error(`make-fixtures --check: out of date: ${stale.map(([f]) => f).join(", ")}`);
    process.exit(1);
  }
  console.log(`make-fixtures --check: ${outputs.length} files regenerate identically`);
} else {
  for (const [f, b] of outputs) writeFileSync(dir + f, b);
  console.log(`make-fixtures: wrote ${outputs.length} files`);
}
