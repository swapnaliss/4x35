// The public frame of `/privacy`, `/attributions` and `/accuracy` (M3-12, M3-07; docs/design/screens/
// privacy-and-attributions.md "Frame"): skip link, header with the product name, main, footer with
// the public-pages nav. It never reads a session. Also: the shared `GET /api/v1/legal` query, the
// "On this page" nav and the section wrapper the pages use.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useState } from "react";
import { i18n, useT } from "../i18n";
import { ApiError, type Legal, request } from "../lib/api";
import { cn } from "../lib/cn";

/** One query key for both pages: moving between them reuses the answer. */
export const LEGAL_KEY = ["legal"] as const;
/** The request gives up after this long and shows the error state. */
export const LEGAL_TIMEOUT_MS = 15_000;
/** After this long without an answer, the loading caption says the server is slow. */
export const SLOW_AFTER_MS = 10_000;

export function useLegal() {
  return useQuery({
    queryKey: LEGAL_KEY,
    queryFn: async () => {
      const res = await request("/api/v1/legal", { signal: AbortSignal.timeout(LEGAL_TIMEOUT_MS) });
      return (await res.json()) as Legal;
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** True once `pending` has lasted `SLOW_AFTER_MS`. */
export function useSlow(pending: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!pending) return;
    const id = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(id);
  }, [pending]);
  return slow;
}

/** Refetches once the browser reports it is online again, while the query is in error. */
export function useRetryWhenOnline(isError: boolean, refetch: () => unknown): boolean {
  const [offline, setOffline] = useState(
    () => typeof navigator !== "undefined" && !navigator.onLine,
  );
  useEffect(() => {
    const on = () => {
      setOffline(false);
      if (isError) void refetch();
    };
    const off = () => setOffline(true);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, [isError, refetch]);
  return offline;
}

/** The problem an ErrorState shows for a failed legal query. */
export function legalProblem(error: unknown): unknown {
  return error instanceof ApiError ? error.problem : undefined;
}

const LINK =
  "focus-ring inline-flex min-h-target items-center rounded-control underline lg:min-h-6";

/** The public pages, in footer order. */
export type PublicPage = "privacy" | "attributions" | "accuracy";

/** Privacy, Attributions and Accuracy links; the current page's link is `aria-current="page"`. */
export function LegalLinks({ current, className }: { current?: PublicPage; className?: string }) {
  const t = useT();
  const cls = (me: boolean) =>
    cn(LINK, me ? "font-medium text-fg underline-offset-4" : "text-accent");
  return (
    <nav aria-label={t("publicPage.footer.label")} className={className}>
      <ul className="flex flex-wrap gap-x-4">
        <li>
          <Link
            to="/privacy"
            className={cls(current === "privacy")}
            {...(current === "privacy" ? { "aria-current": "page" as const } : {})}
          >
            {t("appShell.footer.privacy")}
          </Link>
        </li>
        <li>
          <Link
            to="/attributions"
            className={cls(current === "attributions")}
            {...(current === "attributions" ? { "aria-current": "page" as const } : {})}
          >
            {t("appShell.footer.attributions")}
          </Link>
        </li>
        <li>
          <Link
            to="/accuracy"
            className={cls(current === "accuracy")}
            {...(current === "accuracy" ? { "aria-current": "page" as const } : {})}
          >
            {t("appShell.footer.accuracy")}
          </Link>
        </li>
      </ul>
    </nav>
  );
}

function Version() {
  const t = useT();
  const health = useQuery({
    queryKey: ["healthz"],
    queryFn: async () =>
      (await fetch("/healthz")).json() as Promise<{ version: string; commit: string }>,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  if (!health.data || health.data.commit === "unknown") return null;
  return (
    <p className="mt-1">
      {t("appShell.footer.version", {
        version: health.data.version,
        commit: health.data.commit.slice(0, 7),
      })}
    </p>
  );
}

/** Frame of a public page. `aside` is the "On this page" nav (a sticky column at wide widths). */
export function PublicFrame({
  current,
  aside,
  children,
}: {
  current: PublicPage;
  aside: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  // Opening a URL with a hash (e.g. /privacy#ai) lands on that section once it has rendered.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);
  return (
    <>
      <a
        href="#main"
        className="focus-ring sr-only rounded-control bg-panel px-3 py-2 focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50"
      >
        {t("appShell.skipLink.main")}
      </a>
      <header className="sticky top-0 z-30 border-b border-line bg-panel">
        <div className="mx-auto flex min-h-12 w-full max-w-7xl items-center px-4 md:px-6">
          <Link
            to="/sign-in"
            aria-label={t("publicPage.header.home")}
            className="focus-ring inline-flex min-h-target min-w-target items-center rounded-control font-semibold lg:min-h-9"
          >
            {t("app.name")}
          </Link>
        </div>
      </header>
      <div className="mx-auto w-full max-w-7xl px-4 py-6 md:px-6 xl:grid xl:grid-cols-[240px_minmax(0,720px)] xl:gap-10">
        <div className="hidden xl:block">
          <div className="sticky top-18">{aside}</div>
        </div>
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto w-full max-w-[720px] text-body outline-none [overflow-wrap:anywhere] xl:mx-0"
        >
          {children}
        </main>
      </div>
      <footer className="border-t border-line">
        <div className="mx-auto w-full max-w-7xl px-4 py-6 text-cap text-fg-muted md:px-6">
          <LegalLinks current={current} />
          <Version />
        </div>
      </footer>
    </>
  );
}

export interface SectionLink {
  id: string;
  label: string;
}

/** The "On this page" nav: in-page links that move focus to the section heading. */
export function OnThisPage({ links, className }: { links: SectionLink[]; className?: string }) {
  const t = useT();
  const labelId = useId();
  return (
    <nav aria-labelledby={labelId} className={className}>
      <p id={labelId} className="text-dense text-fg-muted">
        {t("publicPage.onThisPage")}
      </p>
      <ul className="mt-1">
        {links.map((l) => (
          <li key={l.id}>
            <a
              href={`#${l.id}`}
              onClick={() => {
                // Let the browser move to the anchor, then put focus on the section's heading.
                setTimeout(() => document.getElementById(`${l.id}-h`)?.focus(), 0);
              }}
              className="focus-ring inline-flex min-h-target items-center rounded-control text-accent underline xl:min-h-8"
            >
              {l.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** A page section: `section#id` with a focusable `h2` (scroll margin clears the sticky header). */
export function Section({
  id,
  title,
  busy,
  children,
}: {
  id: string;
  title: string;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-h`}
      aria-busy={busy || undefined}
      className="mt-8 scroll-mt-20"
    >
      <h2
        id={`${id}-h`}
        tabIndex={-1}
        className="scroll-mt-20 text-lead font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {title}
      </h2>
      <div className="mt-3 flex flex-col gap-3">{children}</div>
    </section>
  );
}

/** A calendar date (UTC) in the page's locale, e.g. "29 Jan 2027". */
export function formatDay(date: Date): string {
  return new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeZone: "UTC" }).format(
    date,
  );
}

/** A calendar date in a `time` element with its ISO value. */
export function DateText({ iso }: { iso: string }) {
  return <time dateTime={iso}>{formatDay(new Date(`${iso.slice(0, 10)}T00:00:00Z`))}</time>;
}
