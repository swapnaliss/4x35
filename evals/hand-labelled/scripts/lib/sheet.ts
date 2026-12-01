/**
 * The labelling sheet's layout, shared by the exporter and the importer so both read the same
 * columns. SheetJS 0.20.3 (already on main, M2-02) writes the workbook; its community writer has no
 * freeze panes or data validation, so `decorateSheetXml` adds both to the sheet XML through the zip
 * container SheetJS bundles (`XLSX.CFB`). No new dependency.
 */
import * as XLSX from "xlsx";
import { maxLengthIn } from "../../../../packages/core/src/rules/element-map.js";
import {
  type CandidateRow,
  LABEL_ELEMENTS,
  LABEL_VERSION,
  type LabelElement,
} from "../../schema.js";

export const LABEL_SHEET = "Label";
export const INSTRUCTIONS_SHEET = "Instructions";
export const COLUMNS_SHEET = "Columns";

export const S = (el: LabelElement) => `S_${el}`;
export const H = (el: LabelElement) => `H_${el}`;

/** Columns of the Label sheet, in order. Columns A–F stay frozen while scrolling right. */
export const LABEL_COLUMNS: readonly string[] = Object.freeze([
  "id",
  "country",
  "line1",
  "line2",
  "line3",
  "line4",
  "name",
  "error_types",
  "drop",
  ...LABEL_ELEMENTS.map(S),
  "hybrid_same_as_structured",
  ...LABEL_ELEMENTS.map(H),
  "H_AdrLine1",
  "H_AdrLine2",
  "must_stay_empty",
  "dataset_elements",
  "owner_note",
]);

export const FROZEN_COLUMNS = 6;

/** One line per column for the Columns sheet and the header comments. */
export function columnHelp(col: string): string {
  if (col.startsWith("S_") || col.startsWith("H_")) {
    if (col.startsWith("H_AdrLine")) {
      return "Hybrid form: an unstructured address line (at most 2, 70 characters each). Copy text exactly as it appears in the input. It must not repeat a value you put in an H_ element column.";
    }
    const el = col.slice(2) as LabelElement;
    const max = maxLengthIn(LABEL_VERSION, el) ?? 0;
    const form = col.startsWith("S_") ? "Structured form" : "Hybrid form";
    return `${form}: expected ${el} (max ${max} characters). Copy it exactly as written in the input lines; leave blank when the input does not give it. Only an exact copy, a country code for a written country, an upper-cased copy or a normalised postcode counts as read off the input; anything else must be listed in dataset_elements.`;
  }
  const help: Record<string, string> = {
    id: "Candidate id. Do not edit.",
    country:
      "Country the candidate was drafted for (ISO alpha-2). Do not edit; if it is wrong, say so in owner_note.",
    line1: "Input line 1 (the messy 4 × 35 address). Do not edit.",
    line2: "Input line 2. Do not edit.",
    line3: "Input line 3. Do not edit.",
    line4: "Input line 4. Do not edit.",
    name: "Fictional party name (not labelled). Do not edit.",
    error_types: "The messy patterns this candidate was drafted to show. Do not edit.",
    drop: "Y to drop this candidate from the gold set (unrealistic, ambiguous, duplicate). Dropped rows are not imported.",
    hybrid_same_as_structured:
      "Y when the hybrid form is exactly the structured form with no AdrLine. Leave every H_ column blank then.",
    must_stay_empty:
      "Elements that must stay empty because any value would be invented, space-separated, e.g. 'Ctry CtrySubDvsn'. A blank element column already means 'expected empty'; list it here when a tool would be tempted to fill it.",
    dataset_elements:
      "Elements whose expected value you looked up (GeoNames, Japan Post) rather than read off the input, space-separated, e.g. 'Ctry'. This is the dataset/span note: every other value must be read off the input.",
    owner_note: "Anything worth recording about this row (optional).",
  };
  return help[col] ?? "";
}

