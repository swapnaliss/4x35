/** `required-elements`: every listed element has a value. */
import { z } from "zod";
import { has, mapElementSchema } from "./fields.js";
import { defineCheck } from "./types.js";

export const requiredElements = defineCheck({
  id: "required-elements",
  messageKey: "rules.check.required_elements",
  params: z.strictObject({ elements: z.array(mapElementSchema).min(1) }),
  run: ({ address }, { elements }) =>
    elements.filter((e) => !has(address, e)).map((element) => ({ element, params: { element } })),
});
