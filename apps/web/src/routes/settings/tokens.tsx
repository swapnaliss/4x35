// API tokens settings `/w/:workspaceId/settings/tokens` (M3-01): docs/design/screens/api-tokens.md.
// Owners create a token (scopes + expiry), see it once, list and revoke tokens. The token lives
// only in the new-token panel's component state: never the URL, storage, the query cache, a toast,
// an announcement or a log.
import { type UseQueryResult, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Shell, useMembership } from "../../app/Shell";
import { formatTime, PageHeading, Panel, useRoleWord, useToast, WithCode } from "../../app/ui";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import {
  IconFail,
  IconTokenActive,
  IconTokenExpired,
  IconTokenRevoked,
  IconWarning,
} from "../../components/icons";
import { Button } from "../../components/ui/Button";
import { Dialog, DialogContent } from "../../components/ui/Dialog";
import { Input } from "../../components/ui/Input";
import { Skeleton } from "../../components/ui/Skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/Table";
import { i18n, type MessageKey, useT } from "../../i18n";
import { ApiError, type ApiToken, api, TOKEN_SCOPES, type TokenScope } from "../../lib/api";
import { toProblem } from "../../lib/problem";

const DAY_MS = 86_400_000;
const DEFAULT_DAYS = "30";

const SCOPE_COPY: Record<TokenScope, { label: MessageKey; hint: MessageKey }> = {
  "batches:upload": {
    label: "apiTokens.scope.batchesUpload.label",
    hint: "apiTokens.scope.batchesUpload.hint",
  },
  "batches:read_summary": {
    label: "apiTokens.scope.batchesReadSummary.label",
    hint: "apiTokens.scope.batchesReadSummary.hint",
  },
  "records:read": {
    label: "apiTokens.scope.recordsRead.label",
    hint: "apiTokens.scope.recordsRead.hint",
  },
  "records:edit": {
    label: "apiTokens.scope.recordsEdit.label",
    hint: "apiTokens.scope.recordsEdit.hint",
  },
};

type TokenState = "active" | "expired" | "revoked";

/** Revoked wins; else past its expiry; else active (derived from the server's timestamps). */
export function tokenState(tok: ApiToken, now: number = Date.now()): TokenState {
  if (tok.revokedAt !== null) return "revoked";
  if (tok.expiresAt === null || Date.parse(tok.expiresAt) <= now) return "expired";
  return "active";
}

