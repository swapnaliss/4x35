// The fields table of record detail (M2-19, record-detail.md "Layout" 3 and "Edit mode"): one row
// per element occurrence the form and message version allow, with value, provenance, reason and
// length. In edit mode the value becomes an Input with a counter and live findings (length, pack
// charset, mandatory empty) that never block and never cut. Cards below 768px.
import { Fragment } from "react";
import { useT } from "../../i18n";
import type { EditContext, ProposalFinding } from "../../lib/api";
import { cn } from "../../lib/cn";
import { IconEmpty, IconFail, IconWarning } from "../icons";
import { ProvenanceChip, type ProvenanceKind } from "../ProvenanceChip";
import { findingText } from "../review/model";
import { StatusBadge } from "../StatusBadge";
import { Button } from "../ui/Button";
import { type FieldRow, findingsOf, INDIVIDUAL, liveCheck } from "./model";

export interface FieldTableProps {
  rows: readonly FieldRow[];
  context: EditContext;
  findings: readonly ProposalFinding[];
  reasons: Record<string, string>;
  activeKey: string | null;
  onActive: (key: string | null) => void;
  editing: boolean;
  busy: boolean;
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  lang?: string | undefined;
  firstInputRef?: (el: HTMLInputElement | null) => void;
}

const cell = "px-3 py-2 align-top max-md:block max-md:px-0 max-md:py-1";

