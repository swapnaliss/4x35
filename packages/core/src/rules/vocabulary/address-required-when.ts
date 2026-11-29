/**
 * `address-required-when`: the party has an address. With a rule's `when` (for example
 * cross-border) it makes an address mandatory only in that context. `anyOf` narrows what counts.
 */
import { z } from "zod";
import { type MapElement, STRUCTURED_ELEMENTS } from "../element-map.js";
import { has, mapElementSchema } from "./fields.js";
import { defineCheck } from "./types.js";

const ANY: readonly MapElement[] = [...STRUCTURED_ELEMENTS, "AdrLine"];

export const addressRequiredWhen = defineCheck({
  id: "address-required-when",
  messageKey: "rules.check.address_required_when",
  params: z.strictObject({ anyOf: z.array(mapElementSchema).min(1).optional() }),
  run: ({ address }, { anyOf }) => {
    const list = anyOf ?? ANY;
    return list.some((e) => has(address, e)) ? [] : [{ params: { anyOf: list.join(",") } }];
  },
});
