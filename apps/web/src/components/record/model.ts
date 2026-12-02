// Pure helpers of the record-detail screen (M2-19, docs/design/screens/record-detail.md): the rows
// of the fields table, the reason sentence per provenance kind, actor wording, dataset citations,
// live validation of an edit against the record's `context`, and the edit's field list. No I/O.
import { type MessageKey, t } from "../../i18n";
import type {
  EditContext,
  EditField,
  ProposalField,
  ProposalFinding,
  RecordDecision,
  RecordStatus,
} from "../../lib/api";
import { type ProvenanceLike, sourceSpan, spanText } from "../../lib/highlight";
import { elementLabel, isoSorted } from "../review/model";

export const refKey = (r: { element: string; index: number }) => `${r.element}#${r.index}`;

export const DECIDED: readonly RecordStatus[] = ["approved", "edited", "unknown"];
export const isDecided = (s: RecordStatus) => DECIDED.includes(s);

/** One row of the fields table: an element occurrence the form and version allow, or a value. */
export interface FieldRow {
  key: string;
  element: string;
  index: number;
  label: string;
  field: ProposalField | null;
  /** The length `length.exceeded` checks (`context.elements`), or null for a value outside it. */
  max: number | null;
  /** An edit may fill it (the element exists in the batch's message version and form). */
  editable: boolean;
}

/** Context elements in ISO order (AdrLine once per allowed occurrence), plus any other value. */
export function fieldRows(context: EditContext, fields: readonly ProposalField[]): FieldRow[] {
  const byKey = new Map(fields.map((f) => [refKey(f), f]));
  const rows: FieldRow[] = [];
  const seen = new Set<string>();
  for (const e of context.elements) {
    for (let index = 0; index < e.maxOccurs; index++) {
      const key = refKey({ element: e.element, index });
      seen.add(key);
      rows.push({
        key,
        element: e.element,
        index,
        label: elementLabel(e.element, index),
        field: byKey.get(key) ?? null,
        max: e.max,
        editable: true,
      });
    }
  }
  for (const f of fields) {
    const key = refKey(f);
    if (seen.has(key)) continue;
    rows.push({
      key,
      element: f.element,
      index: f.index,
      label: elementLabel(f.element, f.index),
      field: f,
      max: null,
      editable: false,
    });
  }
  return isoSorted(rows);
}

/** Elements the record's message version lacks (shown in a note in edit mode, never as inputs). */
export const VERSION_ELEMENTS = [
  "StrtNm",
  "BldgNb",
  "BldgNm",
  "Flr",
  "PstBx",
  "Room",
  "PstCd",
  "TwnNm",
  "TwnLctnNm",
  "DstrctNm",
  "CtrySubDvsn",
  "Ctry",
] as const;
export function absentElements(context: EditContext): string[] {
  if (context.messageVersion === null) return [];
  const has = new Set(context.elements.map((e) => e.element));
  return VERSION_ELEMENTS.filter((e) => !has.has(e));
}

/** Length as the schema counts it: Unicode code points (core `valueLength`). */
export function codePoints(value: string): number {
  let n = 0;
  for (const _ of value) n++;
  return n;
}

/** Characters of `value` outside the pack's set, distinct, in first-seen order. */
export function outsideCharset(value: string, context: EditContext): string[] {
  if (context.charset === null) return [];
  const allowed = new Set(context.charset.characters);
  const out: string[] = [];
  for (const c of value.normalize("NFC")) if (!allowed.has(c) && !out.includes(c)) out.push(c);
  return out;
}

export const MANDATORY_HYBRID = ["TwnNm", "Ctry"] as const;

/**
 * Hybrid-mandatory elements (TwnNm, Ctry) the shown Proposal leaves empty and no stored finding
 * names. An edit does not re-run the pack (BL-01), so the page never says "meets every rule" while
 * one of these is empty.
 */
