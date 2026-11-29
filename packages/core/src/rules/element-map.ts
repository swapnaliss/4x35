/**
 * Per-message-version element map (ADR 0009): which address elements each pain.001 version has,
 * their maximum lengths (code points, as the XSD `maxLength` counts), and `place`, which decides
 * where each value goes in a version and form. Pure.
 *
 * Lengths are from the pinned XSDs (`schemas/xsd.lock.json`, evidence ids `iso-xsd-pain-001-001-03`,
 * `-09`, `-12`) and PROJECT.md §1. `AdrTp`, `Dept` and `SubDept` exist in every version but are not
 * address elements 4x35 proposes, so the map leaves them out.
 */
import { valueLength } from "../elements.js";
import { containsValue, isBlank } from "./text.js";

export const MESSAGE_VERSIONS = ["pain.001.001.03", "pain.001.001.09", "pain.001.001.12"] as const;
export type MessageVersion = (typeof MESSAGE_VERSIONS)[number];

export const ADDRESS_FORMS = ["structured", "hybrid"] as const;
export type AddressForm = (typeof ADDRESS_FORMS)[number];

/** Every structured element in any version, in PostalAddress27 sequence order. */
export const STRUCTURED_ELEMENTS = [
  "CareOf",
  "StrtNm",
  "BldgNb",
  "BldgNm",
  "Flr",
  "UnitNb",
  "PstBx",
  "Room",
  "PstCd",
  "TwnNm",
  "TwnLctnNm",
  "DstrctNm",
  "CtrySubDvsn",
  "Ctry",
] as const;
export type StructuredElement = (typeof STRUCTURED_ELEMENTS)[number];
export type MapElement = StructuredElement | "AdrLine";

/** Hybrid form: at most this many `AdrLine` (PROJECT.md §1). */
export const HYBRID_MAX_ADRLINE = 2;

export interface VersionMap {
  /** The XSD complex type behind `PstlAdr`. */
  readonly addressType: "PostalAddress6" | "PostalAddress24" | "PostalAddress27";
  /** Structured elements in XSD sequence order, with their maximum length. */
  readonly elements: ReadonlyArray<{ readonly element: StructuredElement; readonly max: number }>;
  readonly adrLine: { readonly max: number; readonly maxOccurs: number };
}

const row = (element: StructuredElement, max: number) => Object.freeze({ element, max });

export const ELEMENT_MAP: Readonly<Record<MessageVersion, VersionMap>> = Object.freeze({
  "pain.001.001.03": Object.freeze({
    addressType: "PostalAddress6",
    elements: Object.freeze([
      row("StrtNm", 70),
      row("BldgNb", 16),
      row("PstCd", 16),
      row("TwnNm", 35),
      row("CtrySubDvsn", 35),
      row("Ctry", 2),
    ]),
    adrLine: Object.freeze({ max: 70, maxOccurs: 7 }),
  }),
  "pain.001.001.09": Object.freeze({
    addressType: "PostalAddress24",
    elements: Object.freeze([
      row("StrtNm", 70),
      row("BldgNb", 16),
      row("BldgNm", 35),
      row("Flr", 70),
      row("PstBx", 16),
      row("Room", 70),
      row("PstCd", 16),
      row("TwnNm", 35),
      row("TwnLctnNm", 35),
      row("DstrctNm", 35),
      row("CtrySubDvsn", 35),
      row("Ctry", 2),
    ]),
    adrLine: Object.freeze({ max: 70, maxOccurs: 7 }),
  }),
  "pain.001.001.12": Object.freeze({
    addressType: "PostalAddress27",
    elements: Object.freeze([
      row("CareOf", 140),
      row("StrtNm", 140),
      row("BldgNb", 16),
      row("BldgNm", 140),
      row("Flr", 70),
      row("UnitNb", 16),
      row("PstBx", 16),
      row("Room", 70),
      row("PstCd", 16),
      row("TwnNm", 140),
      row("TwnLctnNm", 140),
      row("DstrctNm", 140),
      row("CtrySubDvsn", 35),
      row("Ctry", 2),
    ]),
    adrLine: Object.freeze({ max: 70, maxOccurs: 7 }),
  }),
});

export function isMessageVersion(value: unknown): value is MessageVersion {
  return typeof value === "string" && (MESSAGE_VERSIONS as readonly string[]).includes(value);
}

/** Maximum length of an element in a version, or `undefined` when the version lacks it. */
export function maxLengthIn(version: MessageVersion, element: MapElement): number | undefined {
  const map = ELEMENT_MAP[version];
  if (element === "AdrLine") return map.adrLine.max;
  return map.elements.find((r) => r.element === element)?.max;
}

/** An address as rules and the element map see it. Blank values count as absent. */
export interface RuleAddress {
  /** The party's name (`Nm`), for `address-in-name`. */
  readonly name?: string;
  readonly fields: Readonly<Partial<Record<StructuredElement, string>>>;
  readonly adrLine: readonly string[];
}

