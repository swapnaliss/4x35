/**
 * Upload guard (M1-08 AC 1, `.kiro/specs/security-baseline/`). Every hostile fixture is generated
 * here, in the test, from synthetic bytes: an 11 MB file, a real deflate ZIP bomb, a ZIP with 1,001
 * entries, a ZIP entry `../x`, XML with `<!DOCTYPE` and with `<!ENTITY`, and a `.csv` name carrying
 * XLSX bytes. A minimal valid XLSX container and every format's plain sample pass.
 */
import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  checkZip,
  GUARD_LIMITS,
  guardUpload,
  kindFromFileName,
  MAX_DATA_ROWS,
  sniffKind,
  unsafeZipPath,
} from "../src/index.js";

const enc = new TextEncoder();

interface Entry {
  readonly name: string;
  readonly data: Uint8Array;
  /** Deflate the data (method 8); otherwise store it (method 0). */
  readonly deflate?: boolean;
}

/** A real ZIP archive (local headers, data, central directory, EOCD), as XLSX writers produce. */
function zip(entries: readonly Entry[]): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "latin1");
    const body = e.deflate ? deflateRawSync(e.data) : Buffer.from(e.data);
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(e.deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(e.deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, eocd]));
}

const XLSX_PARTS: readonly Entry[] = [
  { name: "[Content_Types].xml", data: enc.encode('<?xml version="1.0"?><Types/>'), deflate: true },
  { name: "xl/workbook.xml", data: enc.encode('<?xml version="1.0"?><workbook/>'), deflate: true },
  {
    name: "xl/worksheets/sheet1.xml",
    data: enc.encode('<?xml version="1.0"?><worksheet><sheetData/></worksheet>'),
    deflate: true,
  },
];

const CSV = enc.encode("name,address1,country\nExample Supplier,1 Sample Road,DE\n");
const PAIN = enc.encode(
  '<?xml version="1.0" encoding="UTF-8"?>\n<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09"><CstmrCdtTrfInitn/></Document>',
);
const MT101 = enc.encode("{1:F01SYNTHXXXAXXX0000000000}{2:I101SYNTHXXXXXXXN}{4:\r\n:20:REF\r\n-}");

describe("guard: size (AC 1)", () => {
  it("rejects an 11 MB file and accepts exactly 10 MB", () => {
    const big = new Uint8Array(11 * 1024 * 1024).fill(0x61);
    expect(guardUpload(big, "csv")).toEqual({ ok: false, code: "upload.too_large" });
    const max = new Uint8Array(GUARD_LIMITS.maxBytes).fill(0x61);
    expect(guardUpload(max, "csv")).toEqual({ ok: true, kind: "csv" });
  });

  it("rejects an empty file", () => {
    expect(guardUpload(new Uint8Array(0), "csv")).toEqual({ ok: false, code: "upload.empty" });
  });
});

describe("guard: format sniffed from content, matched to the declared kind (AC 1)", () => {
  it("sniffs each kind from its bytes", () => {
    expect(sniffKind(CSV)).toBe("csv");
    expect(sniffKind(zip(XLSX_PARTS))).toBe("xlsx");
    expect(sniffKind(PAIN)).toBe("pain001");
    expect(sniffKind(enc.encode('  \n<Document xmlns="x"/>'))).toBe("pain001");
    expect(sniffKind(MT101)).toBe("mt101");
    expect(sniffKind(new Uint8Array([0xef, 0xbb, 0xbf, ...CSV]))).toBe("csv");
    expect(sniffKind(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0, 1]))).toBeUndefined();
  });

  it("rejects a `.csv` name with XLSX bytes", () => {
    const declared = kindFromFileName("suppliers.csv");
    expect(declared).toBe("csv");
    expect(guardUpload(zip(XLSX_PARTS), declared ?? "csv")).toEqual({
      ok: false,
      code: "upload.kind_mismatch",
    });
  });

  it("rejects XML declared as CSV and CSV declared as XLSX", () => {
    expect(guardUpload(PAIN, "csv")).toEqual({ ok: false, code: "upload.kind_mismatch" });
    expect(guardUpload(CSV, "xlsx")).toEqual({ ok: false, code: "upload.kind_mismatch" });
  });

  it("rejects binary content (NUL bytes) as an unknown format", () => {
    expect(guardUpload(new Uint8Array([0x61, 0, 0x62]), "csv")).toEqual({
      ok: false,
      code: "upload.unknown_format",
    });
  });

  it("accepts a UTF-16 CSV with its BOM (NUL bytes are its code units)", () => {
    const utf16 = new Uint8Array([0xff, 0xfe, ...Buffer.from("a,b\n1,2\n", "utf16le")]);
    expect(guardUpload(utf16, "csv")).toEqual({ ok: true, kind: "csv" });
  });

  it("maps file name extensions", () => {
    expect(kindFromFileName("a.XLSX")).toBe("xlsx");
    expect(kindFromFileName("a.xml")).toBe("pain001");
    expect(kindFromFileName("a.fin")).toBe("mt101");
    expect(kindFromFileName("a.exe")).toBeUndefined();
    expect(kindFromFileName(undefined)).toBeUndefined();
  });

  it("accepts each plain sample as its own kind", () => {
    expect(guardUpload(CSV, "csv")).toEqual({ ok: true, kind: "csv" });
    expect(guardUpload(zip(XLSX_PARTS), "xlsx")).toEqual({ ok: true, kind: "xlsx" });
    expect(guardUpload(PAIN, "pain001")).toEqual({ ok: true, kind: "pain001" });
    expect(guardUpload(MT101, "mt101")).toEqual({ ok: true, kind: "mt101" });
  });
});

