/**
 * The XSD sequence of `PstlAdr`'s children per pain.001 version (M2-03), read from the pinned XSDs
 * (`schemas/xsd.lock.json`): PostalAddress6 (.03), PostalAddress24 (.09), PostalAddress27 (.12).
 * `max` is the `MaxNText` length in code points; `null` for a code or choice (`AdrTp`) and 2 for
 * `Ctry` (pattern `[A-Z]{2,2}`). M2-06's `ELEMENT_MAP` decides placement; M2-22 cross-checks the
 * two tables (an agreement test already lives beside this file).
 */
import type { MessageVersion } from "@4x35/core";

export interface OrderEntry {
  readonly element: string;
  readonly max: number | null;
  readonly maxOccurs: number;
}

export interface PostalAddressOrder {
  readonly addressType: "PostalAddress6" | "PostalAddress24" | "PostalAddress27";
  readonly sequence: readonly OrderEntry[];
}

const e = (element: string, max: number | null, maxOccurs = 1): OrderEntry =>
  Object.freeze({ element, max, maxOccurs });

export const POSTAL_ADDRESS_ORDER: Readonly<Record<MessageVersion, PostalAddressOrder>> =
  Object.freeze({
    "pain.001.001.03": Object.freeze({
      addressType: "PostalAddress6",
      sequence: Object.freeze([
        e("AdrTp", null),
        e("Dept", 70),
        e("SubDept", 70),
        e("StrtNm", 70),
        e("BldgNb", 16),
        e("PstCd", 16),
        e("TwnNm", 35),
        e("CtrySubDvsn", 35),
        e("Ctry", 2),
        e("AdrLine", 70, 7),
      ]),
    }),
    "pain.001.001.09": Object.freeze({
      addressType: "PostalAddress24",
      sequence: Object.freeze([
        e("AdrTp", null),
        e("Dept", 70),
        e("SubDept", 70),
        e("StrtNm", 70),
        e("BldgNb", 16),
        e("BldgNm", 35),
        e("Flr", 70),
        e("PstBx", 16),
        e("Room", 70),
        e("PstCd", 16),
        e("TwnNm", 35),
        e("TwnLctnNm", 35),
        e("DstrctNm", 35),
        e("CtrySubDvsn", 35),
        e("Ctry", 2),
        e("AdrLine", 70, 7),
      ]),
    }),
    "pain.001.001.12": Object.freeze({
      addressType: "PostalAddress27",
      sequence: Object.freeze([
        e("AdrTp", null),
        e("CareOf", 140),
        e("Dept", 70),
        e("SubDept", 70),
        e("StrtNm", 140),
        e("BldgNb", 16),
        e("BldgNm", 140),
        e("Flr", 70),
        e("UnitNb", 16),
        e("PstBx", 16),
        e("Room", 70),
        e("PstCd", 16),
        e("TwnNm", 140),
        e("TwnLctnNm", 140),
        e("DstrctNm", 140),
        e("CtrySubDvsn", 35),
        e("Ctry", 2),
        e("AdrLine", 70, 7),
      ]),
    }),
  });

/** The entry for an element in a version, or `undefined` when the version lacks it. */
export function orderEntry(version: MessageVersion, element: string): OrderEntry | undefined {
  return POSTAL_ADDRESS_ORDER[version].sequence.find((s) => s.element === element);
}

/** Position of an element in the version's sequence (−1 when absent). */
export function orderIndex(version: MessageVersion, element: string): number {
  return POSTAL_ADDRESS_ORDER[version].sequence.findIndex((s) => s.element === element);
}