/** A row as the Label sheet holds it: column name -> cell text. */
export type SheetRow = Record<string, string>;

export function candidateToSheetRow(c: CandidateRow): SheetRow {
  return Object.fromEntries(
    LABEL_COLUMNS.map((col) => {
      const fixed: Record<string, string> = {
        id: c.id,
        country: c.country,
        line1: c.line1,
        line2: c.line2,
        line3: c.line3,
        line4: c.line4,
        name: c.name,
        error_types: c.error_types,
      };
      return [col, fixed[col] ?? ""];
    }),
  );
}

const INSTRUCTIONS: readonly string[] = [
  "4x35 hand-labelled set v1: labelling sheet (M3-06). Synthetic inputs: fictional names and numbers, real place names.",
  "",
  "What to do",
  "1. Go to the Label sheet. One row per candidate input; the four input lines are in columns C–F (frozen).",
  "2. For each row you keep, write the value each ISO 20022 element should hold, structured form in the S_ columns and hybrid form in the H_ columns.",
  "3. Copy values exactly as they appear in the input (same spelling, case and accents). A blank cell means 'expected empty'.",
  "   Allowed beyond an exact copy: the ISO country code for a written country name (Germany -> DE), an upper-cased copy, a normalised postcode (D-10115 -> 10115), Latin-ASCII folding.",
  "   Anything else (a value you know but the input does not show) must be named in dataset_elements, or left blank.",
  "4. Hybrid form = structured elements plus at most 2 AdrLine. TwnNm and Ctry are mandatory in hybrid; an AdrLine must not repeat a value you put in an H_ element. If hybrid equals structured with no AdrLine, put Y in hybrid_same_as_structured and leave the H_ columns blank.",
  "5. must_stay_empty: elements that must stay empty because a tool would have to invent them (e.g. Ctry when no country is written). Space-separated element names.",
  "6. drop: Y to leave a candidate out (unrealistic, ambiguous). Keep at least 150 rows, at least 6 for each of JP IN CN SG HK AE BR DE GB US FR NL ES IT, and rows for at least 5 other countries.",
  "7. Values are checked against pain.001.001.09 limits: StrtNm 70, BldgNb 16, BldgNm 35, Flr 70, PstBx 16, Room 70, PstCd 16, TwnNm 35, TwnLctnNm 35, DstrctNm 35, CtrySubDvsn 35, Ctry 2, AdrLine 70. The sheet warns when a value is over its limit.",
  "8. Type postcodes as text: the label cells are formatted as text, so 04103 keeps its leading zero.",
  "",
  "After labelling",
  "  npx tsx evals/hand-labelled/scripts/import-labels.ts <this file> --labelled-by owner",
  "  npx tsx evals/hand-labelled/scripts/check-gold.ts evals/hand-labelled/v1/gold.jsonl --stats --write-log",
  "Resolve every flag check-gold raises in evals/hand-labelled/v1/review-log.md (fix the sheet and re-import, or write your resolution in the row), until it prints 'open flags: 0'.",
  "",
  "Element names: StrtNm BldgNb BldgNm Flr PstBx Room PstCd TwnNm TwnLctnNm DstrctNm CtrySubDvsn Ctry.",
  "Place data: GeoNames postal codes (CC-BY 4.0), Japan Post postcode data, chromium-i18n address metadata (CC-BY 4.0).",
];

const textCell = (v: string): XLSX.CellObject => ({ t: "s", v, z: "@" });

