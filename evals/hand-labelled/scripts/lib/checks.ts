/**
 * The worker review pass over gold records (M3-06 scope 5). Pure: records in, flags out.
 *
 * Every flag has a stable id `<recordId>:<code>:<detail>`, so the owner's resolution in
 * `review-log.md` survives a re-run.
 */
import {
  ELEMENT_MAP,
  HYBRID_MAX_ADRLINE,
  maxLengthIn,
} from "../../../../packages/core/src/rules/element-map.js";
import { containsValue } from "../../../../packages/core/src/rules/text.js";
import {
  codePoints,
  type Flag,
  type FlagCode,
  type GoldRecord,
  LABEL_ELEMENTS,
  LABEL_VERSION,
  type LabelElement,
} from "../../schema.js";
import { normalise, type Trace, traceValue } from "./trace.js";

/** The value classifier; replaceable so a test can plant a wrong one (P-GOLD-1 planted bug). */
export type Classify = (value: string, lines: readonly string[], dataset: boolean) => Trace;

const V03 = "pain.001.001.03";
const V03_ELEMENTS = new Set<string>(ELEMENT_MAP[V03].elements.map((r) => r.element));

const flag = (rec: GoldRecord, code: FlagCode, detail: string, message: string): Flag =>
  Object.freeze({ id: `${rec.id}:${code}:${detail}`, recordId: rec.id, code, message });

type Fields = GoldRecord["structured"];

function entries(fields: Fields): [LabelElement, string][] {
  return LABEL_ELEMENTS.flatMap((el): [LabelElement, string][] => {
    const v = fields[el];
    return v === undefined ? [] : [[el, v]];
  });
}

/** Over-length values against the label version (PostalAddress24) and the AdrLine limit. */
function lengthFlags(rec: GoldRecord): Flag[] {
  const out: Flag[] = [];
  const forms: [string, Fields][] = [
    ["structured", rec.structured],
    ["hybrid", rec.hybrid.fields],
  ];
  for (const [form, fields] of forms) {
    for (const [el, v] of entries(fields)) {
      const max = maxLengthIn(LABEL_VERSION, el);
      if (max !== undefined && codePoints(v) > max) {
        out.push(
          flag(
            rec,
            "length.exceeded",
            `${form}.${el}`,
            `${form} ${el} is ${codePoints(v)} characters; ${LABEL_VERSION} allows ${max}`,
          ),
        );
      }
    }
  }
  const adrMax = maxLengthIn(LABEL_VERSION, "AdrLine") ?? 70;
  rec.hybrid.adrLine.forEach((line, i) => {
    if (codePoints(line) > adrMax) {
      out.push(
        flag(
          rec,
          "length.exceeded",
          `hybrid.AdrLine${i + 1}`,
          `hybrid AdrLine ${i + 1} is ${codePoints(line)} characters; the limit is ${adrMax}`,
        ),
      );
    }
  });
  return out;
}

/** Elements the label uses that pain.001.001.03 lacks (ADR 0009 element map). */
function v03Flags(rec: GoldRecord): Flag[] {
  const out: Flag[] = [];
  const forms: [string, Fields][] = [
    ["structured", rec.structured],
    ["hybrid", rec.hybrid.fields],
  ];
  for (const [form, fields] of forms) {
    const missing = entries(fields)
      .map(([el]) => el)
      .filter((el) => !V03_ELEMENTS.has(el));
    if (missing.length > 0) {
      out.push(
        flag(
          rec,
          "v03.unavailable",
          form,
          `${form} uses ${missing.join(", ")}, which ${V03} lacks (element map, ADR 0009)`,
        ),
      );
    }
  }
  return out;
}

