/**
 * `max-length`: every value fits its element's maximum in the message version, or a stricter
 * pack limit. Over-length is a finding; nothing is shortened.
 */
import { z } from "zod";
import { valueLength } from "../../elements.js";
import { maxLengthIn } from "../element-map.js";
import { presentFields, presentLines, structuredElementSchema } from "./fields.js";
import { defineCheck, type Violation } from "./types.js";

export const maxLength = defineCheck({
  id: "max-length",
  messageKey: "rules.check.max_length",
  params: z.strictObject({
    limits: z.partialRecord(structuredElementSchema, z.int().min(1)).optional(),
  }),
  run: ({ address, version }, { limits }) => {
    const out: Violation[] = [];
    for (const { element, value } of presentFields(address)) {
      const bounds = [maxLengthIn(version, element), limits?.[element]].filter(
        (n): n is number => n !== undefined,
      );
      if (bounds.length === 0) continue;
      const max = Math.min(...bounds);
      const length = valueLength(value);
      if (length > max) out.push({ element, params: { element, length, max } });
    }
    const lineMax = maxLengthIn(version, "AdrLine") ?? 70;
    for (const l of presentLines(address)) {
      const length = valueLength(l.value);
      if (length > lineMax)
        out.push({
          element: "AdrLine",
          params: { element: "AdrLine", line: l.line, length, max: lineMax },
        });
    }
    return out;
  },
});
