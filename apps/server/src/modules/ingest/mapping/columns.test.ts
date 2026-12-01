// The parse jobs' side of a confirmed map (M2-05): which batches a job runs on, and which columns
// it reads (by column key for a confirmed map, M1-07 header names otherwise).
import { describe, expect, it } from "vitest";
import { columnsFor, parseEntry, sheetOf } from "./columns.js";
import { mappingState, storedMap, validateMap } from "./confirm.js";
import { columnKeys } from "./detect.js";

const table = {
  headers: ["Supplier", "", "", "Country code", "name", "address1"],
  rows: [{ index: 2, cells: ["A Ltd", "1 Road", "Town", "GB", "x", "y"] }],
};

describe("parse entry", () => {
  it("runs on an uploaded batch with no mapping awaited, or a parsing batch with a confirmed map", () => {
    expect(parseEntry("uploaded", null)).toBe("start");
    expect(parseEntry("uploaded", { name: "name" })).toBe("start");
    expect(parseEntry("uploaded", { "@mapping": "pending" })).toBe("skip");
    expect(parseEntry("parsing", { "@mapping": "confirmed", country: "c" })).toBe("continue");
    expect(parseEntry("parsing", null)).toBe("skip");
    expect(parseEntry("parsed", { "@mapping": "confirmed" })).toBe("skip");
    expect(parseEntry(undefined, null)).toBe("skip");
  });

  it("mapping state of each stored shape", () => {
    expect(mappingState(null)).toBe("auto");
    expect(mappingState({ name: "name", address1: "address1" })).toBe("auto");
    expect(mappingState({ "@mapping": "pending" })).toBe("pending");
    expect(mappingState({ "@mapping": "confirmed" })).toBe("confirmed");
  });
});

describe("columns a parse reads", () => {
  it("a confirmed map reads by column key, blank headers included", () => {
    const keys = columnKeys(table.headers);
    expect(keys).toEqual(["Supplier", "#2", "#3", "Country code", "name", "address1"]);
    const assignments = [
      { column: 0, role: "name" as const },
      { column: 1, role: "addressLine1" as const },
      { column: 2, role: "town" as const },
      { column: 3, role: "country" as const },
    ];
    expect(validateMap(assignments, keys.length)).toEqual({ ok: true });
    const map = storedMap(assignments, keys, "Sheet 1");
    const r = columnsFor(map, table);
    expect(r.source.headers).toEqual(keys);
    expect(r.cols).toEqual({ name: "Supplier", address: ["#2", "#3"], country: "Country code" });
    expect(r.readable).toBe(true);
    expect(r.stored).toEqual(map);
    expect(sheetOf(map)).toBe("Sheet 1");
  });

  it("without a confirmed map: M1-07's header names, stored in that shape", () => {
    const r = columnsFor(null, table);
    expect(r.source).toBe(table);
    expect(r.cols).toEqual({ name: "name", address: ["address1"] });
    expect(r.stored).toEqual({ name: "name", address1: "address1" });
    expect(sheetOf({ "@mapping": "pending" })).toBeUndefined();
  });

  it("a confirmed map with only the country is readable; M1-07's needs an address column", () => {
    expect(columnsFor({ "@mapping": "confirmed", country: "Country code" }, table).readable).toBe(
      true,
    );
    expect(columnsFor(null, { headers: ["name", "country"], rows: [] }).readable).toBe(false);
  });
});
