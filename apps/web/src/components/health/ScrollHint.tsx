// Scroll hint (M2-16, docs/design/screens/health-report.md "375" / "768"): shows
// `healthReport.country.scrollHint` above a table whose labelled scroll region is wider than its box
// (`scrollWidth > clientWidth`), re-measured on resize. Nothing shows when the table fits.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";

export function ScrollHint({ children }: { children: ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const region = ref.current?.querySelector<HTMLElement>('[role="region"]');
    if (!region) return;
    const measure = () => setOverflows(region.scrollWidth > region.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(region);
    const table = region.querySelector("table");
    if (table) ro.observe(table);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref}>
      {overflows ? (
        <p data-testid="health-scroll-hint" className="mb-1 text-dense text-fg-muted">
          {t("healthReport.country.scrollHint")}
        </p>
      ) : null}
      {children}
    </div>
  );
}