/** What `place` needs from a pack: whether a version lets an unavailable element overflow. */
export interface PlacementPack {
  readonly id: string;
  readonly version: string;
  readonly messageVersions: Readonly<
    Partial<
      Record<
        MessageVersion,
        { readonly forms: readonly AddressForm[]; readonly adrLineOverflow: boolean }
      >
    >
  >;
}

export const PLACEMENT_CODES = [
  "length.exceeded",
  "element.unavailable_in_version",
  "element.unavailable_in_form",
  "adrline.limit_exceeded",
  "adrline.duplicates_structured",
  "form.not_allowed_by_pack",
] as const;
export type PlacementCode = (typeof PLACEMENT_CODES)[number];

export interface PlacementFinding {
  readonly code: PlacementCode;
  readonly severity: "reject" | "warn";
  /** i18n key in `apps/web/src/i18n/en.json` (under `rules.*`). */
  readonly messageKey: string;
  readonly element: MapElement;
  readonly params: Readonly<Record<string, string | number>>;
}

export interface PlacedElement {
  readonly element: MapElement;
  readonly value: string;
}

export interface Placement {
  /** Structured elements in XSD order, then `AdrLine` in order. */
  readonly elements: readonly PlacedElement[];
  readonly findings: readonly PlacementFinding[];
}

const finding = (
  code: PlacementCode,
  element: MapElement,
  params: Record<string, string | number>,
  severity: "reject" | "warn" = "reject",
): PlacementFinding =>
  Object.freeze({
    code,
    severity,
    messageKey: `rules.placement.${code.replace(".", "_")}`,
    element,
    params: Object.freeze(params),
  });

/**
 * Place an address into a message version and form. Never truncates: an over-length value is left
 * out with `length.exceeded`. A value for an element the version lacks goes to `AdrLine` only in
 * hybrid form, when the pack allows overflow for that version, the line limit holds, the value fits
 * a line and it repeats no structured value; otherwise it is `element.unavailable_in_version`.
 */
export function place(
  address: RuleAddress,
  version: MessageVersion,
  form: AddressForm,
  pack: PlacementPack,
): Placement {
  const map = ELEMENT_MAP[version];
  const findings: PlacementFinding[] = [];
  const structured: PlacedElement[] = [];
  const lines: string[] = [];
  const policy = pack.messageVersions[version];
  if (policy !== undefined && !policy.forms.includes(form)) {
    findings.push(
      finding("form.not_allowed_by_pack", "AdrLine", {
        form,
        version,
        pack: `${pack.id}@${pack.version}`,
      }),
    );
  }

  // 1. Structured elements the version has, in XSD order.
  for (const { element, max } of map.elements) {
    const value = address.fields[element];
    if (value === undefined || isBlank(value)) continue;
    const length = valueLength(value);
    if (length > max) findings.push(finding("length.exceeded", element, { element, length, max }));
    else structured.push(Object.freeze({ element, value }));
  }
  const repeatsStructured = (line: string) => structured.some((s) => containsValue(line, s.value));
  const lineMax = HYBRID_MAX_ADRLINE;

  // 2. Lines the address already has.
  for (const line of address.adrLine) {
    if (isBlank(line)) continue;
    if (form === "structured") {
      findings.push(
        finding("element.unavailable_in_form", "AdrLine", { element: "AdrLine", form }),
      );
    } else if (valueLength(line) > map.adrLine.max) {
      findings.push(
        finding("length.exceeded", "AdrLine", {
          element: "AdrLine",
          length: valueLength(line),
          max: map.adrLine.max,
        }),
      );
    } else if (repeatsStructured(line)) {
      findings.push(finding("adrline.duplicates_structured", "AdrLine", { element: "AdrLine" }));
    } else if (lines.length >= lineMax) {
      findings.push(
        finding("adrline.limit_exceeded", "AdrLine", { element: "AdrLine", max: lineMax }),
      );
    } else lines.push(line);
  }

  // 3. Values for elements the version lacks: overflow to AdrLine, or a finding.
  const overflow = form === "hybrid" && policy?.adrLineOverflow === true;
  for (const element of STRUCTURED_ELEMENTS) {
    if (map.elements.some((r) => r.element === element)) continue;
    const value = address.fields[element];
    if (value === undefined || isBlank(value)) continue;
    const fits =
      overflow &&
      lines.length < lineMax &&
      valueLength(value) <= map.adrLine.max &&
      !repeatsStructured(value);
    if (fits) lines.push(value);
    else
      findings.push(
        finding("element.unavailable_in_version", element, {
          element,
          version,
          addressType: map.addressType,
        }),
      );
  }

  return Object.freeze({
    elements: Object.freeze([
      ...structured,
      ...lines.map((value) => Object.freeze({ element: "AdrLine" as const, value })),
    ]),
    findings: Object.freeze(findings),
  });
}
