// The edit context of a record (M2-19, `.kiro/specs/review/design.md` "M2-19 design"): what the
// record-detail screen validates an edit against while the person types, computed from core so the
// browser holds no copy of the element map, the lengths or the pack's character set (the web app
// does not depend on core). The server stays the authority: `decide` re-checks every edit.
import {
  CHARSETS,
  type CharsetId,
  ELEMENT_MAP,
  ELEMENT_MAX_LENGTH,
  ELEMENTS,
  type Element,
  HYBRID_MAX_ADRLINE,
  type MessageVersion,
  type PlacementPack,
  type TargetForm,
} from "@4x35/core";

export interface EditContext {
  readonly form: TargetForm;
  /** The pain.001 version of the record's file, or null (CSV, XLSX, MT101: no element map). */
  readonly messageVersion: MessageVersion | null;
  readonly pack: { readonly id: string; readonly version: string };
  /** The pack's character set, or null when the pack declares none (core-minimal). */
  readonly charset: { readonly id: CharsetId; readonly characters: string } | null;
  /** The pack lets a value for an element this version lacks go to an AdrLine (ADR 0009). */
  readonly adrLineOverflow: boolean;
  /**
   * The elements an edit may fill, in ISO order, with the length `buildProposal` checks
   * (`length.exceeded`) and how often each may occur. Elements the version lacks are absent.
   */
  readonly elements: readonly { element: Element; max: number; maxOccurs: number }[];
}

export function editContext(input: {
  form: TargetForm;
  messageVersion: MessageVersion | null;
  placement: PlacementPack;
  charset: CharsetId | null;
}): EditContext {
  const { form, messageVersion: version, placement } = input;
  const inVersion =
    version === null ? null : new Set(ELEMENT_MAP[version].elements.map((r) => r.element));
  const adrLines = form === "hybrid" ? HYBRID_MAX_ADRLINE : 0;
  const elements = ELEMENTS.filter((e) =>
    e === "AdrLine" ? adrLines > 0 : inVersion === null || inVersion.has(e),
  ).map((element) => ({
    element,
    max: ELEMENT_MAX_LENGTH[element],
    maxOccurs: element === "AdrLine" ? adrLines : 1,
  }));
  const policy = version === null ? undefined : placement.messageVersions[version];
  return {
    form,
    messageVersion: version,
    pack: { id: placement.id, version: placement.version },
    charset:
      input.charset === null
        ? null
        : { id: input.charset, characters: CHARSETS[input.charset].characters },
    adrLineOverflow: policy?.adrLineOverflow === true && policy.forms.includes(form),
    elements,
  };
}
