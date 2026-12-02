/**
 * Review decisions (M2-17, `.kiro/specs/review/`). Pure: `decide` validates one reviewer action
 * against the record's state and version, the actor, the workspace's four-eyes setting and the
 * element map of the batch's message version, and returns the record's next status, the Decision to
 * append and, for an edit, the new Proposal (built by `buildProposal`, R6). The server writes them in
 * one transaction (ADR 0004).
 *
 *   V1  a record only moves along the edges drawn in architecture §2 (`RECORD_EDGES`)
 *   V2  a decision whose `proposalVersion` is not the record's version changes nothing
 *   V3  with four-eyes on, the batch's uploader can never approve
 *   V4  an edit stores values with provenance `human` (session) or `external` (token) only, never
 *       shortened; an over-length or out-of-charset value is a finding, not a cut value
 *
 * A token actor may edit, mark unknown or reopen (scope `records:edit`) but never approve: its values
 * carry `external` provenance and need a session reviewer (architecture §2, P-TOK-3). A token edit
 * leaves the record in `needs_review` (`recordStatusAfterWrite`). Any edit of an `auto_approvable`
 * record, session or token, moves it to `needs_review` (edge added by the M2-19 owner decision, #41);
 * a session edit from `needs_review` moves it to `edited`.
 */
import { ELEMENT_MAX_OCCURS, type Element, isElement } from "../elements.js";
import { DECISION_ACTIONS } from "../entities/decision.js";
import { recordStatusAfterWrite, tokenFieldWrite } from "../identity/scopes.js";
import {
  buildProposal,
  type Candidate,
  type Finding,
  LENGTH_EXCEEDED,
  type PackRef,
  type Proposal,
} from "../proposal.js";
import { type Field, type Provenance, proposeField, recordInput } from "../provenance.js";
import { type CharsetId, charactersOutside } from "../rules/charsets.js";
import type { TargetForm } from "../rules/core-minimal.js";
import {
  ELEMENT_MAP,
  type MessageVersion,
  type PlacementPack,
  place,
  type StructuredElement,
} from "../rules/element-map.js";
import { isBlank } from "../rules/text.js";
import type { BatchStatus } from "../state/batch.js";
import { canTransitionRecord, type RecordStatus } from "../state/record.js";

export const REVIEW_ACTIONS = DECISION_ACTIONS;
export type ReviewAction = (typeof DECISION_ACTIONS)[number];

/** Who decides: a signed-in reviewer (`session`, a user id) or an API token (`token`, its id). */
export interface ReviewActor {
  readonly kind: "session" | "token";
  readonly id: string;
}

/** One field of an edit: the address after the edit, element occurrence by occurrence. */
export interface EditField {
  readonly element: Element;
  readonly index: number;
  readonly value: string;
}

/** A field as a stored Proposal holds it. */
export interface StoredField extends Field {
  readonly confidence?: number | null;
  readonly origin?: "llm";
}

export interface DecideInput {
  readonly record: {
    readonly id: string;
    readonly status: RecordStatus;
    readonly version: number;
    readonly originalLines: readonly string[];
  };
  readonly batch: {
    readonly status: BatchStatus;
    /** The uploader (`batches.created_by`): never an approver under four-eyes. */
    readonly createdBy: string;
    readonly form: TargetForm;
    /** The pain.001 version of the record's file, or null (CSV, XLSX, MT101: no element map). */
    readonly messageVersion: MessageVersion | null;
  };
  /** The record's current (latest) Proposal. */
  readonly proposal: {
    readonly pack: PackRef;
    readonly fields: readonly StoredField[];
    readonly findings: readonly Finding[];
  };
  readonly actor: ReviewActor;
  /** `workspaces.settings.fourEyes`. */
  readonly fourEyes: boolean;
  /** The batch's pack as the element map needs it (overflow policy per version), or null. */
  readonly placement: PlacementPack | null;
  /** The batch pack's character set, or null when the pack declares none (core-minimal). */
  readonly charset: CharsetId | null;
  readonly request: {
    readonly action: ReviewAction;
    readonly proposalVersion: number;
    readonly fields?: readonly EditField[];
  };
}