/** Active first, then expired and revoked; newest created first in each group. */
export function sortTokens(tokens: readonly ApiToken[], now: number = Date.now()): ApiToken[] {
  const rank = (x: ApiToken) => (tokenState(x, now) === "active" ? 0 : 1);
  return [...tokens].sort(
    (a, b) => rank(a) - rank(b) || Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
}

/** A whole number of days from 1 to 90, or undefined. */
export function parseDays(raw: string): number | undefined {
  const s = raw.trim();
  if (!/^\d{1,3}$/.test(s)) return undefined;
  const n = Number.parseInt(s, 10);
  return n >= 1 && n <= 90 ? n : undefined;
}

function formatDate(d: Date): string {
  return new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(d);
}

function timeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** A local date and time, with the ISO value and the time zone for assistive tech and hover. */
function When({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={timeZone()}>
      {formatTime(iso)}
    </time>
  );
}

function Mono({ children }: { children: ReactNode }) {
  return (
    <code translate="no" className="font-code">
      {children}
    </code>
  );
}

function TokenStatus({ state }: { state: TokenState }) {
  const t = useT();
  const Icon =
    state === "active"
      ? IconTokenActive
      : state === "expired"
        ? IconTokenExpired
        : IconTokenRevoked;
  return (
    <span
      className={`inline-flex items-center gap-1.5 ${state === "active" ? "text-fg" : "text-fg-muted"}`}
    >
      <Icon className="shrink-0" />
      {t(`apiTokens.status.${state}`)}
    </span>
  );
}

function Prefix({ prefix }: { prefix: string }) {
  const t = useT();
  return (
    <>
      <span className="sr-only">{t("apiTokens.list.prefixAccessible", { prefix })}</span>
      <span aria-hidden="true" className="font-code" translate="no">
        {t("apiTokens.list.prefix", { prefix })}
      </span>
    </>
  );
}

// ---- page --------------------------------------------------------------------------------------

export function TokensPage() {
  const { workspaceId } = useParams({ strict: false }) as { workspaceId: string };
  const t = useT();
  return (
    <Shell
      workspaceId={workspaceId}
      crumbs={[
        { label: t("appShell.breadcrumb.batches"), to: `/w/${workspaceId}` },
        { label: t("apiTokens.title") },
      ]}
    >
      <TokensSettings workspaceId={workspaceId} />
    </Shell>
  );
}

function Forbidden({ workspaceId }: { workspaceId: string }) {
  const t = useT();
  const roleWord = useRoleWord();
  const membership = useMembership(workspaceId);
  return (
    <div className="max-w-xl">
      <ErrorState
        problem={{ status: 403 }}
        memberRole={roleWord(membership?.role ?? "reviewer")}
        headingLevel={1}
      />
      <Link
        to="/w/$workspaceId"
        params={{ workspaceId }}
        className="focus-ring mt-4 inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
      >
        {t("appShell.notFound.home")}
      </Link>
    </div>
  );
}

function TokensSettings({ workspaceId }: { workspaceId: string }) {
  const membership = useMembership(workspaceId);
  const [forbidden, setForbidden] = useState(false);
  if (membership?.role !== "owner" || forbidden) return <Forbidden workspaceId={workspaceId} />;
  return <OwnerView workspaceId={workspaceId} onForbidden={() => setForbidden(true)} />;
}

function OwnerView({ workspaceId, onForbidden }: { workspaceId: string; onForbidden: () => void }) {
  const t = useT();
  const membership = useMembership(workspaceId);
  const workspace = membership?.workspaceName ?? "";
  const docsHint = useId();
  const firstScope = useRef<HTMLInputElement>(null);
  const q = useQuery({
    queryKey: ["apiTokens", workspaceId],
    queryFn: () => api.tokens(workspaceId),
    refetchOnWindowFocus: true,
  });
  useEffect(() => {
    if (q.error instanceof ApiError && q.error.status === 403) onForbidden();
  }, [q.error, onForbidden]);

  return (
    <div>
      <PageHeading title={t("apiTokens.documentTitle", { workspace })}>
        {t("apiTokens.title")}
      </PageHeading>
      <p className="mt-2 max-w-3xl text-body">{t("apiTokens.intro")}</p>
      <p className="mt-1 text-dense">
        <a
          href="/api/v1/openapi.json"
          aria-describedby={docsHint}
          className="focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
        >
          {t("apiTokens.apiDocs")}
        </a>
        <span id={docsHint} className="block text-fg-muted">
          {t("apiTokens.apiDocsHint")}
        </span>
      </p>
      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <TokensSection
            workspaceId={workspaceId}
            workspace={workspace}
            query={q}
            onCreateFocus={() => firstScope.current?.focus()}
          />
        </div>
        <div className="lg:col-span-4">
          <CreateSection
            workspaceId={workspaceId}
            firstScope={firstScope}
            onForbidden={onForbidden}
            onChanged={() => void q.refetch()}
          />
        </div>
      </div>
    </div>
  );
}

// ---- tokens list -------------------------------------------------------------------------------

type TokensQuery = UseQueryResult<{ tokens: ApiToken[] }, Error>;

function TokensSection({
  workspaceId,
  workspace,
  query: q,
  onCreateFocus,
}: {
  workspaceId: string;
  workspace: string;
  query: TokensQuery;
  onCreateFocus: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const titleId = useId();
  const [slow, setSlow] = useState(false);
  const [target, setTarget] = useState<ApiToken | undefined>();
  // The Revoke button that opened the dialog: focus goes back to it on Cancel or Esc.
  const opener = useRef<HTMLElement | null>(null);
  const open = (tok: ApiToken) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setTarget(tok);
  };
  const dismiss = () => {
    setTarget(undefined);
    setRevokeProblem(undefined);
    setTimeout(() => opener.current?.focus(), 0);
  };
  const [revoking, setRevoking] = useState(false);
  const [revokeProblem, setRevokeProblem] = useState<unknown>(undefined);
  useEffect(() => {
    if (!q.isPending) return;
    const id = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(id);
  }, [q.isPending]);

  const now = Date.now();
  const tokens = q.data ? sortTokens(q.data.tokens, now) : [];
  const activeCount = tokens.filter((x) => tokenState(x, now) === "active").length;

  async function revoke() {
    if (!target) return;
    setRevoking(true);
    setRevokeProblem(undefined);
    const tok = target;
    try {
      await api.revokeToken(workspaceId, tok.id);
      await qc.invalidateQueries({ queryKey: ["apiTokens", workspaceId] });
      setTarget(undefined);
      toast(t("apiTokens.revoke.success", { prefix: tok.prefix }));
      // The Revoke button it came from is gone: focus the row's Token cell.
      setTimeout(() => focusRow(tok.id), 50);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        await qc.invalidateQueries({ queryKey: ["apiTokens", workspaceId] });
        setTarget(undefined);
        toast(t("apiTokens.revoke.alreadyGone", { prefix: tok.prefix }), "info");
      } else {
        setRevokeProblem(err instanceof ApiError ? err.problem : {});
      }
    } finally {
      setRevoking(false);
    }
  }

  let body: ReactNode;
  if (q.isPending) {
    body = (
      <div aria-busy="true">
        <p className="text-dense text-fg-muted">
          {slow ? t("apiTokens.loading.slow") : t("apiTokens.loading.list")}
        </p>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} variant="row" className="mt-2" />
        ))}
      </div>
    );
  } else if (q.isError) {
    body = (
      <ErrorState
        problem={q.error instanceof ApiError ? q.error.problem : {}}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
        headingLevel={3}
      />
    );
  } else if (tokens.length === 0) {
    body = (
      <EmptyState
        align="start"
        headingLevel={3}
        title={t("apiTokens.empty.title")}
        body={t("apiTokens.empty.body")}
        action={
          <Button variant="secondary" onClick={onCreateFocus}>
            {t("apiTokens.empty.action")}
          </Button>
        }
      />
    );
  } else {
    const caption = t("apiTokens.list.caption", { workspace });
    body = (
      <>
        <p className="mb-2 text-dense text-fg-muted">
          {t("apiTokens.list.activeCount", { count: activeCount })}
        </p>
        <p className="text-dense text-fg-muted sm:hidden">{caption}</p>
        <ul className="mt-2 flex flex-col gap-3 sm:hidden">
          {tokens.map((tok) => (
            <TokenCard key={tok.id} tok={tok} now={now} onRevoke={() => open(tok)} />
          ))}
        </ul>
        <div className="hidden sm:block">
          <Table caption={caption}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t("apiTokens.list.token")}</TableHead>
                <TableHead scope="col">{t("apiTokens.list.scopes")}</TableHead>
                <TableHead scope="col" className="hidden lg:table-cell">
                  {t("apiTokens.list.created")}
                </TableHead>
                <TableHead scope="col">{t("apiTokens.list.expires")}</TableHead>
                <TableHead scope="col">{t("apiTokens.list.lastUsed")}</TableHead>
                <TableHead scope="col">{t("apiTokens.list.status")}</TableHead>
                <TableHead scope="col">
                  <span className="sr-only">{t("apiTokens.list.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tokens.map((tok) => (
                <TokenRow key={tok.id} tok={tok} now={now} onRevoke={() => open(tok)} />
              ))}
            </TableBody>
          </Table>
        </div>
      </>
    );
  }

  return (
    <section aria-labelledby={titleId}>
      <h2 id={titleId} className="mb-3 text-title font-semibold">
        {t("apiTokens.list.title")}
      </h2>
      {body}
      <Dialog
        open={target !== undefined}
        onOpenChange={(isOpen) => {
          if (!isOpen && !revoking) dismiss();
        }}
      >
        {target ? (
          <DialogContent
            title={t("apiTokens.revoke.title", { prefix: target.prefix })}
            description={t("apiTokens.revoke.body")}
            busy={revoking}
            footer={
              <>
                <Button
                  variant="secondary"
                  aria-disabled={revoking || undefined}
                  onClick={() => {
                    if (!revoking) dismiss();
                  }}
                >
                  {t("components.dialog.cancel")}
                </Button>
                <Button variant="danger" loading={revoking} onClick={() => void revoke()}>
                  {revoking ? t("apiTokens.revoke.confirming") : t("apiTokens.revoke.confirm")}
                </Button>
              </>
            }
          >
            {revokeProblem !== undefined ? <RevokeError problem={revokeProblem} /> : null}
          </DialogContent>
        ) : null}
      </Dialog>
    </section>
  );
}

