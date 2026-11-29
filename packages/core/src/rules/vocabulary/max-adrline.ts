/** `max-adrline`: at most `max` non-blank `AdrLine`. */
import { z } from "zod";
import { presentLines } from "./fields.js";
import { defineCheck } from "./types.js";

export const maxAdrLine = defineCheck({
  id: "max-adrline",
  messageKey: "rules.check.max_adrline",
  params: z.strictObject({ max: z.int().min(0).max(7) }),
  run: ({ address }, { max }) => {
    const count = presentLines(address).length;
    return count > max ? [{ element: "AdrLine" as const, params: { count, max } }] : [];
  },
});