/** Refusals and their HTTP mapping (the server answers problem+json). */
export const DECIDE_REFUSALS = {
  batch_not_in_review: 409,
  version_conflict: 409,
  illegal_transition: 409,
  four_eyes: 403,
  token_cannot_approve: 403,
  invalid_fields: 422,
} as const;
export type DecideRefusal = keyof typeof DECIDE_REFUSALS;

export type DecideResult =
  | {
      readonly ok: true;
      readonly status: RecordStatus;
      /** The record's version after the decision: always the request's version + 1. */
      readonly version: number;
      readonly decision: {
        readonly action: ReviewAction;
        /** The fields after an edit; null for approve, unknown and reopen. */
        readonly fields: readonly EditField[] | null;
      };
      /** The new Proposal of an edit; null for the other actions. */
      readonly proposal: Proposal | null;
    }
  | {
      readonly ok: false;
      readonly reason: DecideRefusal;
      readonly currentVersion: number;
      readonly currentStatus: RecordStatus;
    };

/** Batch states in which decisions are taken. */
export const REVIEWABLE_BATCH_STATES: readonly BatchStatus[] = ["ready_for_review", "reviewed"];

/** Record states that need no further decision for the batch to count as reviewed. */
export const SETTLED_RECORD_STATES: readonly RecordStatus[] = [
  "approved",
  "edited",
  "unknown",
  "already_valid",
];

export function isSettled(status: RecordStatus): boolean {
  return SETTLED_RECORD_STATES.includes(status);
}

/**
 * The batch status after a decision: `ready_for_review → reviewed` once every record is settled
 * (BatchReviewed), `reviewed → ready_for_review` once one is not (a reopen); otherwise unchanged.
 */
export function batchStatusAfter(current: BatchStatus, allSettled: boolean): BatchStatus {
  if (current === "ready_for_review" && allSettled) return "reviewed";
  if (current === "reviewed" && !allSettled) return "ready_for_review";
  return current;
}

/** The status an action moves a record to, or undefined when the move is not drawn (V1). */
export function targetStatus(
  from: RecordStatus,
  action: ReviewAction,
  actorKind: ReviewActor["kind"],
): RecordStatus | undefined {
  let to: RecordStatus;
  switch (action) {
    case "approve":
      to = "approved";
      break;
    case "unknown":
      to = "unknown";
      break;
    case "reopen":
      to = "needs_review";
      break;
    case "edit":
      if (actorKind === "token") {
        // P-TOK-3: a token-written value is never auto-approvable, so the record needs review. From
        // needs_review the status stays; from auto_approvable it is the edit edge (M2-19 owner
        // decision, #41); from a decided state it is the drawn reopen edge.
        if (from === "needs_review") return "needs_review";
        to = "needs_review";
      } else {
        // M2-19 owner decision (#41): a session edit of an auto-approvable record puts it back in
        // review, so its edited values are approved in a second step (four-eyes applies to it).
        to = from === "auto_approvable" ? "needs_review" : "edited";
      }
      break;
  }
  return canTransitionRecord(from, to) ? to : undefined;
}

export function decide(input: DecideInput): DecideResult {
  const { record, batch, actor, request } = input;
  const refuse = (reason: DecideRefusal): DecideResult => ({
    ok: false,
    reason,
    currentVersion: record.version,
    currentStatus: record.status,
  });

  if (!REVIEWABLE_BATCH_STATES.includes(batch.status)) return refuse("batch_not_in_review");
  if (request.action === "approve") {
    if (actor.kind === "token") return refuse("token_cannot_approve");
    if (input.fourEyes && actor.id === batch.createdBy) return refuse("four_eyes");
  }
  // V2: a stale version is refused before anything is computed.
  if (request.proposalVersion !== record.version) return refuse("version_conflict");
  const to = targetStatus(record.status, request.action, actor.kind);
  if (to === undefined) return refuse("illegal_transition");

  if (request.action !== "edit") {
    if (request.fields !== undefined) return refuse("invalid_fields");
    return {
      ok: true,
      status: to,
      version: record.version + 1,
      decision: { action: request.action, fields: null },
      proposal: null,
    };
  }

  const edited = editProposal(input);
  if (edited === undefined) return refuse("invalid_fields");
  const status = actor.kind === "token" ? recordStatusAfterWrite(edited.fields, false) : to;
  return {
    ok: true,
    status,
    version: record.version + 1,
    decision: {
      action: "edit",
      fields: edited.fields.map((f) => ({ element: f.element, index: f.index, value: f.value })),
    },
    proposal: edited,
  };
}