export function mandatoryGaps(
  context: EditContext,
  fields: readonly { element: string }[],
  findings: readonly ProposalFinding[],
): string[] {
  if (context.form !== "hybrid") return [];
  return MANDATORY_HYBRID.filter(
    (el) =>
      !fields.some((f) => f.element === el) &&
      !findings.some((f) => f.check === "required-elements" && f.params?.element === el),
  );
}

/** Live findings of one Input while the person types: never blocking, never cutting. */
export interface LiveCheck {
  used: number;
  over: boolean;
  outside: string[];
  mandatoryEmpty: boolean;
}
export function liveCheck(row: FieldRow, value: string, context: EditContext): LiveCheck {
  const used = codePoints(value);
  return {
    used,
    over: row.max !== null && used > row.max,
    outside: outsideCharset(value, context),
    mandatoryEmpty:
      value.trim() === "" &&
      context.form === "hybrid" &&
      (MANDATORY_HYBRID as readonly string[]).includes(row.element),
  };
}

/** The edit's field list: every non-blank Input, whole (an empty Input is left out). */
export function editFields(rows: readonly FieldRow[], values: Record<string, string>): EditField[] {
  const out: EditField[] = [];
  for (const r of rows) {
    const v = values[r.key] ?? r.field?.value ?? "";
    if (v.trim() !== "") out.push({ element: r.element, index: r.index, value: v });
  }
  return out;
}

/** The rows whose value the person changed (for the conflict table and "unchanged"). */
export function changedRows(rows: readonly FieldRow[], values: Record<string, string>): FieldRow[] {
  return rows.filter((r) => r.key in values && (values[r.key] ?? "") !== (r.field?.value ?? ""));
}

/** "you" / "a reviewer" / "an API token" (the API exposes actor ids only). */
export function actorName(d: Pick<RecordDecision, "actorKind" | "actorId">, meId: string): string {
  if (d.actorKind === "token") return t("recordDetail.actor.token");
  return d.actorId === meId ? t("recordDetail.actor.you") : t("recordDetail.actor.reviewer");
}

/** The latest `edit` decision whose field list holds this value: who wrote it and when. */
export function writerOf(
  decisions: readonly RecordDecision[],
  field: ProposalField,
): RecordDecision | undefined {
  return [...decisions]
    .reverse()
    .find(
      (d) =>
        d.action === "edit" &&
        (d.fields ?? []).some(
          (f) => f.element === field.element && f.index === field.index && f.value === field.value,
        ),
    );
}

const DATASETS: Record<string, { name: MessageKey; licence: MessageKey }> = {
  "geonames-postal": {
    name: "recordDetail.datasetName.geonamesPostal",
    licence: "attributions.licence.ccBy4",
  },
  "chromium-i18n": {
    name: "recordDetail.datasetName.chromiumI18n",
    licence: "attributions.licence.ccBy4",
  },
  "japanpost-roman": {
    name: "recordDetail.datasetName.japanPostRoman",
    licence: "recordDetail.licence.japanPost",
  },
  "japanpost-kana": {
    name: "recordDetail.datasetName.japanPostKana",
    licence: "recordDetail.licence.japanPost",
  },
};

/** A dataset id (`<source id>@<version>`) as a name and its licence; unknown ids stay raw. */
export function datasetCitation(datasetId: string): { name: string; licence: string } {
  const base = datasetId.split("@")[0] ?? datasetId;
  const d = DATASETS[base];
  return d
    ? { name: t(d.name), licence: t(d.licence) }
    : { name: datasetId, licence: t("attributions.licence.unknown", { id: datasetId }) };
}

const TRANSFORMS: Record<string, MessageKey> = {
  nfc: "recordDetail.transformName.nfc",
  "whitespace-collapse": "recordDetail.transformName.whitespaceCollapse",
  upper: "recordDetail.transformName.caseUpper",
  "case-upper": "recordDetail.transformName.caseUpper",
  "country-alias": "recordDetail.transformName.countryAlias",
  "iso9-cyrillic": "recordDetail.transformName.iso9Cyrillic",
  "latin-ascii": "recordDetail.transformName.latinAscii",
  "postcode-format": "recordDetail.transformName.postcodeFormat",
};
export function transformName(id: string, country: string | null): string {
  const key = TRANSFORMS[id];
  return key ? t(key, { country: country ?? "" }) : id;
}

