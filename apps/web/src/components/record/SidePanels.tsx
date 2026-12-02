// Findings and history of record detail (M2-19, record-detail.md "Layout" 4 and 5). Findings name
// the pack they were checked against, never what a bank will do; the history is the append-only
// decision list, newest last, closed by the line of the proposal now shown.
import { useT } from "../../i18n";
import type { ProposalFinding, RecordDecision } from "../../lib/api";
import { elementLabel, findingText, sortFindings } from "../review/model";
import { StatusBadge } from "../StatusBadge";
import { actorName } from "./model";

export function FindingsList({
  findings,
  pack,
  gaps = [],
  form = "",
}: {
  findings: readonly ProposalFinding[];
  pack: string;
  /** Mandatory elements left empty that no stored finding names (`mandatoryGaps`). */
  gaps?: readonly string[];
  form?: string;
}) {
  const t = useT();
  const sorted = sortFindings(findings);
  return (
    <section aria-labelledby="rd-findings-title" className="flex flex-col gap-2">
      <h2 id="rd-findings-title" className="text-lead font-semibold">
        {t("recordDetail.findings.title")}
      </h2>
      <p data-testid="findings-checked-against" className="text-dense text-fg-muted">
        {t("recordDetail.findings.checkedAgainst", { pack })}
      </p>
      {sorted.length === 0 && gaps.length === 0 ? (
        <p className="text-dense">{t("recordDetail.findings.none", { pack })}</p>
      ) : (
        <ul className="flex flex-col gap-2" data-testid="record-findings">
          {sorted.map((f, i) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: findings have no id; order is stable
              key={i}
              data-rule={f.ruleId}
              className="flex flex-col gap-1 rounded-control border border-line bg-panel p-2"
            >
              <span className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  status={f.severity === "warn" ? "warning" : "fail"}
                  size="sm"
                  {...(f.severity === "strip"
                    ? { label: t("healthReport.topRules.severityStrip") }
                    : {})}
                />
                <span className="font-code text-cap text-fg-muted">
                  {t("recordDetail.findings.rule", { ruleId: f.ruleId })}
                </span>
              </span>
              <span className="text-dense">{findingText(f)}</span>
              {f.target && (
                <a
                  href={`#rd-${f.target.element}-${f.target.index}-label`}
                  className="focus-ring w-fit rounded-control text-dense text-accent underline"
                >
                  {t("recordDetail.findings.element", {
                    element: elementLabel(f.target.element, f.target.index),
                  })}
                </a>
              )}
            </li>
          ))}
          {gaps.map((element) => (
            <li
              key={`gap-${element}`}
              data-rule="mandatory-empty"
              className="flex flex-col gap-1 rounded-control border border-line bg-panel p-2"
            >
              <span className="flex flex-wrap items-center gap-2">
                <StatusBadge status="fail" size="sm" />
              </span>
              <span className="text-dense">
                {t("recordDetail.findings.mandatoryEmpty", { element, form })}
              </span>
              <a
                href={`#rd-${element}-0-label`}
                className="focus-ring w-fit rounded-control text-dense text-accent underline"
              >
                {t("recordDetail.findings.element", { element: elementLabel(element, 0) })}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function HistoryList({
  decisions,
  meId,
  proposal,
  formatTime,
}: {
  decisions: readonly RecordDecision[];
  meId: string;
  proposal: { createdAt: string; pack: string; version: number } | null;
  formatTime: (iso: string) => string;
}) {
  const t = useT();
  const line = (d: RecordDecision) => {
    const name = actorName(d, meId);
    const time = formatTime(d.at);
    switch (d.action) {
      case "approve":
        return t("recordDetail.history.approved", { name, time });
      case "edit":
        return t("recordDetail.history.edited", {
          name,
          time,
          elements: [...new Set((d.fields ?? []).map((f) => f.element))].join(", "),
        });
      case "unknown":
        return t("recordDetail.history.unknown", { name, time });
      default:
        return t("recordDetail.history.reopened", { name, time });
    }
  };
  return (
    <section aria-labelledby="rd-history-title" className="flex flex-col gap-2">
      <h2 id="rd-history-title" className="text-lead font-semibold">
        {t("recordDetail.history.title")}
      </h2>
      <ol className="flex flex-col gap-1 text-dense" data-testid="record-history">
        {decisions.length === 0 && (
          <li className="text-fg-muted">{t("recordDetail.history.none")}</li>
        )}
        {decisions.map((d) => (
          <li key={d.id} data-action={d.action}>
            {line(d)}
          </li>
        ))}
        {proposal && (
          <li className="text-fg-muted">
            {t("recordDetail.history.proposed", {
              version: proposal.version,
              time: formatTime(proposal.createdAt),
              pack: proposal.pack,
            })}
          </li>
        )}
      </ol>
    </section>
  );
}