describe("guard: XML DTD and entities (AC 1)", () => {
  it("rejects XML with <!DOCTYPE", () => {
    const xml = enc.encode(
      '<?xml version="1.0"?>\n<!DOCTYPE Document [<!ELEMENT Document ANY>]>\n<Document/>',
    );
    expect(guardUpload(xml, "pain001")).toEqual({ ok: false, code: "xml.doctype" });
  });

  it("rejects XML with <!ENTITY (no DOCTYPE keyword in front)", () => {
    const xml = enc.encode(
      '<?xml version="1.0"?>\n<!ENTITY xxe SYSTEM "file:///etc/passwd">\n<Document/>',
    );
    expect(guardUpload(xml, "pain001")).toEqual({ ok: false, code: "xml.entity" });
  });

  it("rejects a lower-case <!doctype and a UTF-16 DOCTYPE", () => {
    expect(
      guardUpload(enc.encode("<?xml version='1.0'?><!doctype x><Document/>"), "pain001"),
    ).toEqual({
      ok: false,
      code: "xml.doctype",
    });
    const utf16 = new Uint8Array([
      0xff,
      0xfe,
      ...Buffer.from('<?xml version="1.0"?><!DOCTYPE d><Document/>', "utf16le"),
    ]);
    expect(guardUpload(utf16, "pain001")).toEqual({ ok: false, code: "xml.doctype" });
  });
});

describe("guard: ZIP checks from the central directory (AC 1)", () => {
  it("rejects a ZIP bomb (ratio > 100:1)", () => {
    const bomb = zip([
      ...XLSX_PARTS,
      { name: "xl/sharedStrings.xml", data: new Uint8Array(20 * 1024 * 1024), deflate: true },
    ]);
    expect(bomb.byteLength).toBeLessThan(GUARD_LIMITS.maxBytes);
    expect(guardUpload(bomb, "xlsx")).toEqual({ ok: false, code: "zip.ratio" });
  });

  it("rejects more than 100 MB uncompressed in total", () => {
    const huge = zip([
      ...XLSX_PARTS,
      { name: "xl/media/a.bin", data: new Uint8Array(101 * 1024 * 1024), deflate: true },
    ]);
    expect(guardUpload(huge, "xlsx")).toEqual({ ok: false, code: "zip.too_large_uncompressed" });
  });

  it("rejects a ZIP with 1,001 entries and accepts 1,000", () => {
    const many = (n: number) =>
      zip([
        ...XLSX_PARTS,
        ...Array.from({ length: n - XLSX_PARTS.length }, (_, i) => ({
          name: `xl/media/${i}.txt`,
          data: enc.encode(`synthetic ${i}`),
        })),
      ]);
    expect(guardUpload(many(1_001), "xlsx")).toEqual({ ok: false, code: "zip.too_many_entries" });
    expect(guardUpload(many(1_000), "xlsx")).toEqual({ ok: true, kind: "xlsx" });
  });

  it("rejects a ZIP entry `../x`, an absolute path and a drive letter", () => {
    for (const name of ["../x", "xl/../../x", "/etc/x", "\\x", "C:\\x", "xl\\..\\x"]) {
      expect(unsafeZipPath(name), name).toBe(true);
      expect(guardUpload(zip([...XLSX_PARTS, { name, data: enc.encode("x") }]), "xlsx")).toEqual({
        ok: false,
        code: "zip.unsafe_path",
      });
    }
    expect(unsafeZipPath("xl/..x/a")).toBe(false);
  });

  it("rejects a ZIP that is not a workbook, and a truncated directory", () => {
    const doc = zip([{ name: "word/document.xml", data: enc.encode("<w/>") }]);
    expect(checkZip(doc)).toBe("zip.not_xlsx");
    const good = zip(XLSX_PARTS);
    expect(guardUpload(good.slice(0, good.length - 10), "xlsx")).toEqual({
      ok: false,
      code: "zip.malformed",
    });
  });
});

describe("guard: row limit constant", () => {
  it("is 20,000 data rows", () => {
    expect(MAX_DATA_ROWS).toBe(20_000);
  });
});
