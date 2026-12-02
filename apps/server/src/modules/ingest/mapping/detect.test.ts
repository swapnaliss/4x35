// Column-role detection on the M2-01 and M2-02 fixtures and the M2-05 ones (AC 2). The M2-05 files in
// fixtures/ingest/mapping/ are synthetic: invented names and addresses, and the published example
// IBANs of ISO 13616 and national documentation (they pass the checksum and belong to no one).
import { readdirSync, readFileSync } from "node:fs";
import { inspectCsv, parseXlsx } from "@4x35/formats";
import { describe, expect, it } from "vitest";
import { aliasCount, matchHeader, normaliseHeader, TARGET_ROLES } from "./aliases.js";
import { extractionMap, storedMap, validateMap } from "./confirm.js";
import { columnKeys, detectColumns, isIban, SAMPLE_ROWS } from "./detect.js";

const FIXTURES = new URL("../../../../../../fixtures/ingest/", import.meta.url);
const bytesOf = (rel: string) => new Uint8Array(readFileSync(new URL(rel, FIXTURES)));

function csvTable(rel: string) {
  const r = inspectCsv(bytesOf(rel));
  if (!r.ok) throw new Error(`${rel} did not parse`);
  return { headers: r.table.headers, rows: r.table.rows.map((row) => row.cells) };
}

const rolesOf = (headers: readonly string[], rows: readonly (readonly string[])[]) =>
  Object.fromEntries(detectColumns(headers, rows).map((s) => [s.key, s.role]));

describe("detection on the M2-01 CSV fixtures", () => {
  const files = readdirSync(new URL("csv/", FIXTURES)).filter((f) => f.endsWith(".csv"));
  it("finds all eleven encodings and delimiters", () => {
    expect(files).toHaveLength(11);
  });
  for (const f of files) {
    it(`${f}: name, address lines 1 to 3, country`, () => {
      const t = csvTable(`csv/${f}`);
      expect(rolesOf(t.headers, t.rows)).toEqual({
        name: "name",
        address1: "addressLine1",
        address2: "addressLine2",
        address3: "addressLine3",
        country: "country",
      });
      expect(validateMap(detectColumns(t.headers, t.rows), t.headers.length)).toEqual({ ok: true });
    });
  }
});

describe("detection on the M2-02 XLSX fixtures", () => {
  it("two-sheet.xlsx (default sheet Suppliers): the postcode column is found, the rest ignored", () => {
    const r = parseXlsx(bytesOf("xlsx/two-sheet.xlsx"));
    if (!r.ok) throw new Error("two-sheet.xlsx");
    expect(r.sheets).toEqual(["Summary", "Suppliers"]);
    const s = detectColumns(
      r.table.headers,
      r.table.rows.map((row) => row.cells),
    );
    expect(s.map((x) => [x.key, x.role, x.reason])).toEqual([
      ["name", "name", "header"],
      ["address1", "addressLine1", "header"],
      ["address2", "addressLine2", "header"],
      ["postcode", "postcode", "header"],
      ["country", "country", "header"],
      ["supplier since", "ignore", "noMatch"],
      ["open items", "ignore", "noMatch"],
      ["notes", "ignore", "noMatch"],
      ["#9", "ignore", "noMatch"],
    ]);
  });

  it("numeric-postcodes.xlsx: zip code is the postcode, account no the account (not an IBAN)", () => {
    const r = parseXlsx(bytesOf("xlsx/numeric-postcodes.xlsx"));
    if (!r.ok) throw new Error("numeric-postcodes.xlsx");
    expect(
      rolesOf(
        r.table.headers,
        r.table.rows.map((row) => row.cells),
      ),
    ).toEqual({
      name: "name",
      address1: "addressLine1",
      "zip code": "postcode",
      country: "country",
      "account no": "account",
    });
  });
});

