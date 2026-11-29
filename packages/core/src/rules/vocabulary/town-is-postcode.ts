/** `town-is-postcode`: `TwnNm` is not a postcode: it has a letter and does not equal `PstCd`. */
import { z } from "zod";
import { isBlank } from "../text.js";
import { defineCheck } from "./types.js";

const folded = (s: string) => s.normalize("NFC").replace(/\s+/gu, "").toLowerCase();

export const townIsPostcode = defineCheck({
  id: "town-is-postcode",
  messageKey: "rules.check.town_is_postcode",
  params: z.strictObject({}),
  run: ({ address }) => {
    const town = address.fields.TwnNm;
    if (town === undefined || isBlank(town)) return [];
    const pc = address.fields.PstCd;
    const noLetter = !/\p{L}/u.test(town);
    const equalsPostcode = pc !== undefined && !isBlank(pc) && folded(pc) === folded(town);
    if (!noLetter && !equalsPostcode) return [];
    return [
      { element: "TwnNm" as const, params: { reason: noLetter ? "no_letter" : "equals_postcode" } },
    ];
  },
});