function RevokeError({ problem }: { problem: unknown }) {
  const t = useT();
  const p = toProblem(problem);
  return (
    <div role="alert" className="flex items-start gap-2 text-dense">
      <IconFail aria-hidden="true" className="mt-0.5 shrink-0 text-st-fail" />
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-fg">{t("apiTokens.revoke.failed")}</p>
        {p.detail ? <p className="text-fg-muted">{p.detail}</p> : null}
        {p.instance ? (
          <p className="text-fg-muted">
            {t("components.errorState.traceId")}{" "}
            <code className="font-code break-all">{p.instance}</code>
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The revoked token's Token cell (table) or card (below 640px), whichever is shown. */
function focusRow(id: string): void {
  for (const el of [
    document.getElementById(`token-${id}`),
    document.getElementById(`token-card-${id}`),
  ]) {
    if (el && el.getClientRects().length > 0) {
      el.focus();
      return;
    }
  }
}

function daysLeft(tok: ApiToken, now: number): number {
  return tok.expiresAt === null
    ? 0
    : Math.max(0, Math.floor((Date.parse(tok.expiresAt) - now) / DAY_MS));
}

function TokenRow({ tok, now, onRevoke }: { tok: ApiToken; now: number; onRevoke: () => void }) {
  const t = useT();
  const state = tokenState(tok, now);
  const muted = state === "active" ? "" : "text-fg-muted";
  return (
    <TableRow className={muted}>
      <th
        id={`token-${tok.id}`}
        scope="row"
        tabIndex={-1}
        className="px-3 py-2 text-left align-top font-normal outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        <Prefix prefix={tok.prefix} />
        <span className="block text-dense text-fg-muted lg:hidden">
          {t("apiTokens.card.created", { date: formatTime(tok.createdAt) })}
        </span>
      </th>
      <TableCell className="align-top">
        {tok.scopes.map((s) => (
          <span key={s} className="block">
            <Mono>{s}</Mono>
          </span>
        ))}
      </TableCell>
      <TableCell className="hidden align-top lg:table-cell">
        <When iso={tok.createdAt} />
      </TableCell>
      <TableCell className="align-top">
        {tok.expiresAt ? <When iso={tok.expiresAt} /> : null}
        {state === "active" ? (
          <span className="block text-dense text-fg-muted">
            {t("apiTokens.list.daysLeft", { count: daysLeft(tok, now) })}
          </span>
        ) : null}
      </TableCell>
      <TableCell className="align-top">
        {tok.lastUsedAt ? <When iso={tok.lastUsedAt} /> : t("apiTokens.list.never")}
      </TableCell>
      <TableCell className="align-top">
        <TokenStatus state={state} />
        {tok.revokedAt ? (
          <span className="block text-dense text-fg-muted">
            {t("apiTokens.list.revokedOn", { date: formatTime(tok.revokedAt) })}
          </span>
        ) : null}
      </TableCell>
      <TableCell className="align-top">
        {state === "active" ? (
          <Button
            variant="secondary"
            size="sm"
            aria-label={t("apiTokens.list.revokeNamed", { prefix: tok.prefix })}
            onClick={onRevoke}
          >
            {t("apiTokens.list.revoke")}
          </Button>
        ) : null}
      </TableCell>
    </TableRow>
  );
}

function TokenCard({ tok, now, onRevoke }: { tok: ApiToken; now: number; onRevoke: () => void }) {
  const t = useT();
  const state = tokenState(tok, now);
  const labelId = useId();
  return (
    <li>
      <article
        id={`token-card-${tok.id}`}
        tabIndex={-1}
        aria-labelledby={labelId}
        className={`flex flex-col gap-1 rounded-panel border border-line bg-panel p-3 text-dense outline-none focus-visible:ring-2 focus-visible:ring-focus ${
          state === "active" ? "" : "text-fg-muted"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span id={labelId}>
            <Prefix prefix={tok.prefix} />
          </span>
          <TokenStatus state={state} />
        </div>
        <p className="flex flex-wrap gap-x-3">
          {tok.scopes.map((s) => (
            <Mono key={s}>{s}</Mono>
          ))}
        </p>
        {tok.expiresAt ? (
          <p>
            {t("apiTokens.card.expires", { date: formatTime(tok.expiresAt) })}
            {state === "active"
              ? ` · ${t("apiTokens.list.daysLeft", { count: daysLeft(tok, now) })}`
              : ""}
          </p>
        ) : null}
        {tok.revokedAt ? (
          <p>{t("apiTokens.list.revokedOn", { date: formatTime(tok.revokedAt) })}</p>
        ) : null}
        <p>
          {tok.lastUsedAt
            ? t("apiTokens.card.lastUsed", { date: formatTime(tok.lastUsedAt) })
            : t("apiTokens.card.neverUsed")}
        </p>
        <p>{t("apiTokens.card.created", { date: formatTime(tok.createdAt) })}</p>
        {state === "active" ? (
          <Button
            variant="secondary"
            className="mt-2 w-full"
            aria-label={t("apiTokens.list.revokeNamed", { prefix: tok.prefix })}
            onClick={onRevoke}
          >
            {t("apiTokens.list.revoke")}
          </Button>
        ) : null}
      </article>
    </li>
  );
}

// ---- create ------------------------------------------------------------------------------------

interface Issued {
  token: string;
  prefix: string;
  scopes: TokenScope[];
  expiresAt: string | null;
}

function CreateSection({
  workspaceId,
  firstScope,
  onForbidden,
  onChanged,
}: {
  workspaceId: string;
  firstScope: React.RefObject<HTMLInputElement | null>;
  onForbidden: () => void;
  onChanged: () => void;
}) {
  const t = useT();
  const titleId = useId();
  const scopesHint = useId();
  const scopesError = useId();
  const expiryId = useId();
  const [scopes, setScopes] = useState<TokenScope[]>([]);
  const [days, setDays] = useState(DEFAULT_DAYS);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<unknown>(undefined);
  const [interrupted, setInterrupted] = useState(false);
  const [issued, setIssued] = useState<Issued | undefined>();
  const expiryRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const [both, setBoth] = useState(false);

  const parsedDays = parseDays(days);
  const scopeErr =
    submitted && scopes.length === 0 ? t("apiTokens.validation.scopeRequired") : undefined;
  const daysErr =
    submitted && parsedDays === undefined ? t("apiTokens.validation.expiryRange") : undefined;
  const expiryHint =
    parsedDays === undefined
      ? t("apiTokens.create.expiryHintInvalid")
      : t("apiTokens.create.expiryHint", {
          date: formatDate(new Date(Date.now() + parsedDays * DAY_MS)),
        });

  useEffect(() => {
    if (both) summaryRef.current?.focus();
  }, [both]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    setProblem(undefined);
    setInterrupted(false);
    const noScope = scopes.length === 0;
    const badDays = parsedDays === undefined;
    setBoth(noScope && badDays);
    if (noScope && badDays) {
      setTimeout(() => summaryRef.current?.focus(), 0);
      return;
    }
    if (noScope) {
      firstScope.current?.focus();
      return;
    }
    if (badDays || parsedDays === undefined) {
      expiryRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const ordered = TOKEN_SCOPES.filter((s) => scopes.includes(s));
      const r = await api.createToken(workspaceId, ordered, parsedDays);
      setIssued({ token: r.token, prefix: r.prefix, scopes: r.scopes, expiresAt: r.expiresAt });
      onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) onForbidden();
      else if (err instanceof ApiError && err.status === 0) {
        setInterrupted(true);
        onChanged();
      } else setProblem(err instanceof ApiError ? err.problem : {});
    } finally {
      setBusy(false);
    }
  }

  function done() {
    setIssued(undefined);
    setScopes([]);
    setDays(DEFAULT_DAYS);
    setSubmitted(false);
    setBoth(false);
    setTimeout(() => firstScope.current?.focus(), 0);
  }

  return (
    <Panel id="create-token" labelledBy={titleId} busy={busy}>
      <h2 id={titleId} className="text-title font-semibold">
        {t("apiTokens.create.title")}
      </h2>
      {issued ? (
        <NewTokenPanel issued={issued} onDone={done} />
      ) : (
        <form noValidate onSubmit={submit} className="mt-4 flex flex-col gap-4">
          {both && submitted && scopeErr && daysErr ? (
            <div
              ref={summaryRef}
              role="alert"
              tabIndex={-1}
              className="rounded-control border-2 border-st-fail-line p-3 text-dense outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <p className="font-medium">{t("apiTokens.validation.summaryTitle")}</p>
              <ul className="mt-1 list-disc pl-5">
                <li>
                  <a
                    href={`#${scopesError}`}
                    onClick={(e) => {
                      e.preventDefault();
                      firstScope.current?.focus();
                    }}
                    className="focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
                  >
                    {scopeErr}
                  </a>
                </li>
                <li>
                  <a
                    href={`#${expiryId}`}
                    onClick={(e) => {
                      e.preventDefault();
                      expiryRef.current?.focus();
                    }}
                    className="focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
                  >
                    {daysErr}
                  </a>
                </li>
              </ul>
            </div>
          ) : null}
          {problem !== undefined ? (
            <ErrorState
              problem={problem}
              assertive
              headingLevel={3}
              onRetry={() => setProblem(undefined)}
            />
          ) : null}
          {interrupted ? (
            <p role="alert" className="flex items-start gap-2 text-dense">
              <IconWarning aria-hidden="true" className="mt-0.5 shrink-0 text-st-warning" />
              <span>{t("apiTokens.create.interrupted")}</span>
            </p>
          ) : null}
          <fieldset
            aria-describedby={scopeErr ? `${scopesHint} ${scopesError}` : scopesHint}
            className="flex flex-col gap-1"
          >
            <legend className="text-dense font-medium">{t("apiTokens.create.scopes")}</legend>
            <p id={scopesHint} className="text-dense text-fg-muted">
              {t("apiTokens.create.scopesHint")}
            </p>
            {scopeErr ? (
              <p id={scopesError} className="flex items-start gap-2 text-dense text-st-fail">
                <IconFail aria-hidden="true" className="mt-0.5 shrink-0" />
                <span>{scopeErr}</span>
              </p>
            ) : null}
            {TOKEN_SCOPES.map((scope, i) => {
              const hintId = `${titleId}-${i}-hint`;
              return (
                <label
                  key={scope}
                  className="flex min-h-target cursor-pointer items-start gap-3 rounded-control p-1"
                >
                  <input
                    ref={i === 0 ? firstScope : undefined}
                    type="checkbox"
                    value={scope}
                    checked={scopes.includes(scope)}
                    readOnly={busy}
                    aria-describedby={hintId}
                    onChange={(e) => {
                      if (busy) return;
                      const on = e.target.checked;
                      setScopes((xs) => (on ? [...xs, scope] : xs.filter((x) => x !== scope)));
                    }}
                    className="focus-ring mt-1 size-5 shrink-0"
                  />
                  <span className="min-w-0">
                    <span className="block text-body">
                      {t(SCOPE_COPY[scope].label)}{" "}
                      <code
                        translate="no"
                        className="block font-code text-dense text-fg-muted [overflow-wrap:anywhere]"
                      >
                        {scope}
                      </code>
                    </span>
                    <span id={hintId} className="block text-dense text-fg-muted">
                      {t(SCOPE_COPY[scope].hint)}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          <div className="md:max-w-[160px] lg:max-w-none">
            <Input
              ref={expiryRef}
              id={expiryId}
              label={t("apiTokens.create.expiry")}
              hint={expiryHint}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={days}
              readOnly={busy}
              onChange={(e) => setDays(e.target.value)}
              {...(daysErr ? { error: daysErr } : {})}
            />
          </div>
          <Button type="submit" loading={busy} className="w-full md:w-auto lg:w-full">
            {busy ? t("apiTokens.create.submitting") : t("apiTokens.create.submit")}
          </Button>
        </form>
      )}
    </Panel>
  );
}

function NewTokenPanel({ issued, onDone }: { issued: Issued; onDone: () => void }) {
  const t = useT();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const areaId = useId();
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    titleRef.current?.focus();
  }, []);
  const list = new Intl.ListFormat(i18n.language, { type: "conjunction" });

  function copy() {
    const clip = navigator.clipboard;
    const fail = () => {
      setCopied("failed");
      areaRef.current?.focus();
      areaRef.current?.select();
    };
    if (!clip) {
      fail();
      return;
    }
    clip.writeText(issued.token).then(() => {
      setCopied("copied");
      setTimeout(() => setCopied((c) => (c === "copied" ? "idle" : c)), 2000);
    }, fail);
  }

  return (
    <div className="mt-4 flex flex-col gap-3">
      <h3 ref={titleRef} tabIndex={-1} className="text-lead font-semibold outline-none">
        {t("apiTokens.created.title")}
      </h3>
      <p
        role="note"
        className="flex items-start gap-2 rounded-control border border-st-warning-line bg-st-warning-bg p-3 text-dense"
      >
        <IconWarning aria-hidden="true" className="mt-0.5 shrink-0 text-st-warning" />
        <span>{t("apiTokens.created.onceNote")}</span>
      </p>
      <div className="flex flex-col gap-2 md:flex-row md:items-end lg:flex-col lg:items-stretch">
        <div className="min-w-0 flex-1">
          <label htmlFor={areaId} className="text-dense font-medium">
            {t("apiTokens.created.label")}
          </label>
          <textarea
            ref={areaRef}
            id={areaId}
            readOnly
            rows={2}
            value={issued.token}
            spellCheck={false}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            translate="no"
            className="focus-ring mt-1 w-full resize-none rounded-control border border-line-strong bg-canvas p-2 font-code text-body [overflow-wrap:anywhere]"
            onFocus={(e) => e.currentTarget.select()}
          />
        </div>
        <Button variant="primary" onClick={copy} className="w-full md:w-auto lg:w-full">
          {copied === "copied" ? t("apiTokens.created.copied") : t("apiTokens.created.copy")}
        </Button>
      </div>
      <p role="status" className="text-dense">
        {copied === "copied" ? t("apiTokens.created.copiedAnnounce") : ""}
      </p>
      {copied === "failed" ? (
        <p role="alert" className="flex items-start gap-2 text-dense text-st-fail">
          <IconFail aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{t("apiTokens.created.copyFailed")}</span>
        </p>
      ) : null}
      <p className="text-dense text-fg-muted">
        <WithCode text={t("apiTokens.created.scopes", { scopes: list.format(issued.scopes) })} />
      </p>
      {issued.expiresAt ? (
        <p className="text-dense text-fg-muted">
          <time dateTime={issued.expiresAt} title={timeZone()}>
            {t("apiTokens.created.expires", { date: formatTime(issued.expiresAt) })}
          </time>
        </p>
      ) : null}
      <p className="text-dense">
        <WithCode text={t("apiTokens.created.usage")} />
      </p>
      <Button
        variant="secondary"
        onClick={onDone}
        className="w-full md:w-auto md:self-start lg:w-full"
      >
        {t("apiTokens.created.done")}
      </Button>
    </div>
  );
}
