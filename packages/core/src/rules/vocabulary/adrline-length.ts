/** `adrline-length`: every `AdrLine` is at most `max` code points (never truncated: a finding). */
import { z } from "zod";
import { valueLength } from "../../elements.js";
import { presentLines } from "./fields.js";
import { defineCheck } from "./types.js";

export const adrLineLength = defineCheck({
  id: "adrline-length",
  messageKey: "rules.check.adrline_length",
  params: z.strictObject({ max: z.int().min(1).max(70) }),
  run: ({ address }, { max }) =>
    presentLines(address)
      .filter((l) => valueLength(l.value) > max)
      .map((l) => ({
        element: "AdrLine" as const,
        params: { line: l.line, length: valueLength(l.value), max },
      })),
});
