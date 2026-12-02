// Routes of the web app (M1-07, docs/design/screens/app-shell.md "Thin slice"), code-based
// TanStack Router.
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { Shell } from "./app/Shell";
import { PageHeading } from "./app/ui";
import { readSearch } from "./components/review/model";
import { useT } from "./i18n";
import { AcceptInvitePage } from "./routes/accept-invite";
import { AccuracyPage } from "./routes/accuracy";
import { AttributionsPage } from "./routes/attributions";
import { BatchStatusPage } from "./routes/batch-status";
import { HealthPage } from "./routes/batches/$batchId/health";
import { MappingPage } from "./routes/batches/$batchId/mapping";
import { ReviewPage } from "./routes/batches/$batchId/review";
import { PrivacyPage } from "./routes/privacy";
import { TokensPage } from "./routes/settings/tokens";
import { SignInPage } from "./routes/sign-in";
import { CreateWorkspacePage, HomeRedirect, WorkspacePage } from "./routes/workspace";

function NotFound() {
  const t = useT();
  return (
    <Shell>
      <PageHeading>{t("appShell.notFound.title")}</PageHeading>
      <p className="mt-2 text-body">{t("appShell.notFound.body")}</p>
      <Link
        to="/"
        className="focus-ring mt-4 inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
      >
        {t("appShell.notFound.home")}
      </Link>
    </Shell>
  );
}

const root = createRootRoute({ component: Outlet, notFoundComponent: NotFound });

const signIn = createRoute({
  getParentRoute: () => root,
  path: "/sign-in",
  validateSearch: (
    s: Record<string, unknown>,
  ): { next?: string; notice?: "accepted" | "ended" } => ({
    ...(typeof s.next === "string" ? { next: s.next } : {}),
    ...(s.notice === "accepted" || s.notice === "ended" ? { notice: s.notice } : {}),
  }),
  component: SignInPage,
});
const invite = createRoute({
  getParentRoute: () => root,
  path: "/invite",
  component: AcceptInvitePage,
});
// Public pages (M3-12): no session, outside the shell.
const privacy = createRoute({
  getParentRoute: () => root,
  path: "/privacy",
  component: PrivacyPage,
});
const attributions = createRoute({
  getParentRoute: () => root,
  path: "/attributions",
  component: AttributionsPage,
});
// M3-07: the committed accuracy report, public like the pages above.
const accuracy = createRoute({
  getParentRoute: () => root,
  path: "/accuracy",
  component: AccuracyPage,
});
const home = createRoute({ getParentRoute: () => root, path: "/", component: HomeRedirect });
const newWorkspace = createRoute({
  getParentRoute: () => root,
  path: "/workspaces/new",
  component: () => <CreateWorkspacePage />,
});
const workspace = createRoute({
  getParentRoute: () => root,
  path: "/w/$workspaceId",
  component: WorkspacePage,
});
const batchStatus = createRoute({
  getParentRoute: () => root,
  path: "/w/$workspaceId/batches/$batchId",
  component: BatchStatusPage,
});
// M2-05: the column mapping of a CSV or XLSX batch, before it is parsed.
const mapping = createRoute({
  getParentRoute: () => root,
  path: "/w/$workspaceId/batches/$batchId/mapping",
  component: MappingPage,
});
// M2-16: the full health report. The M1-07 `/report` route redirects here (replace, so Back does not
// bounce) and keeps its `#export` fragment.
const health = createRoute({
  getParentRoute: () => root,
  path: "/w/$workspaceId/batches/$batchId/health",
  component: HealthPage,
});
// M2-18: the review queue; filters arrive as search params from the health report links.
const review = createRoute({
  getParentRoute: () => root,
  path: "/w/$workspaceId/batches/$batchId/review",
  validateSearch: (s: Record<string, unknown>) => readSearch(s),
  component: ReviewPage,
});
const report = createRoute({
  getParentRoute: () => root,
  path: "/w/$workspaceId/batches/$batchId/report",
  beforeLoad: ({ params, location }) => {
    throw redirect({
      to: "/w/$workspaceId/batches/$batchId/health",
      params,
      replace: true,
      ...(location.hash ? { hash: location.hash } : {}),
    });
  },
});

// M3-01: the workspace's API tokens (owners), docs/design/screens/api-tokens.md.
const tokens = createRoute({
  getParentRoute: () => root,
  path: "/w/$workspaceId/settings/tokens",
  component: TokensPage,
});

const routeTree = root.addChildren([
  tokens,
  signIn,
  invite,
  privacy,
  attributions,
  accuracy,
  home,
  newWorkspace,
  workspace,
  batchStatus,
  mapping,
  health,
  review,
  report,
]);

export const router = createRouter({ routeTree, defaultPreload: false });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
