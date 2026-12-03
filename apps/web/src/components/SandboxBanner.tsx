import { useT } from "../i18n";
import { cn } from "../lib/cn";
import { IconWarning } from "./icons";

export interface SandboxBannerProps {
  /** The current membership's `isSandbox`: nothing renders for any other workspace. */
  sandbox: boolean;
  className?: string;
}

/**
 * The judge-sandbox note (M3-09, `docs/design/screens/app-shell.md`): a fact about the data, not
 * dismissable. It sits in normal flow at the top of the header landmark (never sticky or fixed, so
 * it cannot cover a focused element, WCAG 2.2 SC 2.4.11), aligned to the content gutter, with the
 * warning icon and text on the warning background (AA contrast). Wraps, never truncates.
 */
export function SandboxBanner({ sandbox, className }: SandboxBannerProps) {
  const t = useT();
  if (!sandbox) return null;
  return (
    <div
      role="note"
      data-testid="sandbox-banner"
      className={cn("border-b border-st-warning-line bg-st-warning-bg text-dense", className)}
    >
      <p className="mx-auto flex w-full max-w-7xl items-start gap-2 px-4 py-2 md:px-6">
        <IconWarning className="mt-0.5 shrink-0 text-st-warning" aria-hidden="true" />
        <span>{t("appShell.sandbox.banner")}</span>
      </p>
    </div>
  );
}
