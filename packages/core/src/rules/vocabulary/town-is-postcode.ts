/**
 * `town-is-postcode`: `TwnNm` holds a town, not other address data: it has a letter and does not
 * equal `PstCd` (or, with `compareWith`, `StrtNm`).
 */
import { z } from "zod";
import { isBlank } from "../text.js";
import { defineCheck } from "./types.js";

const folded = (s: string) => s.normalize("NFC").replace(/\s+/gu, "").toLowerCase();

const REASON = { PstCd: "equals_postcode", StrtNm: "equals_street" } as const;

export const townIsPostcode = defineCheck({
  id: "town-is-postcode",
  messageKey: "rules.check.town_is_postcode",
  params: z.strictObject({
    /** Elements the town must not equal, in order; the default keeps the M2-06 behaviour. */
    compareWith: z
      .array(z.enum(["PstCd", "StrtNm"]))
      .min(1)
      .default(["PstCd"]),
  }),
  run: ({ address }, { compareWith }) => {
    const town = address.fields.TwnNm;
    if (town === undefined || isBlank(town)) return [];
    if (!/\p{L}/u.test(town))
      return [{ element: "TwnNm" as const, params: { reason: "no_letter" } }];
    const equal = compareWith.find((e) => {
      const v = address.fields[e];
      return v !== undefined && !isBlank(v) && folded(v) === folded(town);
    });
    return equal === undefined
      ? []
      : [{ element: "TwnNm" as const, params: { reason: REASON[equal] } }];
  },
});