/** Build the workbook (no decoration yet). Every label cell is a text cell, blank or not. */
export function buildWorkbook(rows: readonly SheetRow[]): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const aoa: string[][] = [
    LABEL_COLUMNS.slice(),
    ...rows.map((r) => LABEL_COLUMNS.map((c) => r[c] ?? "")),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  for (let r = 0; r < aoa.length; r++) {
    for (let c = 0; c < LABEL_COLUMNS.length; c++) {
      const ref = XLSX.utils.encode_cell({ r, c });
      ws[ref] = textCell(aoa[r]?.[c] ?? "");
    }
  }
  LABEL_COLUMNS.forEach((col, c) => {
    const cell = ws[XLSX.utils.encode_cell({ r: 0, c })] as XLSX.CellObject;
    cell.c = [{ a: "4x35", t: columnHelp(col) }];
    cell.c.hidden = true;
  });
  ws["!cols"] = LABEL_COLUMNS.map((col) => ({
    wch:
      col === "id"
        ? 8
        : col === "country"
          ? 7
          : col.startsWith("line")
            ? 26
            : col === "name" || col === "error_types"
              ? 22
              : 16,
  }));
  XLSX.utils.book_append_sheet(wb, ws, LABEL_SHEET);
  const instructions = XLSX.utils.aoa_to_sheet(INSTRUCTIONS.map((l) => [l]));
  instructions["!cols"] = [{ wch: 140 }];
  XLSX.utils.book_append_sheet(wb, instructions, INSTRUCTIONS_SHEET);
  const columns = XLSX.utils.aoa_to_sheet([
    ["column", "meaning"],
    ...LABEL_COLUMNS.map((c) => [c, columnHelp(c)]),
  ]);
  columns["!cols"] = [{ wch: 26 }, { wch: 140 }];
  XLSX.utils.book_append_sheet(wb, columns, COLUMNS_SHEET);
  return wb;
}

/** Column letter of a Label column. */
export function columnLetter(col: string): string {
  const i = LABEL_COLUMNS.indexOf(col);
  if (i < 0) throw new Error(`unknown column ${col}`);
  return XLSX.utils.encode_col(i);
}

const xmlAttr = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/** The `<dataValidations>` element for a Label sheet with `rowCount` data rows. */
export function dataValidationsXml(rowCount: number): string {
  const last = rowCount + 1;
  const range = (col: string) => `${columnLetter(col)}2:${columnLetter(col)}${last}`;
  const items: string[] = [];
  for (const col of ["drop", "hybrid_same_as_structured"]) {
    items.push(
      `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorTitle="Y or blank" error="Type Y or leave the cell blank." sqref="${range(col)}"><formula1>"Y"</formula1></dataValidation>`,
    );
  }
  for (const el of LABEL_ELEMENTS) {
    const max = maxLengthIn(LABEL_VERSION, el);
    if (max === undefined) continue;
    for (const col of [S(el), H(el)]) {
      items.push(
        `<dataValidation type="textLength" operator="lessThanOrEqual" allowBlank="1" showErrorMessage="1" errorStyle="warning" errorTitle="${xmlAttr(`${el} is too long`)}" error="${xmlAttr(`${el} allows at most ${max} characters in ${LABEL_VERSION}. Leave it blank rather than shorten it.`)}" sqref="${range(col)}"><formula1>${max}</formula1></dataValidation>`,
      );
    }
  }
  for (const col of ["H_AdrLine1", "H_AdrLine2"]) {
    items.push(
      `<dataValidation type="textLength" operator="lessThanOrEqual" allowBlank="1" showErrorMessage="1" errorStyle="warning" errorTitle="AdrLine is too long" error="An AdrLine allows at most 70 characters." sqref="${range(col)}"><formula1>70</formula1></dataValidation>`,
    );
  }
  for (const col of ["must_stay_empty", "dataset_elements"]) {
    items.push(
      `<dataValidation allowBlank="1" showInputMessage="1" promptTitle="${xmlAttr(col)}" prompt="${xmlAttr(`Space-separated element names: ${LABEL_ELEMENTS.join(" ")}`).slice(0, 255)}" sqref="${range(col)}"/>`,
    );
  }
  return `<dataValidations count="${items.length}">${items.join("")}</dataValidations>`;
}

