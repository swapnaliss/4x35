// One row of the review grid (M2-18, docs/design/screens/review-queue.md "Layout", "Expanded row"):
// select, expand, status, name with party role, country, the original lines, the proposal in
// compact form with a provenance badge per field, the top finding and the confidence band. A card
// below 768px. Expanded (Enter, the chevron or a tap), it shows the original lines with lengths,
// every proposed field with its provenance chip and the findings on it, why it needs review, and
// the row actions. Its proposal comes from `GET …/records/{id}` for rendered rows only.
import { type CSSProperties, memo } from "react";
import { WithCode } from "../../app/ui";
import { useT } from "../../i18n";
import type { ProposalField, ProposalFinding, QueueItem, RecordDetail } from "../../lib/api";
import { cn } from "../../lib/cn";
import { ErrorState } from "../ErrorState";
import { ruleNameKey } from "../health/TopRules";
import { IconChevronDown, IconEmpty, IconFail } from "../icons";
import {
  NEVER_AUTO_APPROVABLE,
  PROVENANCE_ICON,
  PROVENANCE_KINDS,
  PROVENANCE_STYLE,
  ProvenanceChip,
  type ProvenanceKind,
} from "../ProvenanceChip";
import { mandatoryGaps } from "../record/model";
import { StatusBadge } from "../StatusBadge";
import { Button } from "../ui/Button";
import { Skeleton } from "../ui/Skeleton";
import {
  BAND_KEY,
  badgeOf,
  bandOf,
  ELEMENT_MAX,
  elementLabel,
  emptyMandatory,
  findingText,
  INDIVIDUAL,
  isOpen,
  isoSorted,
  langOf,
  reasonKey,
  sortFindings,
} from "./model";
import { ProvenanceBadge } from "./ProvenanceBadge";

export const COLUMN_COUNT = 9;

/** Column template per width: cards, 768 (six columns), 1024+ (nine columns). */
export const GRID_COLUMNS =
  "grid grid-cols-[2.75rem_minmax(0,1fr)] md:grid-cols-[2.75rem_2.75rem_9rem_minmax(0,1.1fr)_minmax(0,1.3fr)_minmax(0,1.5fr)] lg:grid-cols-[2rem_2rem_9rem_minmax(0,1fr)_minmax(0,0.7fr)_minmax(0,1.2fr)_minmax(0,1.6fr)_minmax(0,1fr)_6rem]";

const EDGE: Record<string, string> = {
  pass: "border-l-st-pass-line",
  review: "border-l-st-review-line",
  approved: "border-l-st-approved-line",
  empty: "border-l-st-empty-line",
  running: "border-l-st-running-line",
  fail: "border-l-st-fail-line",
  warning: "border-l-st-warning-line",
};

const isKind = (k: string): k is ProvenanceKind =>
  (PROVENANCE_KINDS as readonly string[]).includes(k);

export interface Conflict {
  currentVersion: number;
  currentStatus: QueueItem["status"];
}

export interface ReviewRowProps {
  item: QueueItem;
  index: number;
  /** Rows in the view (for the row label), or the loaded count while pages remain. */
  total: number;
  start: number;
  pack: string;
  detail: RecordDetail | undefined;
  detailError: unknown;
  focused: boolean;
  selected: boolean;
  expanded: boolean;
  busy: "approve" | "unknown" | null;
  confirming: boolean;
  conflict: Conflict | undefined;
  canOpen: boolean;
  approveBlocked: string | undefined;
  measure: (el: HTMLElement | null) => void;
  onFocusRow: (index: number) => void;
  onToggleSelect: (index: number) => void;
  onToggleExpand: (index: number) => void;
  onApprove: (index: number) => void;
  onUnknown: (index: number) => void;
  onOpen: (index: number) => void;
  onReload: (index: number) => void;
  onRetryDetail: (index: number) => void;
}

