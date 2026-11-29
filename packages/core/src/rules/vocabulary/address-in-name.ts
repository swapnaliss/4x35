/** `address-in-name`: the party name carries no address value (by default street, postcode, town). */
import { z } from "zod";
import { containsValue, isBlank } from "../text.js";
import { presentFields, structuredElementSchema } from "./fields.js";
import { defineCheck } from "./types.js";

export const addressInName = defineCheck({
  id: "address-in-name",
  messageKey: "rules.check.address_in_name",
  params: z.strictObject({
    elements: z.array(structuredElementSchema).min(1).default(["StrtNm", "PstCd", "TwnNm"]),
  }),
  run: ({ address }, { elements }) => {
    const name = address.name;
    if (name === undefined || isBlank(name)) return [];
    return presentFields(address)
      .filter((f) => elements.includes(f.element) && containsValue(name, f.value))
      .map((f) => ({ element: f.element, params: { element: f.element } }));
  },
});
