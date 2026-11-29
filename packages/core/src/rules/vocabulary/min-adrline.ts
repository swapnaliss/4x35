/** `min-adrline`: at least `min` non-blank `AdrLine`. */
import { z } from "zod";
import { presentLines } from "./fields.js";
import { defineCheck } from "./types.js";

export const minAdrLine = defineCheck({
  id: "min-adrline",
  messageKey: "rules.check.min_adrline",
  params: z.strictObject({ min: z.int().min(1).max(7) }),
  run: ({ address }, { min }) => {
    const count = presentLines(address).length;
    return count < min ? [{ element: "AdrLine" as const, params: { count, min } }] : [];
  },
});
