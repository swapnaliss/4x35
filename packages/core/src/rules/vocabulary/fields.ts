/** Field access shared by the checks: always in fixed element order, never `Object.keys` order. */
import { z } from "zod";
import {
  type MapElement,
  type RuleAddress,
  STRUCTURED_ELEMENTS,
  type StructuredElement,
} from "../element-map.js";
import { isBlank } from "../text.js";

export const mapElementSchema = z.enum([...STRUCTURED_ELEMENTS, "AdrLine"]);
export const structuredElementSchema = z.enum(STRUCTURED_ELEMENTS);

/** Non-blank structured values in `STRUCTURED_ELEMENTS` order. */
export function presentFields(
  address: RuleAddress,
): Array<{ element: StructuredElement; value: string }> {
  const out: Array<{ element: StructuredElement; value: string }> = [];
  for (const element of STRUCTURED_ELEMENTS) {
    const value = address.fields[element];
    if (value !== undefined && !isBlank(value)) out.push({ element, value });
  }
  return out;
}

/** Non-blank `AdrLine` values with their 1-based line number. */
export function presentLines(address: RuleAddress): Array<{ line: number; value: string }> {
  return address.adrLine.flatMap((value, i) => (isBlank(value) ? [] : [{ line: i + 1, value }]));
}

/** Whether an element has a non-blank value (`AdrLine`: at least one non-blank line). */
export function has(address: RuleAddress, element: MapElement): boolean {
  if (element === "AdrLine") return presentLines(address).length > 0;
  return !isBlank(address.fields[element]);
}
