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
import { ExportPage } from "./routes/batches/$batchId/export";
import { HealthPage } from "./routes/batches/$batchId/health";
import { LinksPage } from "./routes/batches/$batchId/links";
import { MappingPage } from "./routes/batches/$batchId/mapping";
import { PreflightPage } from "./routes/batches/$batchId/preflight";
import { RecordDetailPage } from "./routes/batches/$batchId/records/$recordId";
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
// M2-20: link a payment file's parties to a master list (docs/design/screens/link-review.md).
const links = createRoute({
  getParentRoute: () => root,
  path: "/w/$workspaceId/batches/$batchId/links",
  validateSearch: (
    s: Record<string, unknown>,
  ): { status?: "ambiguous" | "none" | "matched"; party?: string } => ({
    ...(s.status === "ambiguous" || s.status === "none" || s.status === "matched"
      ? { status: s.status }
      : {}),
    ...(typeof s.party === "string" && /^[0-9a-f-]{36}$/.test(s.party) ? { party: s.party } : {}),
  }),
  component: LinksPage,
});
// M2-18: the review queue; filters arrive as search params from the health report links.
const review = createRoute({
  getParentRoute: () => root,
  path: "/w/$workspaceId/batches/$batchId/review",
  validateSearch: (s: Record<string, unknown>) => readSearch(s),
  component: ReviewPage,
});
// M2-21: pre-flight a payment file against a rule pack (docs/design/screens/preflight.md).
const preflight = createRoute({
  getParentRoute: () => root,
  path: "/w/$workspaceId/batches/$batchId/preflight",
  component: PreflightPage,
});
// M2-19: one record with provenance and edit; the grid's filter rides along as search params.
const recordDetail = createRoute({
  getParentRoute: () => root,
  path: "/w/$workspaceId/batches/$batchId/records/$recordId",
  validateSearch: (s: Record<string, unknown>) => readSearch(s),
  component: RecordDetailPage,
});
// M2-22: the export screen (docs/design/screens/export.md).
const exportRoute = createRoute({
  getParentRoute: () => root,
  path: "/w/$workspaceId/batches/$batchId/export",
  component: ExportPage,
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
  links,
  review,
  preflight,
  recordDetail,
  exportRoute,
  report,
]);

export const router = createRouter({ routeTree, defaultPreload: false });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