export function FieldTable(p: FieldTableProps) {
  const t = useT();
  const form = t(
    p.context.form === "hybrid"
      ? "healthReport.header.formHybrid"
      : "healthReport.header.formStructured",
  );
  let firstInput = true;
  return (
    <table className="w-full border-collapse text-dense max-md:block" data-testid="record-fields">
      <caption className="mb-2 text-left text-dense text-fg-muted max-md:block">
        {p.context.messageVersion === null
          ? t("recordDetail.fields.captionNoVersion", { form })
          : t("recordDetail.fields.caption", { form, version: p.context.messageVersion })}
      </caption>
      <thead className="max-md:sr-only">
        <tr className="border-b border-line text-left text-cap text-fg-muted">
          <th scope="col" className="px-3 py-2 font-medium">
            {t("recordDetail.fields.field")}
          </th>
          <th scope="col" className="px-3 py-2 font-medium">
            {t("recordDetail.fields.value")}
          </th>
          <th scope="col" className="px-3 py-2 font-medium">
            {t("recordDetail.fields.provenance")}
          </th>
          <th scope="col" className="px-3 py-2 font-medium max-lg:hidden">
            {t("recordDetail.fields.reason")}
          </th>
          <th scope="col" className="px-3 py-2 font-medium">
            {t("recordDetail.fields.length")}
          </th>
          {p.editing && (
            <th scope="col" className="px-3 py-2 font-medium">
              {t("recordDetail.fields.action")}
            </th>
          )}
        </tr>
      </thead>
      <tbody className="max-md:flex max-md:flex-col max-md:gap-3">
        {p.rows.map((row) => {
          const f = row.field;
          const editable = p.editing && row.editable;
          const value = editable ? (p.values[row.key] ?? f?.value ?? "") : (f?.value ?? "");
          const check = liveCheck(row, value, p.context);
          const kind = f?.provenance.kind as ProvenanceKind | undefined;
          const rowFindings = findingsOf(p.findings, row);
          const over = row.max !== null && check.over;
          const id = `rd-${row.element}-${row.index}`;
          const messages: { id: string; text: string; fail: boolean }[] = [];
          if (editable && over) {
            messages.push({
              id: `${id}-over`,
              text: `${t("recordDetail.findings.overLength", {
                used: check.used,
                element: row.element,
                max: row.max ?? 0,
              })} ${t("recordDetail.edit.overLengthNote")}`,
              fail: true,
            });
          }
          if (editable && check.outside.length > 0) {
            messages.push({
              id: `${id}-charset`,
              text: t("recordDetail.edit.charset", {
                pack: `${p.context.pack.id}@${p.context.pack.version}`,
                chars: check.outside.map((c) => `"${c}"`).join(", "),
              }),
              fail: false,
            });
          }
          const packSaysEmpty = rowFindings.some((fd) => fd.check === "required-elements");
          if (check.mandatoryEmpty && (editable || (!f && !packSaysEmpty))) {
            messages.push({
              id: `${id}-mandatory`,
              text: t("recordDetail.findings.mandatoryEmpty", { element: row.element, form }),
              fail: true,
            });
          }
          const reason = p.reasons[row.key] ?? "";
          const viewMessages = editable ? [] : messages;
          const reasonBody = (
            <>
              <span className="max-md:block max-md:pb-2">
                <span className="sr-only lg:hidden">{t("recordDetail.fields.reason")}: </span>
                {reason}
                {kind && INDIVIDUAL.has(kind) && !editable && (
                  <span className="sr-only"> {t("components.provenanceChip.needsApproval")}</span>
                )}
              </span>
              {!editable &&
                rowFindings.map((fd) => (
                  <span
                    key={`${fd.ruleId}-${fd.message}`}
                    className="mt-1 flex flex-wrap items-start gap-2"
                  >
                    <StatusBadge
                      status={fd.severity === "warn" ? "warning" : "fail"}
                      size="sm"
                      {...(fd.severity === "strip"
                        ? { label: t("healthReport.topRules.severityStrip") }
                        : {})}
                    />
                    <span>{findingText(fd)}</span>
                  </span>
                ))}
              {viewMessages.map((m) => (
                <span key={m.id} className="mt-1 flex flex-wrap items-start gap-2">
                  <StatusBadge status={m.fail ? "fail" : "warning"} size="sm" />
                  <span>{m.text}</span>
                </span>
              ))}
            </>
          );
          const columns = p.editing ? 5 : 4;
          const isFirst = editable && firstInput;
          if (editable) firstInput = false;
          const main = (
            <tr
              key={row.key}
              data-testid={`field-row-${row.element}-${row.index}`}
              data-provenance={kind ?? "empty"}
              data-active={p.activeKey === row.key || undefined}
              tabIndex={p.editing ? undefined : 0}
              onFocus={() => p.onActive(row.key)}
              onMouseEnter={() => p.onActive(row.key)}
              className={cn(
                "focus-ring border-b border-line md:max-lg:border-b-0",
                "max-md:block max-md:rounded-panel max-md:border max-md:bg-panel max-md:p-3",
                p.activeKey === row.key && "bg-row-selected",
              )}
            >
              <th scope="row" id={`${id}-label`} className={cn(cell, "text-left font-medium")}>
                <span className="flex flex-wrap items-baseline gap-2">
                  <span>{row.label}</span>
                  <span className="font-code text-cap text-fg-muted">{row.element}</span>
                </span>
              </th>
              <td className={cell}>
                {editable ? (
                  <div className="flex flex-col gap-1">
                    <input
                      ref={isFirst ? p.firstInputRef : undefined}
                      data-testid={`field-input-${row.element}-${row.index}`}
                      aria-labelledby={`${id}-label`}
                      aria-describedby={[`${id}-counter`, ...messages.map((m) => m.id)].join(" ")}
                      aria-invalid={messages.some((m) => m.fail) || undefined}
                      dir="auto"
                      lang={p.lang}
                      value={value}
                      readOnly={p.busy}
                      onChange={(e) => p.onChange(row.key, e.target.value)}
                      onKeyDown={(e) => {
                        // Plain Enter never saves (spec "Edit mode"); Ctrl+Enter is the page's.
                        if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) e.preventDefault();
                      }}
                      className={cn(
                        "focus-ring min-h-target w-full min-w-48 rounded-control border bg-panel px-3 text-body text-fg lg:min-h-9",
                        messages.some((m) => m.fail) ? "border-st-fail-line" : "border-line-strong",
                      )}
                    />
                    {messages.map((m) => (
                      <p
                        key={m.id}
                        id={m.id}
                        data-testid={m.id.endsWith("-over") ? "finding-length-exceeded" : undefined}
                        className={cn(
                          "flex items-start gap-1 text-dense",
                          m.fail ? "text-st-fail" : "text-st-warning",
                        )}
                      >
                        {m.fail ? (
                          <IconFail className="mt-0.5 shrink-0" />
                        ) : (
                          <IconWarning className="mt-0.5 shrink-0" />
                        )}
                        <span>{m.text}</span>
                      </p>
                    ))}
                  </div>
                ) : f ? (
                  <span dir="auto" lang={p.lang} data-testid="field-value" className="break-words">
                    {f.value}
                  </span>
                ) : (
                  <span
                    data-testid="field-empty"
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-chip border border-dashed border-st-empty-line bg-st-empty-bg px-1.5 text-cap font-medium text-st-empty"
                  >
                    <IconEmpty />
                    {t("recordDetail.fields.leftEmpty")}
                  </span>
                )}
              </td>
              <td className={cell}>
                {kind && !editable && (
                  <span className="flex flex-wrap items-center gap-2">
                    <ProvenanceChip kind={kind} reason={reason} />
                    {f?.origin === "llm" && (
                      <span className="text-cap text-fg-muted">
                        {t("recordDetail.provenance.llm")}
                      </span>
                    )}
                  </span>
                )}
                {kind && editable && (
                  <span className="text-cap text-fg-muted">{t(`provenance.${kind}.label`)}</span>
                )}
              </td>
              <td data-testid="field-reason" className={cn(cell, "text-fg md:max-lg:hidden")}>
                {reasonBody}
              </td>
              <td className={cell}>
                {row.max !== null && (
                  <span
                    id={`${id}-counter`}
                    data-testid="field-length"
                    className={cn(
                      "tabular whitespace-nowrap font-code text-cap",
                      over ? "text-st-fail" : "text-fg-muted",
                    )}
                  >
                    {over && <IconFail className="mr-1 inline" />}
                    <span aria-hidden="true">
                      {t("recordDetail.fields.lengthValue", { used: check.used, max: row.max })}
                    </span>
                    <span className="sr-only">
                      {t("recordDetail.edit.counterLabel", { used: check.used, max: row.max })}
                    </span>
                  </span>
                )}
              </td>
              {p.editing && (
                <td className={cell}>
                  {editable && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={p.busy || value === ""}
                      aria-label={t("recordDetail.edit.leaveEmptyLabel", { field: row.label })}
                      onClick={() => p.onChange(row.key, "")}
                    >
                      {t("recordDetail.actions.leaveEmpty")}
                    </Button>
                  )}
                </td>
              )}
            </tr>
          );
          return (
            <Fragment key={row.key}>
              {main}
              <tr
                className={cn(
                  "hidden border-b border-line md:max-lg:table-row",
                  p.activeKey === row.key && "bg-row-selected",
                )}
                onMouseEnter={() => p.onActive(row.key)}
              >
                <td colSpan={columns} className="px-3 pb-2 align-top text-fg">
                  {reasonBody}
                </td>
              </tr>
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
