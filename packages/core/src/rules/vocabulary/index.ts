/** The fixed rule vocabulary (ADR 0009): implemented once here; packs reference checks by id. */
import { addressInName } from "./address-in-name.js";
import { addressRequiredWhen } from "./address-required-when.js";
import { adrLineLength } from "./adrline-length.js";
import { buildingNumberInStreet } from "./building-number-in-street.js";
import { charset } from "./charset.js";
import { countryCodeValid } from "./country-code-valid.js";
import { countryInTown } from "./country-in-town.js";
import { forbiddenElements } from "./forbidden-elements.js";
import { maxAdrLine } from "./max-adrline.js";
import { maxLength } from "./max-length.js";
import { minAdrLine } from "./min-adrline.js";
import { noDuplication } from "./no-duplication.js";
import { placeholderValue } from "./placeholder-value.js";
import { requiredElements } from "./required-elements.js";
import { townIsPostcode } from "./town-is-postcode.js";
import type { VocabularyCheck } from "./types.js";

export const CHECK_IDS = [
  "required-elements",
  "forbidden-elements",
  "max-adrline",
  "min-adrline",
  "adrline-length",
  "no-duplication",
  "max-length",
  "charset",
  "placeholder-value",
  "country-in-town",
  "town-is-postcode",
  "address-in-name",
  "country-code-valid",
  "address-required-when",
  "building-number-in-street",
] as const;
export type CheckId = (typeof CHECK_IDS)[number];

export const VOCABULARY: Readonly<Record<CheckId, VocabularyCheck<unknown>>> = Object.freeze({
  "required-elements": requiredElements,
  "forbidden-elements": forbiddenElements,
  "max-adrline": maxAdrLine,
  "min-adrline": minAdrLine,
  "adrline-length": adrLineLength,
  "no-duplication": noDuplication,
  "max-length": maxLength,
  charset,
  "placeholder-value": placeholderValue,
  "country-in-town": countryInTown,
  "town-is-postcode": townIsPostcode,
  "address-in-name": addressInName,
  "country-code-valid": countryCodeValid,
  "address-required-when": addressRequiredWhen,
  "building-number-in-street": buildingNumberInStreet,
} satisfies Record<CheckId, VocabularyCheck<unknown>>);

export function isCheckId(value: unknown): value is CheckId {
  return typeof value === "string" && (CHECK_IDS as readonly string[]).includes(value);
}

export type { CheckInput, Violation, VocabularyCheck } from "./types.js";
