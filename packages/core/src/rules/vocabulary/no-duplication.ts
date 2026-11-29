/** `no-duplication`: no `AdrLine` repeats a structured value (hybrid form, PROJECT.md §1). */
import { z } from "zod";
import { containsValue } from "../text.js";
import { presentFields, presentLines } from "./fields.js";
import { defineCheck } from "./types.js";

export const noDuplication = defineCheck({
  id: "no-duplication",
  messageKey: "rules.check.no_duplication",
  params: z.strictObject({}),
  run: ({ address }) => {
    const fields = presentFields(address);
    return presentLines(address).flatMap((l) =>
      fields
        .filter((f) => containsValue(l.value, f.value))
        .map((f) => ({
          element: "AdrLine" as const,
          params: { line: l.line, duplicates: f.element },
        })),
    );
  },
});
