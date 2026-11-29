/** `charset`: every value uses only the characters of the pack's (or the rule's) character set. */
import { z } from "zod";
import { CHARSET_IDS, charactersOutside } from "../charsets.js";
import type { MapElement } from "../element-map.js";
import { presentFields, presentLines } from "./fields.js";
import { defineCheck, type Violation } from "./types.js";

export const charset = defineCheck({
  id: "charset",
  messageKey: "rules.check.charset",
  params: z.strictObject({ charset: z.enum(CHARSET_IDS).optional() }),
  run: ({ address, packCharset }, params) => {
    const set = params.charset ?? packCharset;
    const values: Array<{ element: MapElement; line: number; value: string }> = [
      ...presentFields(address).map((f) => ({ element: f.element, line: 0, value: f.value })),
      ...presentLines(address).map((l) => ({
        element: "AdrLine" as const,
        line: l.line,
        value: l.value,
      })),
    ];
    return values.flatMap(({ element, line, value }): Violation[] => {
      const characters = charactersOutside(value, set);
      if (characters.length === 0) return [];
      const params: Record<string, string | number> = {
        element,
        charset: set,
        characters: characters.join(""),
      };
      if (line > 0) params.line = line;
      return [{ element, params }];
    });
  },
});
