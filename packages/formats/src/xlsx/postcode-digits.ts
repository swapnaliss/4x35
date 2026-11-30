/**
 * Fixed postcode lengths, in digits, of the countries whose postcode is digits only (separators
 * aside) and of one length. Derived from the `zip` patterns of the committed chromium-i18n snapshot
 * (`data/chromium-i18n/<CC>.json`; Google libaddressinput Address Data Service, CC-BY 4.0, see
 * NOTICE); `postcode-digits.test.ts` re-derives the table from the snapshot. Countries with letters
 * in the postcode (CA, GB, IE, NL), several lengths (TW) or none (AE, HK) are absent.
 */
export const CHROMIUM_POSTCODE_DIGITS: Readonly<Record<string, number>> = Object.freeze({
  AT: 4,
  AU: 4,
  BE: 4,
  BR: 8,
  CH: 4,
  CN: 6,
  DE: 5,
  DK: 4,
  ES: 5,
  FI: 5,
  FR: 5,
  IN: 6,
  IT: 5,
  JP: 7,
  KR: 5,
  MX: 5,
  MY: 5,
  NO: 4,
  PH: 4,
  PL: 5,
  SE: 5,
  SG: 6,
  US: 5,
});