const refKey = (r: { element: string; index: number }) => `${r.element}#${r.index}`;

/** The edit's field list is well formed: at least one field, unique occurrences, in range, non-blank. */
export function validEditFields(fields: readonly EditField[] | undefined): fields is EditField[] {
  if (fields === undefined || fields.length === 0) return false;
  const seen = new Set<string>();
  for (const f of fields) {
    if (!isElement(f.element)) return false;
    if (!Number.isInteger(f.index) || f.index < 0 || f.index >= ELEMENT_MAX_OCCURS[f.element]) {
      return false;
    }
    if (typeof f.value !== "string" || f.value.length === 0 || isBlank(f.value)) return false;
    const k = refKey(f);
    if (seen.has(k)) return false;
    seen.add(k);
  }
  return true;
}

/**
 * The Proposal after an edit. Unchanged values keep their provenance; changed or new values get
 * `human` (session) or `external` (token, through `tokenFieldWrite`). Values are kept whole.
 */
function editProposal(input: DecideInput): Proposal | undefined {
  const { record, batch, actor, proposal } = input;
  const requested = input.request.fields;
  if (!validEditFields(requested)) return undefined;

  const current = new Map(proposal.fields.map((f) => [refKey(f), f]));
  const kept: StoredField[] = [];
  let changed: EditField[] = [];
  for (const f of requested) {
    const prior = current.get(refKey(f));
    if (prior !== undefined && prior.value === f.value) kept.push(prior);
    else changed.push(f);
  }

  // The element map (ADR 0009): a value for an element the message version lacks goes to the next
  // AdrLine where `place` fits it (hybrid, the pack allows overflow), else it stays with a finding.
  const placementFindings: Finding[] = [];
  if (batch.messageVersion !== null) {
    const routed = routeUnavailable(
      [...kept, ...changed],
      changed,
      batch.messageVersion,
      batch.form,
      input.placement,
    );
    changed = routed.changed;
    placementFindings.push(...routed.findings);
  }

  const text = recordInput(record.originalLines);
  const provenance: Provenance =
    actor.kind === "token"
      ? { kind: "external", tokenId: actor.id }
      : { kind: "human", actorId: actor.id };
  const candidates: Candidate[] = kept.map((f) => ({
    element: { element: f.element, index: f.index },
    value: f.value,
    provenance: f.provenance,
    ...(f.origin === "llm" ? { origin: "llm" as const } : {}),
  }));
  for (const f of changed) {
    const written =
      actor.kind === "token"
        ? tokenFieldWrite(text, f.element, f.index, f.value, actor.id)
        : proposeField(text, { element: f.element, index: f.index }, f.value, provenance);
    if (!written.ok) return undefined;
    candidates.push({
      element: { element: written.field.element, index: written.field.index },
      value: written.field.value,
      provenance: written.field.provenance,
    });
  }

  // Findings: prior ones still about an unchanged field (or the whole record) carry over; the
  // length check is redone by `buildProposal`; changed values get the charset and placement checks.
  const keptKeys = new Set(kept.map(refKey));
  const findings: Finding[] = proposal.findings.filter(
    (f) => f.ruleId !== LENGTH_EXCEEDED && (f.target === null || keptKeys.has(refKey(f.target))),
  );
  findings.push(...placementFindings);
  if (input.charset !== null) {
    for (const f of changed) {
      const outside = charactersOutside(f.value, input.charset);
      if (outside.length > 0) {
        findings.push({
          ruleId: CHARSET_OUTSIDE,
          severity: "reject",
          target: { element: f.element, index: f.index },
          message: `${f.element} has ${outside.length} character(s) outside ${input.charset}. The value is kept in full and needs review.`,
        });
      }
    }
  }

  const built = buildProposal(
    { id: record.id, originalLines: record.originalLines },
    proposal.pack,
    candidates,
    findings,
  );
  // Every candidate came from a valid Proposal or passed `proposeField` above.
  if (built.rejected.length > 0) return undefined;
  return built;
}