/** The top finding's plain name, else its rule id. */
function ruleName(t: ReturnType<typeof useT>, f: { ruleId: string; check?: string }): string {
  const key = ruleNameKey({ ruleId: f.ruleId, check: f.check ?? null });
  return key === "healthReport.ruleName.other" ? f.ruleId : t(key);
}

function regionName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export const ReviewRow = memo(function ReviewRow(p: ReviewRowProps) {
  const t = useT();
  const { item, detail } = p;
  const proposal = detail?.proposal ?? null;
  const badge = badgeOf(item.status);
  const name = item.name ?? "";
  const lang = langOf(item.country, [name, ...item.originalLines].join("\n"));
  const findings = proposal ? sortFindings(proposal.findings) : [];
  // Mandatory elements left empty that no stored finding names: a Fail, as on record detail.
  const gaps = detail
    ? mandatoryGaps(detail.context, proposal?.fields ?? [], proposal?.findings ?? [])
    : [];
  const gapFirst = gaps.length > 0 && findings[0]?.severity !== "reject";
  const top = gapFirst ? undefined : findings[0];
  const gapText = gaps[0] ? t("reviewQueue.grid.mandatoryEmpty", { element: gaps[0] }) : "";
  const findingCount = detail ? findings.length + gaps.length : item.ruleIds.length;
  const individual = proposal
    ? proposal.fields.some((f) => INDIVIDUAL.has(f.provenance.kind))
    : false;
  const band = bandOf(item.confidence);
  const country = item.country
    ? t("reviewQueue.grid.countryValue", { name: regionName(item.country), code: item.country })
    : t("reviewQueue.grid.noCountry");
  const topText = top ? ruleName(t, top) : gapFirst ? gapText : (item.ruleIds[0] ?? "");
  const topPlain = top !== undefined && topText !== top.ruleId;
  const style: CSSProperties = { transform: `translateY(${p.start}px)` };
  const regionId = `review-region-${item.id}`;
  const label = t("reviewQueue.grid.rowLabel", {
    index: p.index + 1,
    total: p.total,
    status: t(badge.key),
    name,
    country,
    findings:
      findingCount === 0
        ? t("reviewQueue.grid.noFindings")
        : t("reviewQueue.grid.findingsCount", { count: findingCount, top: topText }),
    confidence: t(BAND_KEY[band]),
    attention: individual ? t("reviewQueue.grid.rowAttention") : "",
    selected: p.selected ? t("reviewQueue.grid.rowSelected") : t("reviewQueue.grid.rowNotSelected"),
  });

  const topFinding =
    findingCount === 0 ? (
      <span className="text-fg-muted">{t("reviewQueue.grid.noFindings")}</span>
    ) : gapFirst ? (
      <span className="flex flex-wrap items-center gap-1">
        <StatusBadge status="fail" size="sm" />
        <span className="break-words">{gapText}</span>
        {findingCount > 1 ? (
          <span className="text-fg-muted">
            {t("reviewQueue.grid.moreFindings", { count: findingCount - 1 })}
          </span>
        ) : null}
      </span>
    ) : top ? (
      <span className="flex flex-wrap items-center gap-1">
        <StatusBadge status={top.severity === "reject" ? "fail" : "warning"} size="sm" />
        {topPlain ? (
          <span className="break-words">{topText}</span>
        ) : (
          <code className="font-code [overflow-wrap:anywhere]">{topText}</code>
        )}
        {findingCount > 1 ? (
          <span className="text-fg-muted">
            {t("reviewQueue.grid.moreFindings", { count: findingCount - 1 })}
          </span>
        ) : null}
      </span>
    ) : (
      <code className="font-code break-words">{topText}</code>
    );
  const confidence = <span>{t(BAND_KEY[band])}</span>;

  return (
    // biome-ignore lint/a11y/useSemanticElements: an ARIA grid row (the grid is windowed divs)
    // biome-ignore lint/a11y/useKeyWithClickEvents: the grid's keys are handled by the page (j/k/Enter)
    <div
      role="row"
      ref={p.measure}
      data-window-key={item.id}
      data-row-index={p.index}
      data-testid={`review-row-${item.id}`}
      data-status={item.status}
      aria-rowindex={p.index + 2}
      aria-selected={p.selected}
      aria-label={label}
      tabIndex={p.focused ? 0 : -1}
      onFocus={() => {
        if (!p.focused) p.onFocusRow(p.index);
      }}
      onClick={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest("button, a, input, label, [data-region]")) return;
        p.onFocusRow(p.index);
        e.currentTarget.focus({ preventScroll: true });
        // A tap on a card (375) expands it in place.
        if (window.matchMedia("(max-width: 767px)").matches) p.onToggleExpand(p.index);
      }}
      style={style}
      className={cn(
        GRID_COLUMNS,
        "absolute top-0 left-0 w-full items-start gap-x-3 gap-y-1 border-b border-l-[3px] border-line px-2 py-2 text-dense outline-none",
        "max-md:min-h-[5.5rem]",
        "focus:shadow-[inset_0_0_0_2px_var(--color-focus)]",
        EDGE[badge.status],
        p.selected ? "bg-row-selected" : "bg-panel hover:bg-row-hover",
        p.focused && "z-[1]",
      )}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: grid cell */}
      <div role="gridcell" tabIndex={-1} className="row-span-6 md:row-span-1">
        <label className="-m-2.5 inline-flex min-h-target min-w-target cursor-pointer items-center justify-center lg:-m-1 lg:min-h-6 lg:min-w-6">
          <input
            type="checkbox"
            tabIndex={-1}
            checked={p.selected}
            onChange={() => p.onToggleSelect(p.index)}
            aria-label={t("reviewQueue.grid.select")}
            data-testid={`review-row-${item.id}-select`}
            className="size-5 accent-[var(--color-primary)] lg:size-4"
          />
        </label>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: grid cell */}
      <div role="gridcell" tabIndex={-1} className="absolute top-2 right-3 md:static">
        <button
          type="button"
          tabIndex={-1}
          aria-expanded={p.expanded}
          aria-controls={p.expanded ? regionId : undefined}
          aria-label={t(
            p.expanded ? "reviewQueue.expand.toggleClose" : "reviewQueue.expand.toggleOpen",
            {
              name,
            },
          )}
          onClick={() => {
            p.onFocusRow(p.index);
            p.onToggleExpand(p.index);
          }}
          className="focus-ring -m-2.5 inline-flex min-h-target min-w-target items-center justify-center rounded-control text-fg-muted hover:text-fg lg:-m-1 lg:min-h-6 lg:min-w-6"
        >
          <IconChevronDown aria-hidden="true" className={cn(!p.expanded && "-rotate-90")} />
        </button>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: grid cell */}
      <div role="gridcell" tabIndex={-1} className="flex flex-wrap items-center gap-2">
        <StatusBadge status={badge.status} label={t(badge.key)} size="sm" />
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: grid cell */}
      <div role="gridcell" tabIndex={-1} className="min-w-0">
        <span dir="auto" lang={lang} className="font-medium break-words text-fg">
          {name}
        </span>
        {item.partyRole !== "party" ? (
          <span className="block text-cap text-fg-muted">
            {t("reviewQueue.grid.partyRole", { role: item.partyRole })}
          </span>
        ) : null}
        <span className="block text-fg-muted lg:hidden">{country}</span>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: grid cell */}
      <div role="gridcell" tabIndex={-1} className="hidden min-w-0 lg:block">
        {country}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: grid cell */}
      <div role="gridcell" tabIndex={-1} className="min-w-0">
        <span className="flex flex-col">
          {item.originalLines
            .filter((l) => l.trim().length > 0)
            .map((line, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
              <span key={i} dir="auto" lang={lang} className="font-code break-words">
                {line}
              </span>
            ))}
        </span>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: grid cell */}
      <div role="gridcell" tabIndex={-1} className="min-w-0">
        <CompactProposal detail={detail} lang={lang} failed={p.detailError !== null} />
        <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-fg-muted lg:hidden">
          {topFinding}
          <span>{t("reviewQueue.expand.confidence", { band: t(BAND_KEY[band]) })}</span>
        </span>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: grid cell */}
      <div role="gridcell" tabIndex={-1} className="hidden min-w-0 lg:block">
        {topFinding}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: grid cell */}
      <div role="gridcell" tabIndex={-1} className="hidden lg:block">
        {confidence}
      </div>
      {p.expanded || p.conflict ? (
        // biome-ignore lint/a11y/useSemanticElements: grid cell spanning the row
        <div
          role="gridcell"
          tabIndex={-1}
          id={regionId}
          data-region=""
          aria-colspan={COLUMN_COUNT}
          data-testid={`review-row-${item.id}-expanded`}
          className="col-span-full mt-1 min-w-0 md:col-start-3"
        >
          <Region {...p} findings={findings} lang={lang} />
        </div>
      ) : null}
    </div>
  );
});