/** Line and 1-based character positions of a span (for "line 2, characters 7 to 18"). */
export function spanPosition(
  lines: readonly string[],
  span: { start: number; end: number },
): { line: number; start: number; end: number } {
  const nfc = lines.map((l) => l.normalize("NFC"));
  let offset = 0;
  for (let i = 0; i < nfc.length; i++) {
    const len = nfc[i]?.length ?? 0;
    if (span.start <= offset + len) {
      return { line: i + 1, start: span.start - offset + 1, end: Math.min(span.end - offset, len) };
    }
    offset += len + 1;
  }
  return { line: nfc.length, start: span.start + 1, end: span.end };
}

export interface ReasonInput {
  field: ProposalField | null;
  row: FieldRow;
  lines: readonly string[];
  decisions: readonly RecordDecision[];
  meId: string;
  country: string | null;
  /** The proposal has no field at all (the empty state). */
  nothing: boolean;
  formatTime: (iso: string) => string;
}

/** The Reason column: one sentence per provenance kind, or why the field is empty. */
export function reasonOf(x: ReasonInput): string {
  const f = x.field;
  if (f === null) {
    return t(x.nothing ? "recordDetail.reason.emptyNothing" : "recordDetail.reason.emptyNotFound");
  }
  const p = f.provenance as ProvenanceLike;
  const span = sourceSpan(p);
  const text = span ? spanText(x.lines, span) : "";
  switch (p.kind) {
    case "span": {
      const pos = span ? spanPosition(x.lines, span) : { line: 0, start: 0, end: 0 };
      return t(
        f.origin === "llm" ? "recordDetail.reason.spanLlm" : "recordDetail.reason.span",
        pos,
      );
    }
    case "transform": {
      const tr = (p.transform ?? {}) as { id?: string; version?: number };
      return t("recordDetail.reason.transform", {
        transform: transformName(tr.id ?? "", x.country),
        version: tr.version ?? "",
        span: text,
      });
    }
    case "dataset": {
      const c = datasetCitation(String(p.datasetId ?? ""));
      return t("recordDetail.reason.dataset", {
        span: text,
        dataset: c.name,
        recordKey: String(p.recordKey ?? ""),
        licence: c.licence,
      });
    }
    case "inferred": {
      const from = p.from as { field?: { element: string; index: number } } | undefined;
      return t("recordDetail.reason.inferred", {
        evidence: span
          ? `"${text}"`
          : from?.field
            ? elementLabel(from.field.element, from.field.index)
            : "",
        rule: String(p.ruleId ?? ""),
      });
    }
    case "human":
    case "external": {
      const d = writerOf(x.decisions, f);
      const name = d
        ? actorName(d, x.meId)
        : t(p.kind === "external" ? "recordDetail.actor.token" : "recordDetail.actor.reviewer");
      const time = d ? x.formatTime(d.at) : "";
      return p.kind === "external"
        ? t("recordDetail.reason.external", { name, time })
        : t("recordDetail.reason.humanNew", { name, time });
    }
    default:
      return "";
  }
}

/** Values a person approves one by one (`dataset`, `inferred`, `external`; CLAUDE.md). */
export const INDIVIDUAL = new Set(["dataset", "inferred", "external"]);

/** Findings about one row (element and occurrence), most severe first. */
export function findingsOf(
  findings: readonly ProposalFinding[],
  row: { element: string; index: number },
): ProposalFinding[] {
  return findings.filter(
    (f) =>
      (f.target !== null && f.target.element === row.element && f.target.index === row.index) ||
      (f.target === null && f.params?.element === row.element),
  );
}

/** Fill the latest field values onto the conflict re-apply: my changed values over the latest. */
export function reapply(
  rows: readonly FieldRow[],
  mine: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of changedRows(rows, mine)) out[r.key] = mine[r.key] ?? "";
  return out;
}