describe("detection on the M2-05 fixtures", () => {
  it("german-headers.csv: Firmenname, Straße, Hausnummer, PLZ, Ort, Bundesland, Land, IBAN", () => {
    const t = csvTable("mapping/german-headers.csv");
    const s = detectColumns(t.headers, t.rows);
    expect(s.map((x) => [x.key, x.role, x.confidence])).toEqual([
      ["Firmenname", "name", "high"],
      ["Straße", "street", "high"],
      ["Hausnummer", "buildingNumber", "high"],
      ["PLZ", "postcode", "high"],
      ["Ort", "town", "high"],
      ["Bundesland", "region", "high"],
      ["Land", "country", "high"],
      ["IBAN", "iban", "high"],
      ["Kundennummer", "ignore", "low"],
    ]);
    expect(s[7]?.reason).toBe("header");
    expect(extractionMap(storedMap(s, columnKeys(t.headers)))).toEqual({
      name: "Firmenname",
      address: ["Straße", "Hausnummer", "PLZ", "Ort", "Bundesland"],
      country: "Land",
      // M2-20: the IBAN column reaches `location.account` for linking (never an address line).
      iban: "IBAN",
    });
  });

  it("unnamed-address.csv: four blank-header columns become address lines 1 to 4 by position", () => {
    const t = csvTable("mapping/unnamed-address.csv");
    const s = detectColumns(t.headers, t.rows);
    expect(s.map((x) => [x.key, x.role, x.confidence, x.reason])).toEqual([
      ["Supplier", "name", "high", "header"],
      ["#2", "addressLine1", "low", "position"],
      ["#3", "addressLine2", "low", "position"],
      ["#4", "addressLine3", "low", "position"],
      ["#5", "addressLine4", "low", "position"],
      ["Country code", "country", "high", "header"],
    ]);
    expect(validateMap(s, t.headers.length)).toEqual({ ok: true });
  });
});

describe("signals", () => {
  it("headers in each of the seven languages", () => {
    const cases: [string, string][] = [
      ["Vendor Name", "name"],
      ["Lieferant", "name"],
      ["Raison sociale", "name"],
      ["Razón social", "name"],
      ["Bedrijfsnaam", "name"],
      ["Ragione sociale", "name"],
      ["取引先名", "name"],
      ["Postleitzahl", "postcode"],
      ["Code postal", "postcode"],
      ["Código postal", "postcode"],
      ["Postcode", "postcode"],
      ["CAP", "postcode"],
      ["郵便番号", "postcode"],
      ["Ville", "town"],
      ["Ciudad", "town"],
      ["Woonplaats", "town"],
      ["Città", "town"],
      ["市区町村", "town"],
      ["都道府県", "region"],
      ["Pays", "country"],
      ["País", "country"],
      ["Paese", "country"],
      ["国", "country"],
      ["Kontonummer", "account"],
      ["口座番号", "account"],
    ];
    for (const [header, role] of cases) {
      const m = matchHeader(header);
      expect(m?.kind === "role" ? m.role : m, header).toBe(role);
    }
    expect(matchHeader("Adresszeile 2")).toEqual({ kind: "line", line: 2 });
    expect(matchHeader("住所1")).toEqual({ kind: "line", line: 1 });
    expect(matchHeader("Dirección")).toEqual({ kind: "nextLine" });
    expect(matchHeader("address5")).toBeUndefined();
    expect(matchHeader("addressee")).toBeUndefined();
    expect(normaliseHeader("  Zip-Code ")).toBe("zipcode");
    expect(aliasCount()).toBeGreaterThan(200);
  });

  it("IBAN checksum and country-code shapes on headers the table does not list", () => {
    const headers = ["Partner", "Bank", "Cc"];
    const rows = [
      ["A", "DE89370400440532013000", "DE"],
      ["B", "GB82 WEST 1234 5698 7654 32", "fr"],
      ["C", "", "NL"],
      ["D", "FR1420041010050500013M02606", "XX"],
      ["E", "DE89370400440532013000", "AT"],
    ];
    const s = detectColumns(headers, rows);
    expect(s.map((x) => [x.role, x.reason])).toEqual([
      ["ignore", "noMatch"],
      ["iban", "ibanChecksum"],
      ["country", "countryCodes"],
    ]);
    expect(isIban("DE89370400440532013001")).toBe(false);
  });

  it("an address-line header without a number takes the next free line; a role is held once", () => {
    const s = detectColumns(
      ["Address", "Address", "address2", "Country", "Land"],
      [["a", "b", "c", "DE", "DE"]],
    );
    expect(s.map((x) => [x.key, x.role, x.reason])).toEqual([
      ["#1", "addressLine1", "header"],
      ["#2", "addressLine3", "header"],
      ["address2", "addressLine2", "header"],
      ["Country", "country", "header"],
      ["Land", "ignore", "taken"],
    ]);
  });

  it("reads only the first 50 rows", () => {
    const rows = Array.from({ length: SAMPLE_ROWS }, () => ["x"]);
    const more = [...rows, ...Array.from({ length: 30 }, () => ["DE"])];
    expect(detectColumns(["c"], more)).toEqual(detectColumns(["c"], rows));
  });

  it("every role of the closed list is a valid target", () => {
    expect(TARGET_ROLES).toContain("ignore");
    expect(new Set(TARGET_ROLES).size).toBe(14);
  });
});