function CompactProposal({
  detail,
  lang,
  failed,
}: {
  detail: RecordDetail | undefined;
  lang: string | undefined;
  failed: boolean;
}) {
  const t = useT();
  if (!detail) {
    return failed ? (
      <span className="text-fg-muted">{t("reviewQueue.grid.originalLines")}</span>
    ) : (
      <Skeleton variant="text" className="min-h-5 max-w-40" />
    );
  }
  const proposal = detail.proposal;
  const fields = proposal ? isoSorted(proposal.fields) : [];
  const empty =
    detail && proposal
      ? [
          ...emptyMandatory(proposal.findings),
          ...mandatoryGaps(detail.context, proposal.fields, proposal.findings),
        ]
      : [];
  return (
    <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
      {fields.map((f) => (
        <Token key={`${f.element}-${f.index}`} field={f} lang={lang} />
      ))}
      {empty.map((el) => (
        <span key={el} className="inline-flex items-center gap-1 text-fg">
          <IconEmpty aria-hidden="true" className="text-st-empty" />
          {t("reviewQueue.grid.mandatoryEmpty", { element: el })}
        </span>
      ))}
      {fields.length === 0 && empty.length === 0 ? (
        <span className="text-fg-muted">{t("reviewQueue.expand.noFields")}</span>
      ) : null}
    </span>
  );
}

