// The app shell of every signed-in route (M1-07, docs/design/screens/app-shell.md "Thin slice"):
// skip link, sandbox banner, top bar (home, workspace name or switcher, account disclosure),
// breadcrumb, main, footer. Pages render inside it with the session it loaded.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { ErrorState } from "../components/ErrorState";
import { IconChevronDown, IconWarning } from "../components/icons";
import { Button } from "../components/ui/Button";
import { Select } from "../components/ui/Select";
import { Skeleton } from "../components/ui/Skeleton";
import { useT } from "../i18n";
import { ApiError, api, type Me, type Membership } from "../lib/api";
import { LegalLinks } from "./public";
import { useMe, useSignInRedirect } from "./session";
import { PageHeading, rememberWorkspace, useRoleWord } from "./ui";

const MeContext = createContext<Me | null>(null);
/** The session inside the shell (never null there). */
export function useSession(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error("useSession outside the shell");
  return me;
}

export interface Crumb {
  label: ReactNode;
  to?: string;
}

function AccountMenu({ me, membership }: { me: Me; membership?: Membership }) {
  const t = useT();
  const roleWord = useRoleWord();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={t("appShell.userMenu.label", { name: me.user.email })}
        onClick={() => setOpen((o) => !o)}
        className="focus-ring inline-flex min-h-target min-w-target items-center justify-center gap-2 rounded-control px-2 text-dense hover:bg-row-hover lg:min-h-9"
      >
        <span className="hidden max-w-64 truncate md:inline" aria-hidden="true">
          {me.user.email}
        </span>
        <IconChevronDown aria-hidden="true" />
      </button>
      {open ? (
        <div
          id={panelId}
          className="absolute right-0 z-40 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-panel border border-line bg-panel-raised p-4 shadow-float"
        >
          <p className="text-dense break-all">
            {t("appShell.userMenu.signedInAs", { email: me.user.email })}
          </p>
          {membership ? (
            <>
              <p className="mt-1 text-dense text-fg-muted md:hidden">{membership.workspaceName}</p>
              <p className="mt-1 text-dense text-fg-muted">
                {t("appShell.userMenu.role", {
                  role:
                    membership.role === "owner"
                      ? t("workspaceAdmin.invite.roleOwner")
                      : t("workspaceAdmin.invite.roleReviewer"),
                })}
              </p>
            </>
          ) : null}
          <div className="mt-3 flex flex-col gap-2">
            <Link
              to="/workspaces/new"
              className="focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
              onClick={() => setOpen(false)}
            >
              {t("appShell.userMenu.createWorkspace")}
            </Link>
            <Button
              variant="secondary"
              loading={signingOut}
              onClick={() => {
                setSigningOut(true);
                void api
                  .logout()
                  .catch(() => undefined)
                  .finally(() => {
                    qc.removeQueries();
                    void navigate({ to: "/sign-in", search: {} });
                  });
              }}
            >
              {t("appShell.userMenu.signOut")}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function WorkspacePicker({ me, current }: { me: Me; current: Membership }) {
  const t = useT();
  const navigate = useNavigate();
  if (me.memberships.length < 2) {
    return <span className="text-dense font-medium">{current.workspaceName}</span>;
  }
  return (
    <Select
      label={t("appShell.topBar.switchWorkspace")}
      value={current.workspaceId}
      options={[...me.memberships]
        .sort((a, b) => a.workspaceName.localeCompare(b.workspaceName))
        .map((m) => ({ value: m.workspaceId, label: m.workspaceName }))}
      onValueChange={(id) => {
        rememberWorkspace(id);
        void navigate({ to: "/w/$workspaceId", params: { workspaceId: id } });
      }}
    />
  );
}

function Footer() {
  const t = useT();
  const health = useQuery({
    queryKey: ["healthz"],
    queryFn: async () =>
      (await fetch("/healthz")).json() as Promise<{ version: string; commit: string }>,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  return (
    <footer className="mx-auto w-full max-w-7xl px-4 py-6 text-cap text-fg-muted md:px-6">
      <p>{t("appShell.footer.retention")}</p>
      <LegalLinks className="mt-1" />
      {health.data && health.data.commit !== "unknown" ? (
        <p className="mt-1">
          {t("appShell.footer.version", {
            version: health.data.version,
            commit: health.data.commit.slice(0, 7),
          })}
        </p>
      ) : null}
    </footer>
  );
}

export function LoadingSession() {
  const t = useT();
  return (
    <main id="main" className="mx-auto max-w-md p-6" aria-busy="true">
      <h1 className="sr-only">{t("appShell.loading.session")}</h1>
      <p aria-hidden="true" className="text-dense text-fg-muted">
        {t("appShell.loading.session")}
      </p>
      <Skeleton variant="text" className="mt-3" />
      <Skeleton variant="text" className="mt-2" />
    </main>
  );
}

/**
 * Loads the session and renders the frame. `workspaceId` selects the current membership; when the
 * user is not a member of it, the page shows "This workspace does not exist…".
 */
export function Shell({
  workspaceId,
  crumbs,
  children,
  narrow,
  wide,
}: {
  workspaceId?: string;
  crumbs?: Crumb[];
  children: ReactNode;
  narrow?: boolean;
  /** M2-18: the review queue opts out of the 1280px max width. */
  wide?: boolean;
}) {
  const t = useT();
  const me = useMe();
  const redirect = useSignInRedirect();
  const unauthorized = me.error instanceof ApiError && me.error.status === 401;
  useEffect(() => {
    if (unauthorized) redirect(false);
  }, [unauthorized, redirect]);
  const membership = me.data?.memberships.find((m) => m.workspaceId === workspaceId);
  useEffect(() => {
    if (membership) rememberWorkspace(membership.workspaceId);
  }, [membership]);

  if (me.isPending || unauthorized) return <LoadingSession />;
  if (me.isError) {
    return (
      <main id="main" className="mx-auto max-w-md p-6">
        <ErrorState
          problem={me.error instanceof ApiError ? me.error.problem : undefined}
          onRetry={() => void me.refetch()}
          retrying={me.isFetching}
          headingLevel={1}
        />
      </main>
    );
  }
  const session = me.data;
  const missing = workspaceId !== undefined && !membership;

  return (
    <MeContext.Provider value={session}>
      <a
        href="#main"
        className="focus-ring sr-only rounded-control bg-panel px-3 py-2 focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50"
      >
        {t("appShell.skipLink.main")}
      </a>
      {membership?.isSandbox ? (
        <div
          role="note"
          className="flex items-center gap-2 border-b border-st-warning-line bg-st-warning-bg px-4 py-2 text-dense"
        >
          <IconWarning className="text-st-warning" aria-hidden="true" />
          {t("appShell.sandbox.banner")}
        </div>
      ) : null}
      <header className="border-b border-line bg-panel">
        <div className="mx-auto flex min-h-12 w-full max-w-7xl flex-wrap items-center gap-3 px-4 md:px-6">
          <Link
            to="/"
            aria-label={t("appShell.topBar.home")}
            className="focus-ring inline-flex min-h-target items-center rounded-control font-semibold lg:min-h-9"
          >
            {t("app.name")}
          </Link>
          {membership ? (
            <div className="hidden md:block [&_label]:sr-only">
              <WorkspacePicker me={session} current={membership} />
            </div>
          ) : null}
          <div className="ml-auto">
            <AccountMenu me={session} {...(membership ? { membership } : {})} />
          </div>
        </div>
      </header>
      {crumbs && crumbs.length > 0 && !missing ? (
        <nav
          aria-label={t("appShell.breadcrumb.label")}
          className="mx-auto w-full max-w-7xl px-4 pt-3 md:px-6"
        >
          <ol className="flex flex-wrap items-center gap-1 text-dense">
            {crumbs.map((c, i) => {
              const last = i === crumbs.length - 1;
              return (
                <li
                  // biome-ignore lint/suspicious/noArrayIndexKey: crumbs are positional
                  key={i}
                  className={
                    last ? "hidden md:inline" : i < crumbs.length - 2 ? "hidden md:inline" : ""
                  }
                >
                  {c.to && !last ? (
                    <a href={c.to} className="focus-ring rounded-control text-accent underline">
                      <span aria-hidden="true" className="md:hidden">
                        ‹{" "}
                      </span>
                      {c.label}
                    </a>
                  ) : (
                    <span aria-current={last ? "page" : undefined}>{c.label}</span>
                  )}
                  {!last ? (
                    <span aria-hidden="true" className="hidden px-1 text-fg-muted md:inline">
                      /
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </nav>
      ) : null}
      <main
        id="main"
        tabIndex={-1}
        className={`mx-auto w-full px-4 py-6 outline-none md:px-6 ${narrow ? "max-w-5xl" : wide ? "max-w-none" : "max-w-7xl"}`}
      >
        {missing ? <WorkspaceMissing /> : children}
      </main>
      <Footer />
    </MeContext.Provider>
  );
}

function WorkspaceMissing() {
  const t = useT();
  return (
    <div className="max-w-xl">
      <PageHeading>{t("appShell.error.workspaceNotFound")}</PageHeading>
      <Link
        to="/"
        className="focus-ring mt-4 inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
      >
        {t("appShell.error.goToWorkspaces")}
      </Link>
    </div>
  );
}

/** For pages: the membership of the current workspace (the shell guarantees it). */
export function useMembership(workspaceId: string): Membership | undefined {
  return useSession().memberships.find((m) => m.workspaceId === workspaceId);
}