/** Elements that follow `dataValidations` in the CT_Worksheet sequence (ECMA-376 Part 1, 18.3.1.99). */
const AFTER_VALIDATIONS = [
  "<hyperlinks",
  "<printOptions",
  "<pageMargins",
  "<pageSetup",
  "<headerFooter",
  "<rowBreaks",
  "<colBreaks",
  "<customProperties",
  "<cellWatches",
  "<ignoredErrors",
  "<smartTags",
  "<drawing",
  "<legacyDrawing",
  "<tableParts",
  "<extLst",
  "</worksheet>",
];

/** Add a frozen pane (header row + columns A–F) and the data validations to one sheet's XML. */
export function decorateSheetXml(xml: string, rowCount: number): string {
  const view = /<sheetView([^>]*?)\/>/u;
  if (!view.test(xml))
    throw new Error("decorateSheetXml: no self-closing <sheetView/> in the sheet XML");
  const topLeft = `${XLSX.utils.encode_col(FROZEN_COLUMNS)}2`;
  let out = xml.replace(
    view,
    `<sheetView$1><pane xSplit="${FROZEN_COLUMNS}" ySplit="1" topLeftCell="${topLeft}" activePane="bottomRight" state="frozen"/><selection pane="topRight"/><selection pane="bottomLeft"/><selection pane="bottomRight" activeCell="${topLeft}" sqref="${topLeft}"/></sheetView>`,
  );
  const at = AFTER_VALIDATIONS.map((tag) => out.indexOf(tag)).filter((i) => i >= 0);
  if (at.length === 0)
    throw new Error("decorateSheetXml: no insertion point for <dataValidations>");
  const i = Math.min(...at);
  out = `${out.slice(0, i)}${dataValidationsXml(rowCount)}${out.slice(i)}`;
  return out;
}

/** The parts of SheetJS's bundled CFB/zip API this module uses (the library types it as `any`). */
interface CfbEntry {
  content: Uint8Array;
}
interface CfbApi {
  read(data: Uint8Array, opts: { type: "buffer" }): unknown;
  find(container: unknown, path: string): CfbEntry | null;
  write(
    container: unknown,
    opts: { type: "buffer"; fileType: "zip"; compression: boolean },
  ): Uint8Array;
}
const CFB: CfbApi = XLSX.CFB;

/** Write the workbook and decorate the Label sheet (the first sheet, `sheet1.xml`). */
export function workbookBytes(rows: readonly SheetRow[]): Uint8Array {
  const plain = XLSX.write(buildWorkbook(rows), {
    type: "buffer",
    bookType: "xlsx",
    compression: true,
  }) as Uint8Array;
  const zip = CFB.read(plain, { type: "buffer" });
  const entry = CFB.find(zip, "/xl/worksheets/sheet1.xml");
  if (!entry)
    throw new Error("workbookBytes: xl/worksheets/sheet1.xml not found in the written workbook");
  const xml = new TextDecoder().decode(entry.content);
  entry.content = new TextEncoder().encode(decorateSheetXml(xml, rows.length));
  return CFB.write(zip, { type: "buffer", fileType: "zip", compression: true });
}

/** Read the Label sheet back as rows keyed by column name. Cell text is taken as written. */
export function readLabelRows(bytes: Uint8Array): SheetRow[] {
  const wb = XLSX.read(bytes, { type: "buffer", cellText: true, cellDates: false });
  const ws = wb.Sheets[LABEL_SHEET];
  if (!ws) throw new Error(`the workbook has no "${LABEL_SHEET}" sheet`);
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    raw: false,
    defval: "",
    blankrows: false,
  });
  const [header, ...rows] = aoa;
  if (!header) return [];
  const names = header.map((h) => String(h));
  const missing = LABEL_COLUMNS.filter((c) => !names.includes(c));
  if (missing.length > 0) throw new Error(`the Label sheet lacks columns: ${missing.join(", ")}`);
  return rows.map((r) => Object.fromEntries(names.map((n, i) => [n, String(r[i] ?? "")])));
}
