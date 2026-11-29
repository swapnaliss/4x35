/** `country-code-valid`: `Ctry` is an ISO 3166-1 alpha-2 code (or one the pack adds in `extra`). */
import { z } from "zod";
import { ISO_3166_ALPHA2 } from "../country-codes.js";
import { isBlank } from "../text.js";
import { defineCheck } from "./types.js";

export const countryCodeValid = defineCheck({
  id: "country-code-valid",
  messageKey: "rules.check.country_code_valid",
  params: z.strictObject({ extra: z.array(z.string().regex(/^[A-Z]{2}$/)).optional() }),
  run: ({ address }, { extra }) => {
    const value = address.fields.Ctry;
    if (value === undefined || isBlank(value)) return [];
    const ok = ISO_3166_ALPHA2.has(value) || (extra ?? []).includes(value);
    return ok ? [] : [{ element: "Ctry" as const, params: { value } }];
  },
});
