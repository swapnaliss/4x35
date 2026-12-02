// The 35-column ruler of record detail (M2-19, record-detail.md "Layout" 2): the original lines,
// immutable, NFC as the offsets count them. Text a field used is a focusable button named after the
// field; the focused or hovered field's source span is highlighted (fill + underline) from the pure
// `highlightOf` (property D1). Focusing a span tells the page which field row to light up.
import { useT } from "../../i18n";
import { cn } from "../../lib/cn";
import { highlightOf, type LineRange, rulerLines } from "../../lib/highlight";
import type { FieldRow } from "./model";

const LINE_MAX = 35;

interface Segment {
  text: string;
  start: number;
  owner: FieldRow | null;
  active: boolean;
}

function segmentsOf(
  text: string,
  line: number,
  owned: { row: FieldRow; ranges: LineRange[] }[],
  active: LineRange[],
): Segment[] {
  const ownerAt: (FieldRow | null)[] = Array.from({ length: text.length }, () => null);
  for (const { row, ranges } of owned) {
    for (const r of ranges) {
      if (r.line !== line) continue;
      for (let i = r.start; i < r.end; i++) ownerAt[i] ??= row;
    }
  }
  const activeAt = Array.from({ length: text.length }, (_, i) =>
    active.some((r) => r.line === line && i >= r.start && i < r.end),
  );
  const out: Segment[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = out.at(-1);
    const owner = ownerAt[i] ?? null;
    const isActive = activeAt[i] ?? false;
    if (last && last.owner === owner && last.active === isActive) last.text += text[i];
    else out.push({ text: text[i] ?? "", start: i, owner, active: isActive });
  }
  return out;
}

export function OriginalLines({
  lines,
  rows,
  activeKey,
  lang,
  onFocusRow,
}: {
  lines: readonly string[];
  rows: readonly FieldRow[];
  activeKey: string | null;
  lang?: string | undefined;
  onFocusRow: (key: string | null) => void;
}) {
  const t = useT();
  const shown = rulerLines(lines);
  const owned = rows
    .filter((r) => r.field !== null)
    .map((r) => ({ row: r, ranges: r.field ? highlightOf(lines, r.field.provenance) : [] }))
    .filter((o) => o.ranges.length > 0);
  const active = owned.find((o) => o.row.key === activeKey)?.ranges ?? [];
  return (
    <section aria-labelledby="rd-ruler-title" className="flex flex-col gap-2">
      <h2 id="rd-ruler-title" className="text-lead font-semibold">
        {t("recordDetail.ruler.title")}
      </h2>
      <section
        aria-label={t("recordDetail.ruler.scrollable")}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the scrollable ruler is a keyboard-reachable region at 375 (spec "Accessibility")
        tabIndex={0}
        className="focus-ring overflow-x-auto rounded-control border border-line bg-panel p-2"
      >
        <ol aria-label={t("recordDetail.ruler.label")} className="flex min-w-max flex-col gap-1">
          {shown.map((text, line) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: the four lines are positional and immutable
              key={line}
              data-testid={`ruler-line-${line + 1}`}
              className="flex items-center gap-3"
            >
              <span className="tabular w-12 shrink-0 text-cap text-fg-muted">
                {t("recordDetail.ruler.line", { n: line + 1 })}
              </span>
              <span
                dir="auto"
                lang={lang}
                className="ruler-grid inline-block min-h-7 whitespace-pre font-code text-body"
                style={{ minWidth: `${LINE_MAX}ch` }}
              >
                {segmentsOf(text, line, owned, active).map((s) =>
                  s.owner ? (
                    <button
                      key={s.start}
                      type="button"
                      data-testid={s.active ? "ruler-highlight" : "ruler-span"}
                      data-field={s.owner.key}
                      aria-label={t("recordDetail.ruler.spanButton", {
                        span: s.text,
                        field: `${s.owner.label} (${s.owner.element})`,
                      })}
                      onFocus={() => onFocusRow(s.owner?.key ?? null)}
                      onMouseEnter={() => onFocusRow(s.owner?.key ?? null)}
                      className={cn(
                        "focus-ring -my-1 inline whitespace-pre rounded-chip py-1 underline decoration-1 underline-offset-4",
                        s.active && "bg-span-highlight decoration-2",
                      )}
                    >
                      {s.text}
                    </button>
                  ) : (
                    <span
                      key={s.start}
                      {...(s.active ? { "data-testid": "ruler-highlight" } : {})}
                      className={cn(s.active && "bg-span-highlight underline decoration-2")}
                    >
                      {s.text}
                    </span>
                  ),
                )}
              </span>
              <span
                className={cn(
                  "tabular shrink-0 text-cap",
                  [...text].length > LINE_MAX ? "text-st-fail" : "text-fg-muted",
                )}
              >
                {t("recordDetail.ruler.length", { used: [...text].length })}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </section>
  );
}
