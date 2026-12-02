// M2-20: the account columns of a master list reach `location.account` for linking, exactly as
// read, and never an address line. Synthetic values.
import { describe, expect, it } from "vitest";
import { defaultColumnMap, extractRecords } from "./extract.js";

const table = {
  headers: ["id", "name", "account", "address1", "address2"],
  rows: [
    { index: 2, cells: ["r1", "Nils Harrowind", "3144342", "4-4-17 ARAKURA", "FUJIYOSHIDA"] },
    { index: 3, cells: ["r2", "Velmora", "DE44 5001 0517 5407 3249 31", "Ardenweg 14", ""] },
    { index: 4, cells: ["r3", "No Account Ltd", " ", "1 High St", ""] },
  ],
};

describe("extractRecords: account columns (M2-20)", () => {
  it("auto detection maps the `account` header and copies the cell as read", () => {
    const map = defaultColumnMap(table.headers);
    expect(map).toEqual({ name: "name", account: "account", address: ["address1", "address2"] });
    const out = extractRecords(table, map);
    expect(out.map((r) => r.location.account)).toEqual([
      { iban: null, other: "3144342" },
      { iban: null, other: "DE44 5001 0517 5407 3249 31" },
      { iban: null, other: null },
    ]);
    expect(out[0]?.originalLines).toEqual(["4-4-17 ARAKURA", "FUJIYOSHIDA"]);
  });

  it("no account column: no `account` key on the location", () => {
    const out = extractRecords(table, { name: "name", address: ["address1"] });
    expect(out[0]?.location).toEqual({ kind: "cell", sheet: null, row: 2, columns: ["address1"] });
  });
});