/** One proposed value: element (mono, muted), value (mono), then its provenance badge. */
function Token({ field, lang }: { field: ProposalField; lang: string | undefined }) {
  const t = useT();
  const kind = field.provenance.kind;
  const full = NEVER_AUTO_APPROVABLE.has(kind) || kind === "human";
  const Icon = PROVENANCE_ICON[kind];
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1">
      <code className="font-code text-cap text-fg-muted">{field.element}</code>
      <span dir="auto" lang={lang} className="min-w-0 font-code [overflow-wrap:anywhere] text-fg">
        {field.value}
      </span>
      {full ? (
        <ProvenanceBadge kind={kind} />
      ) : (
        <span
          data-provenance={kind}
          className={cn(
            "inline-flex shrink-0 items-center rounded-chip border border-solid p-0.5",
            PROVENANCE_STYLE[kind],
          )}
        >
          <Icon aria-hidden="true" />
          <span className="sr-only">{t(`provenance.${kind}.label`)}</span>
        </span>
      )}
    </span>
  );
}

/** The provenance reason for the chip: the span's text where the kind carries one. */
function provenanceReason(
  t: ReturnType<typeof useT>,
  field: ProposalField,
  lines: readonly string[],
): string {
  const text = lines.join("\n");
  const pv = field.provenance as ProposalField["provenance"] & {
    span?: { start: number; end: number };
    source?: { start: number; end: number };
    transform?: { id: string; version: number };
  };
  if (pv.kind === "span" && pv.span) {
    return t("provenance.span.description", { span: text.slice(pv.span.start, pv.span.end) });
  }
  if (pv.kind === "transform" && pv.source && pv.transform) {
    return t("provenance.transform.description", {
      span: text.slice(pv.source.start, pv.source.end),
      transform: pv.transform.id,
      version: pv.transform.version,
    });
  }
  return t(`provenance.${pv.kind}.label`);
}

