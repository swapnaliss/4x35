/**
 * `renderPostalAddress` (M2-03, ADR 0010): one `PstlAdr` element as XML text, in the XSD sequence
 * order of the version, in the layout of the element it replaces. It never truncates and never
 * guesses: an element the version lacks, a value over the XSD length, an empty value, a repeated
 * element, more than 7 `AdrLine`, a character XML cannot carry or a `Ctry` that is not two
 * capitals is a `RenderError` naming the element. pain.001.001.12 is read-only (R1).
 * Placement (which value goes where) is M2-06's `place()`; this only renders its result.
 */
import { type MessageVersion, type PlacedElement, valueLength } from "@4x35/core";
import { orderEntry, orderIndex } from "./postal-address-order.js";

export const RENDER_ERRORS = [
  "version.read_only",
  "element.unavailable_in_version",
  "length.exceeded",
  "value.empty",
  "value.invalid_character",
  "value.pattern",
  "element.repeated",
  "adrline.limit_exceeded",
] as const;
export type RenderErrorCode = (typeof RENDER_ERRORS)[number];

export class RenderError extends Error {
  constructor(
    readonly code: RenderErrorCode,
    readonly element: string,
    readonly params: Readonly<Record<string, string | number>> = {},
  ) {
    super(`${code}: ${element}`);
    this.name = "RenderError";
  }
}

export interface RenderLayout {
  /** The replaced element's namespace prefix, without the colon ("" for the default namespace). */
  readonly prefix: string;
  /** Whitespace before the replaced `<PstlAdr` on its line (used before the end tag). */
  readonly indent: string;
  /** Whitespace before each child; defaults to `indent` plus one step (a tab or two spaces). */
  readonly childIndent?: string | null | undefined;
  /** Line break between children; "" renders the element on one line. */
  readonly eol: string;
}

export const WRITABLE_VERSIONS = ["pain.001.001.03", "pain.001.001.09"] as const;

// XML 1.0 Char production, minus what must be escaped below.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching the characters XML forbids
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/;

function hasLoneSurrogate(s: string): boolean {
  return !s.isWellFormed();
}

/** Escape text content: `& < >` plus CR/LF/TAB as references, so a parser returns them as-is. */
export function escapeText(value: string): string {
  return value.replace(/[&<>\r\n\t]/g, (c) => {
    switch (c) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case "\r":
        return "&#13;";
      case "\n":
        return "&#10;";
      default:
        return "&#9;";
    }
  });
}

/** Refuses a value XML cannot carry (C0 controls other than TAB/LF/CR, U+FFFE/F, lone surrogates). */
export function checkXmlText(element: string, value: string): void {
  if (INVALID_XML.test(value) || hasLoneSurrogate(value)) {
    throw new RenderError("value.invalid_character", element);
  }
}

export function renderPostalAddress(
  elements: readonly PlacedElement[],
  version: MessageVersion,
  layout: RenderLayout,
): string {
  if (!(WRITABLE_VERSIONS as readonly string[]).includes(version)) {
    throw new RenderError("version.read_only", "PstlAdr", { version });
  }
  const seen = new Set<string>();
  let adrLines = 0;
  const checked = elements.map((el, i) => {
    const entry = orderEntry(version, el.element);
    if (entry === undefined) {
      throw new RenderError("element.unavailable_in_version", el.element, { version });
    }
    if (el.element === "AdrLine") {
      adrLines += 1;
      if (adrLines > entry.maxOccurs) {
        throw new RenderError("adrline.limit_exceeded", el.element, { max: entry.maxOccurs });
      }
    } else if (seen.has(el.element)) {
      throw new RenderError("element.repeated", el.element);
    }
    seen.add(el.element);
    if (el.value.length === 0) throw new RenderError("value.empty", el.element);
    const length = valueLength(el.value);
    if (entry.max !== null && length > entry.max) {
      throw new RenderError("length.exceeded", el.element, { max: entry.max, length });
    }
    checkXmlText(el.element, el.value);
    if (el.element === "Ctry" && !/^[A-Z]{2}$/.test(el.value)) {
      throw new RenderError("value.pattern", el.element);
    }
    return { ...el, order: orderIndex(version, el.element), input: i };
  });
  // Stable sort: XSD order first, input order among AdrLine.
  checked.sort((a, b) => a.order - b.order || a.input - b.input);

  const p = layout.prefix === "" ? "" : `${layout.prefix}:`;
  if (checked.length === 0) return `<${p}PstlAdr/>`;
  const step = layout.indent.includes("\t") ? "\t" : "  ";
  const child = layout.eol === "" ? "" : (layout.childIndent ?? `${layout.indent}${step}`);
  const parts = checked.map(
    (el) => `${layout.eol}${child}<${p}${el.element}>${escapeText(el.value)}</${p}${el.element}>`,
  );
  const close = layout.eol === "" ? "" : `${layout.eol}${layout.indent}`;
  return `<${p}PstlAdr>${parts.join("")}${close}</${p}PstlAdr>`;
}
