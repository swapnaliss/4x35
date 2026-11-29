/**
 * `country-in-town`: `TwnNm` does not carry the country: its code (exact case) or one of the
 * pack-supplied names for that code.
 */
import { z } from "zod";
import { containsValue, isBlank } from "../text.js";
import { defineCheck } from "./types.js";

export const countryInTown = defineCheck({
  id: "country-in-town",
  messageKey: "rules.check.country_in_town",
  params: z.strictObject({
    names: z.record(z.string().regex(/^[A-Z]{2}$/), z.array(z.string().min(1))).optional(),
  }),
  run: ({ address }, { names }) => {
    const town = address.fields.TwnNm;
    const ctry = address.fields.Ctry;
    if (town === undefined || ctry === undefined || isBlank(town) || isBlank(ctry)) return [];
    const code = ctry.trim();
    const hit = [code, ...(names?.[code] ?? [])].some((n) => containsValue(town, n));
    return hit ? [{ element: "TwnNm" as const, params: { country: code } }] : [];
  },
});
