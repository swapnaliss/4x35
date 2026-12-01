/**
 * `building-number-in-street`: when `BldgNb` is empty, the street name or an address line still holds
 * a building number (Deutsche Bank asks for it in its own element). A building number is a token of 1
 * to 4 digits, optionally followed by one letter, or by `-` or `/` and 1 to 4 more digits with an
 * optional letter (`52a`, `12-14`, `7/2`), that is not a token of the `PstCd` value. One finding for `StrtNm`,
 * one per address line.
 */
import { z } from "zod";
import { isBlank, tokens } from "../text.js";
import { presentLines } from "./fields.js";
import { defineCheck } from "./types.js";

const NUMBER = /^\d{1,4}(?:[a-z]|[-/]\d{1,4}[a-z]?)?$/i;

/** Whether `value` has a building-number token other than the postcode. */
export function holdsBuildingNumber(value: string, postcode: string | undefined): boolean {
  const pc = new Set(postcode === undefined ? [] : tokens(postcode));
  return tokens(value).some((t) => NUMBER.test(t) && !pc.has(t));
}

export const buildingNumberInStreet = defineCheck({
  id: "building-number-in-street",
  messageKey: "rules.check.building_number_in_street",
  params: z.strictObject({
    elements: z
      .array(z.enum(["StrtNm", "AdrLine"]))
      .min(1)
      .default(["StrtNm", "AdrLine"]),
  }),
  run: ({ address }, { elements }) => {
    if (!isBlank(address.fields.BldgNb)) return [];
    const pc = address.fields.PstCd;
    const out: Array<{
      element: "StrtNm" | "AdrLine";
      params: Record<string, string | number>;
    }> = [];
    const street = address.fields.StrtNm;
    if (elements.includes("StrtNm") && street !== undefined && holdsBuildingNumber(street, pc)) {
      out.push({ element: "StrtNm", params: { element: "StrtNm" } });
    }
    if (elements.includes("AdrLine")) {
      for (const l of presentLines(address)) {
        if (holdsBuildingNumber(l.value, pc)) {
          out.push({ element: "AdrLine", params: { element: "AdrLine", line: l.line } });
        }
      }
    }
    return out;
  },
});