export const CHARSET_OUTSIDE = "charset.outside";
export const ELEMENT_UNAVAILABLE = "element.unavailable_in_version";

/**
 * Changed values in elements the version lacks: moved to the next `AdrLine` occurrence when `place`
 * puts them on a line, otherwise left where they are with `element.unavailable_in_version`.
 */
function routeUnavailable(
  all: readonly EditField[],
  changed: readonly EditField[],
  version: MessageVersion,
  form: TargetForm,
  pack: PlacementPack | null,
): { changed: EditField[]; findings: Finding[] } {
  const has = new Set<string>(ELEMENT_MAP[version].elements.map((r) => r.element));
  const missing = changed.filter((f) => f.element !== "AdrLine" && !has.has(f.element));
  if (missing.length === 0) return { changed: [...changed], findings: [] };

  const fields: Partial<Record<StructuredElement, string>> = {};
  for (const f of all) if (f.element !== "AdrLine") fields[f.element] = f.value;
  const adrLine = all
    .filter((f) => f.element === "AdrLine")
    .sort((a, b) => a.index - b.index)
    .map((f) => f.value);
  const placement = place(
    { fields, adrLine },
    version,
    form,
    pack ?? { id: "none", version: "0", messageVersions: {} },
  );
  const refused = new Set(
    placement.findings.filter((p) => p.code === ELEMENT_UNAVAILABLE).map((p) => p.element),
  );
  const used = new Set(all.filter((f) => f.element === "AdrLine").map((f) => f.index));
  const nextLine = () => {
    let i = 0;
    while (used.has(i)) i++;
    used.add(i);
    return i;
  };
  const findings: Finding[] = [];
  const out: EditField[] = [];
  for (const f of changed) {
    if (!missing.includes(f)) out.push(f);
    else if (!refused.has(f.element) && nextFree(used) < ELEMENT_MAX_OCCURS.AdrLine) {
      out.push({ element: "AdrLine", index: nextLine(), value: f.value });
    } else {
      out.push(f);
      findings.push({
        ruleId: ELEMENT_UNAVAILABLE,
        severity: "reject",
        target: { element: f.element, index: f.index },
        message: `${f.element} does not exist in ${version} (${ELEMENT_MAP[version].addressType}); this pack and form allow no AdrLine for it.`,
      });
    }
  }
  return { changed: out, findings };
}

function nextFree(used: ReadonlySet<number>): number {
  let i = 0;
  while (used.has(i)) i++;
  return i;
}

/** The per-item verdict of a bulk approve (M2-17): only an auto-approvable record is approved. */
export type BulkVerdict = "ok" | "conflict" | "forbidden" | "not_auto_approvable";

export function bulkApproveVerdict(input: {
  /** The record, or undefined when the id is not a record of this batch in this workspace. */
  readonly record: { readonly status: RecordStatus; readonly version: number } | undefined;
  readonly proposalVersion: number;
  readonly actor: ReviewActor;
  readonly fourEyes: boolean;
  readonly uploader: string;
}): BulkVerdict {
  const { record, actor } = input;
  if (record === undefined) return "forbidden";
  if (actor.kind === "token" || (input.fourEyes && actor.id === input.uploader)) {
    return "forbidden";
  }
  if (record.version !== input.proposalVersion) return "conflict";
  if (record.status !== "auto_approvable") return "not_auto_approvable";
  return "ok";
}