function FindingLine({ f }: { f: ProposalFinding }) {
  const t = useT();
  return (
    <span className="flex flex-col gap-0.5">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <StatusBadge status={f.severity === "reject" ? "fail" : "warning"} size="sm" />
        {ruleName(t, f) !== f.ruleId ? <span className="font-medium">{ruleName(t, f)}</span> : null}
        <code className="font-code text-cap text-fg-muted">{f.ruleId}</code>
      </span>
      <span dir="auto">{findingText(f)}</span>
    </span>
  );
}

function Region(p: ReviewRowProps & { findings: ProposalFinding[]; lang: string | undefined }) {
  const t = useT();
  const { item, detail } = p;
  const proposal = detail?.proposal ?? null;
  const tab = p.focused ? 0 : -1;
  const open = isOpen(item.status);
  const fields = proposal ? isoSorted(proposal.fields) : [];
  const empty =
    detail && proposal
      ? [
          ...emptyMandatory(proposal.findings),
          ...mandatoryGaps(detail.context, proposal.fields, proposal.findings),
        ]
      : [];
  const placed = (f: ProposalFinding) =>
    f.target !== null &&
    (fields.some((x) => x.element === f.target?.element && x.index === f.target.index) ||
      empty.includes(f.target.element));
  const recordLevel = p.findings.filter((f) => !placed(f));
  const band = bandOf(item.confidence);

  const conflict = p.conflict ? (
    <div
      data-testid={`review-conflict-${item.id}`}
      className="mb-3 flex flex-col items-start gap-2 rounded-control border border-st-warning-line bg-st-warning-bg p-3 text-fg md:flex-row md:items-center"
    >
      <StatusBadge status="warning" size="sm" />
      <span className="min-w-0 flex-1">
        {t("reviewQueue.error.conflict", {
          status: t(badgeOf(p.conflict.currentStatus).key),
          version: p.conflict.currentVersion,
        })}
      </span>
      <Button
        size="sm"
        variant="secondary"
        tabIndex={tab}
        data-testid={`review-load-latest-${item.id}`}
        onClick={() => p.onReload(p.index)}
      >
        {t("reviewQueue.error.loadLatest")}
      </Button>
    </div>
  ) : null;

  if (!p.expanded) return <div className="pb-1">{conflict}</div>;

  return (
    <div className="border-t border-line bg-surface pt-3 pb-1">
      {conflict}
      {!detail && p.detailError !== null ? (
        <div className="mb-3">
          <ErrorState
            problem={p.detailError}
            headingLevel={3}
            onRetry={() => p.onRetryDetail(p.index)}
          />
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[3fr_6fr_3fr]">
        <section>
          <h3 className="text-dense font-semibold">{t("reviewQueue.expand.original")}</h3>
          <ol className="mt-1 flex flex-col gap-1">
            {item.originalLines.map((line, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
              <li key={i} className="flex flex-col">
                <span className="text-cap text-fg-muted">
                  {t("reviewQueue.expand.line", { n: i + 1 })}
                </span>
                <span className="flex items-baseline justify-between gap-3">
                  <span
                    dir="auto"
                    lang={p.lang}
                    className="min-w-0 font-code break-words whitespace-pre-wrap"
                  >
                    {line}
                  </span>
                  <span className="shrink-0 text-cap text-fg-muted tabular">
                    {t("reviewQueue.evidence.lineLength", { used: line.length })}
                  </span>
                </span>
                {line.length > 35 ? (
                  <span className="flex items-center gap-1 text-cap text-st-fail">
                    <IconFail aria-hidden="true" />
                    {t("reviewQueue.expand.lineOver", { used: line.length })}
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
        <section>
          <h3 className="text-dense font-semibold">{t("reviewQueue.evidence.fields")}</h3>
          {!detail ? (
            p.detailError === null ? (
              <div className="mt-1 flex flex-col gap-2" aria-busy="true">
                <span className="text-cap text-fg-muted">{t("reviewQueue.expand.loading")}</span>
                <Skeleton variant="text" />
                <Skeleton variant="text" />
              </div>
            ) : null
          ) : fields.length === 0 && empty.length === 0 ? (
            <p className="mt-1 text-fg-muted">{t("reviewQueue.expand.noFields")}</p>
          ) : (
            <ul className="mt-1 flex flex-col divide-y divide-line">
              {fields.map((f) => {
                const max = ELEMENT_MAX[f.element];
                const over = max !== undefined && f.value.length > max;
                const needs = INDIVIDUAL.has(f.provenance.kind);
                const on = p.findings.filter(
                  (x) => x.target?.element === f.element && x.target.index === f.index,
                );
                return (
                  <li
                    key={`${f.element}-${f.index}`}
                    className={cn(
                      "flex flex-col gap-1 py-2",
                      p.confirming &&
                        needs &&
                        "rounded-control outline-2 outline-[var(--color-focus)] outline-solid",
                    )}
                  >
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-medium">{elementLabel(f.element, f.index)}</span>
                      <code className="font-code text-cap text-fg-muted">{f.element}</code>
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <span dir="auto" lang={p.lang} className="font-code break-words text-fg">
                        {f.value}
                      </span>
                      {max !== undefined ? (
                        <span className="text-cap text-fg-muted tabular">
                          {t("reviewQueue.expand.fieldLength", { used: f.value.length, max })}
                        </span>
                      ) : null}
                      {isKind(f.provenance.kind) ? (
                        <ProvenanceChip
                          kind={f.provenance.kind}
                          reason={provenanceReason(t, f, item.originalLines)}
                          tabIndex={tab}
                        />
                      ) : null}
                    </span>
                    {over ? (
                      <span className="flex items-center gap-1 text-cap text-st-fail">
                        <IconFail aria-hidden="true" />
                        {t("reviewQueue.expand.fieldOver", {
                          used: f.value.length,
                          element: f.element,
                          max: max ?? 0,
                        })}
                      </span>
                    ) : null}
                    {needs ? (
                      <span className="text-cap font-medium text-fg">
                        {t("reviewQueue.expand.needsIndividual")}
                      </span>
                    ) : null}
                    {on.map((x, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: findings are positional
                      <FindingLine key={i} f={x} />
                    ))}
                  </li>
                );
              })}
              {empty.map((el) => (
                <li key={`empty-${el}`} className="flex flex-col gap-1 py-2">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium">{elementLabel(el, 0)}</span>
                    <code className="font-code text-cap text-fg-muted">{el}</code>
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <StatusBadge status="empty" size="sm" />
                    <span>{t("reviewQueue.expand.leftEmpty")}</span>
                  </span>
                  {p.findings
                    .filter((x) => x.target?.element === el)
                    .map((x, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: findings are positional
                      <FindingLine key={i} f={x} />
                    ))}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <h3 className="text-dense font-semibold">{t("reviewQueue.expand.why")}</h3>
          {proposal && proposal.reasons.length > 0 ? (
            <ul className="mt-1 flex list-disc flex-col gap-1 pl-5">
              {proposal.reasons.map((r) => {
                const key = reasonKey(r);
                return (
                  <li key={r} data-reason={r}>
                    {key ? (
                      <WithCode text={t(key as Parameters<typeof t>[0], { pack: p.pack })} />
                    ) : (
                      <ReasonFallback code={r} />
                    )}
                  </li>
                );
              })}
            </ul>
          ) : detail ? (
            <p className="mt-1 text-fg-muted">{t("reviewQueue.expand.noReasons")}</p>
          ) : null}
          {recordLevel.length > 0 ? (
            <>
              <h4 className="mt-3 text-dense font-semibold">
                {t("reviewQueue.expand.findingsRecord")}
              </h4>
              <ul className="mt-1 flex flex-col gap-2">
                {recordLevel.map((f, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: findings are positional
                  <li key={i}>
                    <FindingLine f={f} />
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <p className="mt-3">{t("reviewQueue.expand.confidence", { band: t(BAND_KEY[band]) })}</p>
          <p className="text-cap text-fg-muted">{t("reviewQueue.grid.confidenceHint")}</p>
          <p className="mt-2 text-fg-muted">
            <WithCode text={t("reviewQueue.expand.scope", { pack: p.pack })} />
          </p>
        </section>
      </div>
      {p.confirming ? (
        <p data-testid={`review-confirm-${item.id}`} className="mt-3 font-medium text-fg">
          <ConfirmLine text={confirmText(t, proposal?.fields ?? [])} />
        </p>
      ) : null}
      <div className="mt-3 flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
        {open ? (
          <>
            <Button
              size="sm"
              tabIndex={tab}
              aria-keyshortcuts="a"
              loading={p.busy === "approve"}
              {...(p.approveBlocked ? { disabledReason: p.approveBlocked } : {})}
              onClick={() => p.onApprove(p.index)}
              data-testid="review-approve"
            >
              {p.busy === "approve"
                ? t("reviewQueue.actions.approving")
                : p.confirming
                  ? t("reviewQueue.actions.confirmApprove")
                  : t("reviewQueue.actions.approve")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              tabIndex={tab}
              aria-keyshortcuts="u"
              loading={p.busy === "unknown"}
              onClick={() => p.onUnknown(p.index)}
              data-testid="review-unknown"
            >
              {p.busy === "unknown"
                ? t("reviewQueue.actions.markingUnknown")
                : t("reviewQueue.actions.markUnknown")}
            </Button>
          </>
        ) : item.status === "already_valid" ? (
          <p className="text-fg-muted">{t("reviewQueue.expand.alreadyValid", { pack: p.pack })}</p>
        ) : (
          <p className="text-fg-muted">
            {t("reviewQueue.expand.decided", { status: t(badgeOf(item.status).key) })}
          </p>
        )}
        {p.canOpen ? (
          <Button
            size="sm"
            variant="ghost"
            tabIndex={tab}
            aria-keyshortcuts="e"
            onClick={() => p.onOpen(p.index)}
            data-testid="review-open"
          >
            {t("reviewQueue.actions.openRecord")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function ReasonFallback({ code }: { code: string }) {
  const t = useT();
  const [before, after] = t("reviewQueue.reason.fallback", { code: "\u0000" }).split("\u0000");
  return (
    <>
      {before}
      <code className="font-code">{code}</code>
      {after}
    </>
  );
}

/** Stands in for the key in the confirm line, so the line can show it as `<kbd>a</kbd>`. */
const KEY_MARK = "\u0001";
/** The approve shortcut (a key, not copy). */
const APPROVE_KEY = "a";

function confirmText(t: ReturnType<typeof useT>, fields: readonly ProposalField[]): string {
  const f = fields.find((x) => INDIVIDUAL.has(x.provenance.kind));
  if (!f) return t("reviewQueue.actions.confirmIndividualGeneric", { key: KEY_MARK });
  return t("reviewQueue.actions.confirmIndividual", {
    key: KEY_MARK,
    // Running text: the kind label in lower case ("dataset match", not "Dataset match").
    kind: t(`provenance.${f.provenance.kind}.label`).toLocaleLowerCase(),
    element: f.element,
  });
}

/** The confirm line with the key it asks for as a keycap. */
function ConfirmLine({ text }: { text: string }) {
  const parts = text.split(KEY_MARK);
  return (
    <>
      {parts.map((part, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the parts are positional
        <span key={i}>
          {i > 0 ? (
            <kbd className="rounded-chip border border-line-strong bg-panel-raised px-1.5 font-code text-cap">
              {APPROVE_KEY}
            </kbd>
          ) : null}
          {part}
        </span>
      ))}
    </>
  );
}
