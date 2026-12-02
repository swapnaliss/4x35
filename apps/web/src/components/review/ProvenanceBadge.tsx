// A static provenance kind badge for the compact grid row (M2-18): the ProvenanceChip's icon, label,
// colours and border shape (dashed = needs individual approval), without the chip's tooltip and
// popover, so a window of 30 rows stays light. The expanded row uses the full ProvenanceChip.
import { useT } from "../../i18n";
import { cn } from "../../lib/cn";
import {
  NEVER_AUTO_APPROVABLE,
  PROVENANCE_ICON,
  PROVENANCE_STYLE,
  type ProvenanceKind,
} from "../ProvenanceChip";

export function ProvenanceBadge({ kind, className }: { kind: ProvenanceKind; className?: string }) {
  const t = useT();
  const Icon = PROVENANCE_ICON[kind];
  const locked = NEVER_AUTO_APPROVABLE.has(kind);
  return (
    <span
      data-provenance={kind}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-chip border px-1 text-cap font-medium whitespace-nowrap",
        locked ? "border-dashed" : "border-solid",
        PROVENANCE_STYLE[kind],
        className,
      )}
    >
      <Icon aria-hidden="true" />
      <span>{t(`provenance.${kind}.label`)}</span>
    </span>
  );
}
