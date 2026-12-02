/**
 * `placeholder-value`: no value is a placeholder: blank (whitespace only), without any letter or
 * digit, or one of the pack's listed placeholders (compared without case or surrounding space).
 * With `listedOnly`, only the listed placeholders are flagged, so a pack can give each list its own
 * rule and source while one rule alone reports blank and punctuation-only values (BL-01 7301083196).
 */
import { z } from "zod";
import { STRUCTURED_ELEMENTS } from "../element-map.js";
import { mapElementSchema } from "./fields.js";
import { defineCheck, type Violation } from "./types.js";

const folded = (s: string) => s.normalize("NFC").replace(/\s+/gu, " ").trim().toLowerCase();

export const placeholderValue = defineCheck({
  id: "placeholder-value",
  messageKey: "rules.check.placeholder_value",
  params: z.strictObject({
    values: z.array(z.string().min(1)).min(1),
    /** Elements not scanned, e.g. `Ctry`, where `NA` is Namibia and `country-code-valid` applies. */
    exclude: z.array(mapElementSchema).optional(),
    /** Flag listed values only: no `blank` or `no_letter_or_digit` finding from this rule. */
    listedOnly: z.boolean().optional(),
  }),
  run: ({ address }, { values, exclude, listedOnly }) => {
    const listed = new Set(values.map(folded));
    const skip = new Set(exclude ?? []);
    const reason = (v: string): string | undefined => {
      if (listedOnly !== true) {
        if (v.trim().length === 0) return "blank";
        if (!/[\p{L}\p{N}]/u.test(v)) return "no_letter_or_digit";
      }
      return listed.has(folded(v)) ? "listed" : undefined;
    };
    const out: Violation[] = [];
    for (const element of STRUCTURED_ELEMENTS) {
      if (skip.has(element)) continue;
      const v = address.fields[element];
      const r = v === undefined || v === "" ? undefined : reason(v);
      if (r) out.push({ element, params: { element, reason: r } });
    }
    address.adrLine.forEach((v, i) => {
      const r = v === "" || skip.has("AdrLine") ? undefined : reason(v);
      if (r)
        out.push({ element: "AdrLine", params: { element: "AdrLine", line: i + 1, reason: r } });
    });
    return out;
  },
});