/** Hybrid rules: TwnNm and Ctry mandatory, at most 2 AdrLine, no AdrLine repeating a structured value. */
function hybridFlags(rec: GoldRecord): Flag[] {
  const out: Flag[] = [];
  const { fields, adrLine } = rec.hybrid;
  if (fields.TwnNm === undefined)
    out.push(flag(rec, "hybrid.twnnm_missing", "TwnNm", "hybrid form has no TwnNm (mandatory)"));
  if (fields.Ctry === undefined)
    out.push(flag(rec, "hybrid.ctry_missing", "Ctry", "hybrid form has no Ctry (mandatory)"));
  if (adrLine.length > HYBRID_MAX_ADRLINE) {
    out.push(
      flag(
        rec,
        "hybrid.adrline_limit",
        String(adrLine.length),
        `hybrid form has ${adrLine.length} AdrLine; at most ${HYBRID_MAX_ADRLINE}`,
      ),
    );
  }
  adrLine.forEach((line, i) => {
    for (const [el, v] of entries(fields)) {
      if (containsValue(line, v)) {
        out.push(
          flag(
            rec,
            "hybrid.adrline_duplicates",
            `AdrLine${i + 1}.${el}`,
            `hybrid AdrLine ${i + 1} repeats ${el} "${v}"`,
          ),
        );
      }
    }
  });
  return out;
}

/** P-GOLD-1: every value is a span, a transform-table output, or a value the labeller marked `dataset`. */
function traceFlags(rec: GoldRecord, classify: Classify = traceValue): Flag[] {
  const out: Flag[] = [];
  const dataset = new Set<string>(rec.datasetElements);
  const forms: [string, Fields][] = [
    ["structured", rec.structured],
    ["hybrid", rec.hybrid.fields],
  ];
  for (const [form, fields] of forms) {
    for (const [el, v] of entries(fields)) {
      if (classify(v, rec.lines, dataset.has(el)).kind === "untraceable") {
        out.push(
          flag(
            rec,
            "trace.untraceable",
            `${form}.${el}`,
            `${form} ${el} "${v}" is not a span or transform of the input and not marked dataset`,
          ),
        );
      }
    }
  }
  rec.hybrid.adrLine.forEach((line, i) => {
    if (classify(line, rec.lines, false).kind === "untraceable") {
      out.push(
        flag(
          rec,
          "trace.untraceable",
          `hybrid.AdrLine${i + 1}`,
          `hybrid AdrLine ${i + 1} "${line}" is not a span or transform of the input`,
        ),
      );
    }
  });
  return out;
}

/** A must-stay-empty element that has a value in either form. */
function emptyFlags(rec: GoldRecord): Flag[] {
  return rec.mustStayEmpty
    .filter((el) => rec.structured[el] !== undefined || rec.hybrid.fields[el] !== undefined)
    .map((el) =>
      flag(rec, "empty.conflict", el, `${el} is listed as must stay empty but has a value`),
    );
}

export function checkRecord(rec: GoldRecord): Flag[] {
  return [
    ...lengthFlags(rec),
    ...v03Flags(rec),
    ...hybridFlags(rec),
    ...traceFlags(rec),
    ...emptyFlags(rec),
  ];
}

/** Input key for duplicate detection: lines normalised, case folded. */
export function inputKey(lines: readonly string[]): string {
  return lines.map((l) => normalise(l).toLowerCase()).join("\n");
}

export function checkSet(records: readonly GoldRecord[]): Flag[] {
  const flags = records.flatMap(checkRecord);
  const first = new Map<string, string>();
  for (const rec of records) {
    const key = inputKey(rec.lines);
    const earlier = first.get(key);
    if (earlier === undefined) first.set(key, rec.id);
    else flags.push(flag(rec, "input.duplicate", earlier, `input repeats ${earlier}`));
  }
  return flags;
}

/** The P-GOLD-1 subset of the flags: traceability and length. */
export function pGold1Violations(rec: GoldRecord, classify: Classify = traceValue): Flag[] {
  return [...lengthFlags(rec), ...traceFlags(rec, classify)];
}
