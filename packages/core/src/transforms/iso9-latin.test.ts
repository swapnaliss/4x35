// iso9-cyrillic@1 and latin-ascii@1 (M2-10): examples. The properties are in *.property.test.ts.
import { describe, expect, it } from "vitest";
import { decodeIso9, encodeIso9, ISO9_LETTERS } from "./iso9-cyrillic.js";
import { latinAscii } from "./latin-ascii.js";

describe("iso9-cyrillic", () => {
  it.each([
    ["Москва", "Moskva"],
    ["Щёлково", "Ŝëlkovo"],
    ["Жуковский", "Žukovskij"],
    ["Київ", "Kiïv"],
    ["Ґанок", "G̀anok"],
    ["Београд", "Beograd"],
    ["Љубљана", "L̂ubl̂ana"],
    ["Ниш, Јагодина", "Niš, J̌agodina"],
    ["Подъезд", "Podʺezd"],
    ["Бряст 12", "Brâst 12"],
  ])("%s -> %s", (cyr, lat) => {
    expect(encodeIso9(cyr)).toBe(lat.normalize("NFC"));
    expect(encodeIso9(cyr).normalize("NFC")).toBe(encodeIso9(cyr));
  });
  it("maps each table letter to a distinct Latin form (except the case-less signs)", () => {
    const targets = ISO9_LETTERS.filter((c) => !"ЪЬ".includes(c)).map((c) => encodeIso9(c));
    expect(new Set(targets).size).toBe(targets.length);
  });
  it("leaves other characters alone: Latin, digits, CJK and non-Slavic Cyrillic", () => {
    expect(encodeIso9("Tokyo 1-2 東京")).toBe("Tokyo 1-2 東京");
    expect(encodeIso9("Әлем")).toBe("Әlem");
  });
  it("decodes ALL-CAPS signs to upper case and Title-case signs to lower case", () => {
    expect(decodeIso9(encodeIso9("ПОДЪЕЗД"))).toBe("ПОДЪЕЗД");
    expect(decodeIso9(encodeIso9("Подъезд"))).toBe("Подъезд");
    expect(decodeIso9(encodeIso9("ПЛОЩАДЬ"))).toBe("ПЛОЩАДЬ");
    expect(decodeIso9(encodeIso9("Площадь"))).toBe("Площадь");
  });
});

describe("latin-ascii", () => {
  it.each([
    ["München", "Munchen"],
    ["Straße", "Strasse"],
    ["Øvre Ål", "Ovre Al"],
    ["Łódź", "Lodz"],
    ["Ðakovo Đakovo", "Dakovo Dakovo"],
    ["Þórshöfn", "THorshofn"],
    ["Ŝëlkovo", "Selkovo"],
    ["G̀anok", "Ganok"],
    ["L̂ubl̂ana", "Lublana"],
    ["Podʺezd", 'Pod"ezd'],
    ["“Quoted” – dash…", '"Quoted" - dash...'],
    ["A B", "A B"],
  ])("%s -> %s", (from, to) => {
    expect(latinAscii(from)).toBe(to);
  });
  it("leaves scripts without a Latin-ASCII form unchanged", () => {
    for (const s of ["東京都", "मुंबई", "دبي", "Москва"]) expect(latinAscii(s)).toBe(s);
  });
});
