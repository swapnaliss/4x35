// The filters line of the review queue (M2-18, review-queue.md "Filters"): one chip per URL filter
// with a remove button, "Clear filters", and a note for a filter the queue cannot apply (the health
// report's before/after buckets). The URL is the only filter state.
import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { IconClose, IconWarning } from "../icons";
import { Button } from "../ui/Button";
import { type FilterParam, type QueueFilter, STATUS_VALUE } from "./model";

function regionName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function FilterChips({
  filter,
  onRemove,
  onClear,
  focusGrid,
}: {
  filter: QueueFilter;
  onRemove: (param: FilterParam) => void;
  onClear: () => void;
  focusGrid: () => void;
}) {
  const t = useT();
  const list = useRef<HTMLUListElement>(null);
  const clear = useRef<HTMLButtonElement>(null);
  const [refocus, setRefocus] = useState<number | null>(null);
  const chips = filter.chips;

  useEffect(() => {
    if (refocus === null) return;
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>("button[data-remove]");
    const next = buttons?.[Math.min(refocus, (buttons?.length ?? 1) - 1)];
    if (next) next.focus();
    else if (clear.current) clear.current.focus();
    else focusGrid();
    setRefocus(null);
  }, [refocus, focusGrid]);

  if (chips.length === 0) return null;

  const labelOf = (c: QueueFilter["chips"][number]): string => {
    if (c.param === "status") {
      const key = STATUS_VALUE[c.value];
      const value = key
        ? t(key)
        : t("reviewQueue.filters.statusValue.unrecognised", { value: c.value });
      return t("reviewQueue.filters.chipStatus", { value });
    }
    if (c.param === "country") {
      if (c.value === "none") return t("reviewQueue.filters.chipCountryNone");
      return t("reviewQueue.filters.chipCountry", {
        name: /^[A-Z]{2}$/.test(c.value) ? regionName(c.value) : c.value,
        code: c.value,
      });
    }
    return t("reviewQueue.filters.chipRule", { ruleId: c.value });
  };
  const notApplied = chips.filter((c) => !c.applied);
  const others = chips.length - notApplied.length;

  return (
    <div className="mt-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <ul
          ref={list}
          data-testid="review-filter-chips"
          aria-label={t("reviewQueue.filters.active")}
          className="flex flex-wrap items-center gap-2"
        >
          {chips.map((c, i) => {
            const label = labelOf(c);
            const text = c.applied ? label : t("reviewQueue.filters.chipNotApplied", { label });
            return (
              <li
                key={c.param}
                data-applied={c.applied}
                className={
                  c.applied
                    ? "inline-flex items-center gap-1 rounded-chip border border-line-strong bg-panel-raised py-0.5 pl-2 text-dense"
                    : "inline-flex items-center gap-1 rounded-chip border border-dashed border-st-warning-line bg-st-warning-bg py-0.5 pl-2 text-dense text-fg"
                }
              >
                {c.applied ? null : <IconWarning aria-hidden="true" className="text-st-warning" />}
                <span>
                  {c.param === "ruleId" ? <RuleText text={text} ruleId={c.value} /> : text}
                </span>
                <button
                  type="button"
                  data-remove=""
                  aria-label={t("reviewQueue.filters.remove", { label: text })}
                  onClick={() => {
                    onRemove(c.param);
                    setRefocus(i);
                  }}
                  className="focus-ring inline-flex min-h-target min-w-target items-center justify-center rounded-chip text-fg-muted hover:text-fg lg:min-h-6 lg:min-w-6"
                >
                  <IconClose aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
        <Button
          ref={clear}
          size="sm"
          variant="ghost"
          data-testid="review-filter-clear"
          onClick={() => {
            onClear();
            focusGrid();
          }}
        >
          {t("reviewQueue.filters.clear")}
        </Button>
      </div>
      {notApplied.length > 0 ? (
        <p
          data-testid="review-filter-not-applied"
          className="flex items-start gap-2 text-dense text-fg"
        >
          <IconWarning aria-hidden="true" className="mt-0.5 shrink-0 text-st-warning" />
          {others > 0
            ? t("reviewQueue.filters.notAvailableOthers")
            : t("reviewQueue.filters.notAvailable")}
        </p>
      ) : null}
    </div>
  );
}

/** Only the rule id in mono, not the whole chip label. */
function RuleText({ text, ruleId }: { text: string; ruleId: string }) {
  const at = text.indexOf(ruleId);
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <code className="font-code">{ruleId}</code>
      {text.slice(at + ruleId.length)}
    </>
  );
}
