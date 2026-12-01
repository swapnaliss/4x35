// The committed demo set (M2-24 AC 2–6): reproducible, 30 countries, readable by the M2-01/M2-02/
// M2-03/M2-04 readers, XSD-valid, link cases present, and free of contact or ID patterns.
import { readdirSync, readFileSync } from "node:fs";
import { inspectCsv, parseXlsx, readMt101, readPain001 } from "@4x35/formats";
import { describe, expect, it } from "vitest";
import { COUNTRY_ORDER, type GoldRow, generate } from "../src/generate.js";
import { validateFile } from "../src/validate-xsd.js";
import { FILES, writeDemoSet } from "../src/writers.js";

const DEMO = new URL("../../../data/demo/", import.meta.url);
const file = (name: string) => new Uint8Array(readFileSync(new URL(name, DEMO)));
const text = (name: string) => new TextDecoder().decode(file(name));
const gold: GoldRow[] = text("gold.jsonl")
  .trimEnd()
  .split("\n")
  .map((l) => JSON.parse(l) as GoldRow);

describe("data/demo (seed 4035, 500 rows)", { timeout: 120_000 }, () => {
  it("AC 2: a fresh run with seed 4035 reproduces every file byte for byte", () => {
    const fresh = writeDemoSet(generate(4035, 500));
    expect(readdirSync(DEMO).sort()).toEqual([...FILES].sort());
    for (const name of FILES)
      expect(
        Buffer.compare(Buffer.from(fresh.get(name) ?? []), Buffer.from(file(name))),
        name,
      ).toBe(0);
  });

  it("AC 3: exactly 30 countries with n >= 10 each, and the README lists n per country", () => {
    const n = new Map<string, number>();
    for (const r of gold) n.set(r.country, (n.get(r.country) ?? 0) + 1);
    expect([...n.keys()].sort()).toEqual([...COUNTRY_ORDER].sort());
    expect(n.size).toBe(30);
    const readme = text("README.md");
    for (const [cc, count] of n) {
      expect(count).toBeGreaterThanOrEqual(10);
      expect(readme).toContain(`| ${cc} | ${count} |`);
    }
    expect(readme).toContain("Every record in this directory is synthetic");
  });

  it("AC 5: 500 gold rows with at least 5 ambiguous and 5 unmatched (none) parties", () => {
    expect(gold).toHaveLength(500);
    expect(new Set(gold.map((r) => r.id)).size).toBe(500);
    const status = (s: string) => gold.filter((r) => r.link.status === s).length;
    expect(status("ambiguous")).toBeGreaterThanOrEqual(5);
    expect(status("none")).toBeGreaterThanOrEqual(5);
    expect(status("matched") + status("ambiguous") + status("none")).toBe(500);
  });

  it("AC 5: the payment file produces exactly the expected link statuses (account + normalised name)", () => {
    const pain = readPain001(file("payroll.pain.001.001.09.xml"));
    if (!pain.ok) throw new Error("pain.001 unreadable");
    const xml = text("payroll.pain.001.001.09.xml");
    // Account per creditor, in document order (IBAN or Othr/Id after each Cdtr).
    const accounts = [
      ...xml.matchAll(/<CdtrAcct>\s*<Id>\s*(?:<IBAN>([^<]+)<\/IBAN>|<Othr>\s*<Id>([^<]+)<\/Id>)/g),
    ].map((m) => m[1] ?? m[2] ?? "");
    const e2e = [...xml.matchAll(/<EndToEndId>([^<]+)<\/EndToEndId>/g)].map((m) => m[1] ?? "");
    const names = [...xml.matchAll(/<Cdtr>\s*<Nm>([^<]+)<\/Nm>/g)].map((m) =>
      (m[1] ?? "").replace(/&amp;/g, "&"),
    );
    expect(accounts).toHaveLength(e2e.length);
    expect(names).toHaveLength(e2e.length);
    const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
    for (let i = 0; i < e2e.length; i++) {
      const hits = gold.filter(
        (r) => r.account === accounts[i] && norm(r.name) === norm(names[i] ?? ""),
      );
      const got = hits.length === 1 ? "matched" : hits.length > 1 ? "ambiguous" : "none";
      const expected = gold.filter((r) => r.link.endToEndId === e2e[i]).map((r) => r.link.status);
      expect(expected.length).toBeGreaterThan(0);
      for (const s of expected) expect(got, e2e[i]).toBe(s);
    }
  });

  it("AC 4: both pain.001 files pass XSD validation with xmllint-wasm", async () => {
    for (const v of ["09", "03"]) {
      const r = await validateFile(new URL(`payroll.pain.001.001.${v}.xml`, DEMO).pathname);
      expect(r.messages).toEqual([]);
      expect(r.ok).toBe(true);
    }
  });

  it("AC 4: the CSVs load through the M2-01 reader with the expected format", () => {
    const utf8 = inspectCsv(file("contractors.csv"));
    if (!utf8.ok) throw new Error(JSON.stringify(utf8.findings));
    expect(utf8.format).toMatchObject({
      encoding: "utf-8",
      bom: true,
      delimiter: ";",
      eol: "\r\n",
    });
    expect(utf8.table.rows).toHaveLength(500);
    expect(utf8.table.rows[0]?.cells[1]).toBe(gold[0]?.name);
    const latin = inspectCsv(file("contractors-win1252.csv"));
    if (!latin.ok) throw new Error(JSON.stringify(latin.findings));
    // Without bytes in 0x80-0x9F the reader cannot tell windows-1252 from ISO-8859-1; both decode
    // these bytes identically, which the name comparison below proves.
    expect(["windows-1252", "iso-8859-1"]).toContain(latin.format.encoding);
    expect(latin.format).toMatchObject({ bom: false, delimiter: ";", eol: "\r\n" });
    const ids = latin.table.rows.map((r) => r.cells[0]);
    const byId = new Map(gold.map((g) => [g.id, g]));
    for (const r of latin.table.rows) expect(r.cells[1]).toBe(byId.get(r.cells[0] ?? "")?.name);
    expect(ids.length).toBeGreaterThan(400);
  });

  it("AC 4: the workbook loads through the M2-02 reader with every row and text cells", () => {
    const r = parseXlsx(file("contractors.xlsx"));
    if (!r.ok) throw new Error(JSON.stringify(r.findings));
    expect(r.table.headers).toEqual([
      "id",
      "name",
      "account",
      "address1",
      "address2",
      "address3",
      "address4",
    ]);
    expect(r.table.rows).toHaveLength(500);
    for (const [i, row] of r.table.rows.entries()) {
      const g = gold[i];
      expect(row.cells[2]).toBe(g?.account);
      expect(row.cells.slice(3).filter((c) => c !== "")).toEqual(g?.lines);
    }
  });

  it("the MT101 file reads through the M2-04 reader, one creditor per included payment", () => {
    const r = readMt101(file("payroll.mt101.txt"));
    if (!r.ok) throw new Error(JSON.stringify(r.findings));
    const creditors = r.parties.filter((p) => p.partyRole === "creditor");
    expect(text("README.md")).toContain(`Payments in \`payroll.mt101.txt\`: ${creditors.length} `);
    expect(creditors.length).toBeGreaterThan(100);
  });

  it("AC 6: no e-mail address, phone number or national ID pattern anywhere in data/demo", () => {
    const xlsx = parseXlsx(file("contractors.xlsx"));
    const cells = xlsx.ok ? xlsx.table.rows.flatMap((r) => r.cells).join("\n") : "";
    const corpus = [
      ...FILES.filter((f) => f !== "contractors.xlsx").map((f) =>
        f === "contractors-win1252.csv" ? new TextDecoder("windows-1252").decode(file(f)) : text(f),
      ),
      cells,
    ].join("\n");
    const patterns: Record<string, RegExp> = {
      email: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
      phoneIntl: /\+\d{1,3}[\s.-]?\(?\d{1,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}/,
      phoneNanp: /\(\d{3}\)\s?\d{3}-\d{4}|\b\d{3}-\d{3}-\d{4}\b/,
      phoneLabel: /\b(tel|phone|fax|mobile|mob)\b\.?\s*:?\s*\d/i,
      usSsn: /\b\d{3}-\d{2}-\d{4}\b/,
      ukNino: /\b[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/,
      inAadhaar: /\b\d{4}\s\d{4}\s\d{4}\b/,
      inPan: /\b[A-Z]{5}\d{4}[A-Z]\b/,
    };
    const found = Object.entries(patterns).flatMap(([k, re]) => {
      const m = re.exec(corpus);
      return m ? [`${k}: ${m[0]}`] : [];
    });
    expect(found).toEqual([]);
  });
});
