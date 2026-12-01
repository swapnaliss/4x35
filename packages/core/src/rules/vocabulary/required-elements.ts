/**
 * `required-elements`: every listed element has a value. With `ifAddressPresent`, an address with
 * no structured value and no address line yields nothing: the address is optional, but when one is
 * given it must carry the listed elements.
 */
import { z } from "zod";
import { type MapElement, STRUCTURED_ELEMENTS } from "../element-map.js";
import { has, mapElementSchema } from "./fields.js";
import { defineCheck } from "./types.js";

const ANY: readonly MapElement[] = [...STRUCTURED_ELEMENTS, "AdrLine"];

export const requiredElements = defineCheck({
  id: "required-elements",
  messageKey: "rules.check.required_elements",
  params: z.strictObject({
    elements: z.array(mapElementSchema).min(1),
    ifAddressPresent: z.boolean().optional(),
  }),
  run: ({ address }, { elements, ifAddressPresent }) => {
    if (ifAddressPresent === true && !ANY.some((e) => has(address, e))) return [];
    return elements
      .filter((e) => !has(address, e))
      .map((element) => ({ element, params: { element } }));
  },
});
