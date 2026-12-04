// Workspace home `/w/:workspaceId`, the `/` redirect and "Create a workspace" (M1-07):
// docs/design/screens/app-shell.md, upload-and-mapping.md and workspace-admin.md, "Thin slice".
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, useNavigate, useParams } from "@tanstack/react-router";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { LoadingSession, Shell, useMembership, useSession } from "../app/Shell";
import { ME_KEY, useMe } from "../app/session";
import {
  Announce,
  formatBytes,
  formatSizeAgainst,
  formatTime,
  lastWorkspace,
  PageHeading,
  Panel,
  shortHash,
  useToast,
  useVisible,
  WithCode,
} from "../app/ui";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { IconFail, IconReview, IconWarning } from "../components/icons";
import { type Status, StatusBadge } from "../components/StatusBadge";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Skeleton } from "../components/ui/Skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/ui/Table";
import { type MessageKey, useT } from "../i18n";
import { ACTIVE_STATES, ApiError, api, type Batch } from "../lib/api";
import { reasonCopy } from "../lib/reasons";

export const PACK_REF = "core-minimal@0.1.0";
const MAX_BYTES = 10 * 1024 * 1024;
/** File types the upload takes (M2-05: CSV and XLSX lists, pain.001 XML and MT101 text). */
const ACCEPTED = /\.(csv|xlsx|xml|txt)$/i;
/** Lists whose columns are confirmed on the mapping screen before they are parsed. */
const LISTS = /\.(csv|xlsx)$/i;

export function badgeOf(status: Batch["status"]): Status {
  if (ACTIVE_STATES.includes(status)) return "running";
  if (status === "failed") return "fail";
  if (status === "ready_for_review") return "review";
  return "approved";
}

/**
 * The batch's one next step: the column mapping while it waits for one (M2-05), progress while
 * running or failed, else the report.
 */
export function nextStepOf(b: Batch): { to: "mapping" | "status" | "report"; label: MessageKey } {
  if (b.status === "uploaded" && b.mapping === "pending")
    return { to: "mapping", label: "appShell.table.nextMapping" };
  if (ACTIVE_STATES.includes(b.status))
    return { to: "status", label: "appShell.table.nextProgress" };
  if (b.status === "failed") return { to: "status", label: "appShell.table.nextFailed" };
  return { to: "report", label: "appShell.table.nextHealth" };
}

function batchHref(workspaceId: string, b: Batch): string {
  const next = nextStepOf(b);
  const tail = next.to === "report" ? "/health" : next.to === "mapping" ? "/mapping" : "";
  return `/w/${workspaceId}/batches/${b.id}${tail}`;
}

// ---- `/` -------------------------------------------------------------------------------------

export function HomeRedirect() {
  const me = useMe();
  // A 401 goes to sign-in once, coming back here (`next=/`). Another error hands over to the shell,
  // and stays handed over: the shell's own `me` observer refetches the failed query on mount, which
  // resets it to pending, so switching back to <LoadingSession /> here would unmount the shell and
  // loop on /me (the signed-out `/` bug: ~90 calls in 12 s, never reaching sign-in).
  if (me.error instanceof ApiError && me.error.status === 401)
    return <Navigate to="/sign-in" search={{ next: "/" }} replace />;
  if (me.isPending && me.errorUpdateCount === 0) return <LoadingSession />;
  if (me.isError || !me.data) return <Shell>{null}</Shell>; // the shell shows errors and Retry
  const ms = me.data.memberships;
  if (ms.length === 0) return <CreateWorkspacePage firstTime />;
  const remembered = lastWorkspace();
  const target =
    ms.find((m) => m.workspaceId === remembered) ??
    [...ms].sort((a, b) => a.workspaceName.localeCompare(b.workspaceName))[0];
  return <Navigate to="/w/$workspaceId" params={{ workspaceId: target?.workspaceId ?? "" }} />;
}

// ---- Create a workspace --------------------------------------------------------------------

const MAX_NAME = 100;

export function CreateWorkspacePage({ firstTime = false }: { firstTime?: boolean }) {
  return (
    <Shell narrow>
      <CreateWorkspaceForm firstTime={firstTime} />
    </Shell>
  );
}

function CreateWorkspaceForm({ firstTime }: { firstTime: boolean }) {
  const t = useT();
  const me = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [name, setName] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<unknown>(undefined);
  const nameError = !submitted
    ? undefined
    : name.trim() === ""
      ? t("workspaceAdmin.create.nameRequired")
      : name.trim().length > MAX_NAME
        ? t("workspaceAdmin.create.nameTooLong", { max: MAX_NAME })
        : undefined;
  async function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    setProblem(undefined);
    if (name.trim() === "" || name.trim().length > MAX_NAME) return;
    setBusy(true);
    try {
      const ws = await api.createWorkspace(name.trim());
      await qc.invalidateQueries({ queryKey: ME_KEY });
      toast(t("workspaceAdmin.create.success"));
      await navigate({ to: "/w/$workspaceId", params: { workspaceId: ws.id } });
    } catch (err) {
      setProblem(err instanceof ApiError ? err.problem : {});
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mx-auto max-w-[480px] md:pt-[5vh] lg:pt-[10vh]">
      <PageHeading>{t("workspaceAdmin.create.title")}</PageHeading>
      <p className="mt-2 text-body">
        {firstTime && me.memberships.length === 0
          ? t("workspaceAdmin.create.noMembership", { email: me.user.email })
          : t("workspaceAdmin.create.intro")}
      </p>
      {firstTime && me.memberships.length === 0 ? (
        <p className="mt-1 text-dense text-fg-muted">{t("workspaceAdmin.create.orInvite")}</p>
      ) : null}
      <Panel className="mt-4" busy={busy}>
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          {problem !== undefined ? (
            <ErrorState problem={problem} assertive headingLevel={2} />
          ) : null}
          <Input
            label={t("workspaceAdmin.create.name")}
            hint={t("workspaceAdmin.create.nameHint")}
            value={name}
            readOnly={busy}
            onChange={(e) => setName(e.target.value)}
            {...(nameError ? { error: nameError } : {})}
          />
          <Button type="submit" loading={busy} className="w-full md:w-auto md:self-start">
            {busy ? t("workspaceAdmin.create.submitting") : t("workspaceAdmin.create.submit")}
          </Button>
        </form>
      </Panel>
    </div>
  );
}

// ---- Workspace home ------------------------------------------------------------------------

export function WorkspacePage() {
  const { workspaceId } = useParams({ strict: false }) as { workspaceId: string };
  const t = useT();
  return (
    <Shell workspaceId={workspaceId}>
      <WorkspaceHome workspaceId={workspaceId} />
    </Shell>
  );
}

function WorkspaceHome({ workspaceId }: { workspaceId: string }) {
  const t = useT();
  const membership = useMembership(workspaceId);
  const uploadStart = useRef<HTMLInputElement>(null);
  const focusUpload = () => uploadStart.current?.focus();
  useEffect(() => {
    if (window.location.hash === "#upload") uploadStart.current?.focus();
  }, []);
  useEffect(() => {
    if (membership) {
      document.title = t("app.documentTitle", {
        page: `${t("appShell.home.title")} · ${membership.workspaceName}`,
      });
    }
  }, [membership, t]);
  return (
    <div>
      <PageHeading title={`${t("appShell.home.title")} · ${membership?.workspaceName ?? ""}`}>
        {t("appShell.home.title")}
      </PageHeading>
      <p className="mt-2 max-w-3xl text-body">{t("appShell.home.statement")}</p>
      <p className="mt-1 max-w-3xl text-dense text-fg-muted">
        <WithCode text={t("appShell.home.scope", { pack: PACK_REF })} />
      </p>
      <button
        type="button"
        onClick={focusUpload}
        className="focus-ring mt-3 inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
      >
        {t("appShell.home.upload")}
      </button>
      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <BatchesTable workspaceId={workspaceId} onUpload={focusUpload} />
        </div>
        <div className="flex flex-col gap-6 lg:col-span-4">
          <UploadPanel workspaceId={workspaceId} firstControl={uploadStart} />
          {membership?.role === "owner" ? <InvitePanel workspaceId={workspaceId} /> : null}
          {membership?.role === "owner" ? <TokensEntry workspaceId={workspaceId} /> : null}
        </div>
      </div>
    </div>
  );
}

function BatchesTable({ workspaceId, onUpload }: { workspaceId: string; onUpload: () => void }) {
  const t = useT();
  const visible = useVisible();
  const [slow, setSlow] = useState(false);
  const q = useQuery({
    queryKey: ["batches", workspaceId],
    queryFn: () => api.batches(workspaceId),
    refetchInterval: (query) =>
      visible && query.state.data?.batches.some((b) => ACTIVE_STATES.includes(b.status))
        ? 3000
        : false,
  });
  useEffect(() => {
    if (!q.isPending) return;
    const id = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(id);
  }, [q.isPending]);
  // Announce a row's move out of `running`, once.
  const seen = useRef(new Map<string, Batch["status"]>());
  const [announce, setAnnounce] = useState("");
  useEffect(() => {
    for (const b of q.data?.batches ?? []) {
      const before = seen.current.get(b.id);
      if (before && ACTIVE_STATES.includes(before) && !ACTIVE_STATES.includes(b.status)) {
        setAnnounce(
          `${shortHash(b.sha256)}: ${t(`status.${badgeOf(b.status)}.label` as MessageKey)}`,
        );
      }
      seen.current.set(b.id, b.status);
    }
  }, [q.data, t]);
  const membership = useMembership(workspaceId);
  const caption = t("appShell.table.caption", { workspace: membership?.workspaceName ?? "" });

  if (q.isPending) {
    return (
      <div aria-busy="true">
        <p className="text-dense text-fg-muted">
          {slow ? t("appShell.loading.slow") : t("appShell.loading.batches")}
        </p>
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} variant="row" className="mt-2" />
        ))}
      </div>
    );
  }
  if (q.isError) {
    return (
      <ErrorState
        problem={q.error instanceof ApiError ? q.error.problem : {}}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  }
  const batches = q.data.batches;
  if (batches.length === 0) {
    return (
      <EmptyState
        align="start"
        headingLevel={2}
        title={t("appShell.empty.title")}
        body={t("appShell.empty.bodyCsv", { pack: PACK_REF })}
        action={
          <Button variant="secondary" onClick={onUpload}>
            {t("appShell.home.upload")}
          </Button>
        }
      />
    );
  }
  return (
    <>
      <Announce message={announce} />
      {/* Cards below 640px; the table from 640px up. */}
      <h2 className="sr-only sm:hidden">{caption}</h2>
      <ul className="flex flex-col gap-3 sm:hidden">
        {batches.map((b) => (
          <li key={b.id}>
            <a
              href={batchHref(workspaceId, b)}
              className="focus-ring block min-h-target rounded-panel border border-line bg-panel p-3"
            >
              <span className="block text-dense">{formatTime(b.createdAt)}</span>
              <code className="block font-code text-dense">{shortHash(b.sha256)}</code>
              <span className="mt-1 flex flex-wrap items-center gap-2">
                <StatusBadge status={badgeOf(b.status)} size="sm" />
                <span className="text-dense">
                  {ACTIVE_STATES.includes(b.status) && b.recordCount === 0
                    ? t("appShell.table.recordsCounting")
                    : t("appShell.table.recordsCount", { count: b.recordCount })}
                </span>
              </span>
              <span className="mt-1 block text-accent underline">{t(nextStepOf(b).label)}</span>
            </a>
          </li>
        ))}
      </ul>
      <div className="hidden sm:block">
        <Table caption={caption}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("appShell.table.uploaded")}</TableHead>
              <TableHead scope="col">{t("appShell.table.sha256")}</TableHead>
              <TableHead scope="col">{t("appShell.table.status")}</TableHead>
              <TableHead scope="col" numeric>
                {t("appShell.table.records")}
              </TableHead>
              <TableHead scope="col">{t("appShell.table.nextStep")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {batches.map((b) => (
              <TableRow key={b.id}>
                <TableCell>{formatTime(b.createdAt)}</TableCell>
                <TableCell>
                  <code className="font-code">{shortHash(b.sha256)}</code>
                </TableCell>
                <TableCell>
                  <StatusBadge status={badgeOf(b.status)} size="sm" />
                </TableCell>
                <TableCell numeric>
                  {ACTIVE_STATES.includes(b.status) && b.recordCount === 0
                    ? t("appShell.table.recordsCounting")
                    : b.recordCount}
                </TableCell>
                <TableCell>
                  <a
                    href={batchHref(workspaceId, b)}
                    className="focus-ring rounded-control text-accent underline"
                  >
                    {t(nextStepOf(b).label)}
                  </a>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

// ---- Upload panel --------------------------------------------------------------------------

function UploadPanel({
  workspaceId,
  firstControl,
}: {
  workspaceId: string;
  firstControl: React.RefObject<HTMLInputElement | null>;
}) {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const titleId = useId();
  const fileId = useId();
  const [form, setForm] = useState<"hybrid" | "structured">("hybrid");
  const [file, setFile] = useState<File | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [problem, setProblem] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);
  const [duplicate, setDuplicate] = useState<Batch | undefined>();
  const fileButton = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dupNote = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (duplicate) dupNote.current?.focus();
  }, [duplicate]);

  // The system file chooser from the visible button (Enter, Space or a click). `showPicker` is the
  // standard call for this; `click()` is the fallback where it is missing or refused.
  function openPicker() {
    const input = fileInput.current;
    if (!input) return;
    try {
      if (typeof input.showPicker === "function") {
        input.showPicker();
        return;
      }
    } catch {
      // fall through to click()
    }
    input.click();
  }

  function choose(f: File | undefined) {
    setDuplicate(undefined);
    setProblem(undefined);
    if (!f) return;
    if (!ACCEPTED.test(f.name)) {
      setFile(undefined);
      setError(t("upload.error.unsupported"));
      return;
    }
    if (f.size > MAX_BYTES) {
      setFile(undefined);
      setError(t("upload.error.tooLarge", formatSizeAgainst(f.size, MAX_BYTES)));
      return;
    }
    setError(undefined);
    setFile(f);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setProblem(undefined);
    setDuplicate(undefined);
    if (!file) {
      setError(t("upload.error.noFile"));
      fileButton.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const review = LISTS.test(file.name);
      const r = await api.upload(workspaceId, file, form, review ? "review" : "auto");
      await qc.invalidateQueries({ queryKey: ["batches", workspaceId] });
      if (r.created && review) {
        // M2-05: a list's columns, pack and form are confirmed on the mapping screen.
        await navigate({
          to: "/w/$workspaceId/batches/$batchId/mapping",
          params: { workspaceId, batchId: r.batch.id },
        });
      } else if (r.created) {
        toast(t("upload.success.toast", { pack: PACK_REF }));
        await navigate({
          to: "/w/$workspaceId/batches/$batchId",
          params: { workspaceId, batchId: r.batch.id },
        });
      } else {
        setDuplicate(r.batch);
      }
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      if (status === 413) {
        setError(t("upload.error.tooLarge", formatSizeAgainst(file.size, MAX_BYTES)));
      } else if (status === 415) {
        // M2-02: .xls, .xlsb, .xlsm and .ods have a problem type each.
        const type = err instanceof ApiError ? (err.problem.type ?? "") : "";
        const workbook = /upload\.(xls|xlsb|xlsm|ods)_not_supported$/.exec(type)?.[1];
        setError(
          workbook
            ? t("upload.error.workbook", { format: `.${workbook}` })
            : t("upload.error.unsupported"),
        );
      } else if (status === 422 && err instanceof ApiError && reasonCopy(err.problem.reason)) {
        // M2-01: a rejected file answers 422 with its reason; the batch is stored as failed.
        setError(t(reasonCopy(err.problem.reason) as MessageKey));
      } else setProblem(err instanceof ApiError ? err.problem : {});
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel id="upload" labelledBy={titleId} busy={busy}>
      <h2 id={titleId} className="text-title font-semibold">
        {t("upload.dropZone.heading")}
      </h2>
      {error ? (
        <p role="alert" className="mt-2 flex items-start gap-2 text-dense text-st-fail">
          <IconFail aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}
      {problem !== undefined ? (
        <div className="mt-2">
          <ErrorState
            problem={problem}
            assertive
            headingLevel={3}
            onRetry={() => setProblem(undefined)}
          />
        </div>
      ) : null}
      <p className="mt-2 text-dense">
        {t("upload.dropZone.formats")} ·{" "}
        {t("upload.dropZone.limit", { limit: formatBytes(MAX_BYTES) })}
      </p>
      <p className="mt-1 text-dense text-fg-muted">{t("upload.columns.review")}</p>
      <p className="mt-1 text-dense text-fg-muted">
        <WithCode text={t("upload.pack.paymentFiles", { pack: PACK_REF })} />
      </p>
      <form noValidate onSubmit={submit} className="mt-4 flex flex-col gap-4">
        <fieldset disabled={busy} className="flex flex-col gap-2">
          <legend className="text-dense font-medium">{t("upload.form.label")}</legend>
          {(
            [
              ["structured", "upload.form.structured", "upload.form.structuredHint"],
              ["hybrid", "upload.form.hybrid", "upload.form.hybridHint"],
            ] as const
          ).map(([value, label, hint]) => (
            <label
              key={value}
              className="flex min-h-target cursor-pointer items-start gap-3 rounded-control p-1"
            >
              <input
                ref={value === form ? firstControl : undefined}
                type="radio"
                name="form"
                value={value}
                checked={form === value}
                onChange={() => setForm(value)}
                className="focus-ring mt-1 size-5"
              />
              <span>
                <span className="block text-body">{t(label)}</span>
                <span className="block text-dense text-fg-muted">{t(hint)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div>
          <input
            id={fileId}
            ref={fileInput}
            type="file"
            accept=".csv,.xlsx,.xml,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/xml,text/xml,text/plain"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            disabled={busy}
            onChange={(e) => choose(e.target.files?.[0])}
            data-testid="upload-file"
          />
          <Button
            ref={fileButton}
            variant="secondary"
            disabled={busy}
            className="w-full md:w-auto lg:w-full"
            onClick={openPicker}
          >
            {file ? t("upload.actions.chooseAnother") : t("upload.dropZone.choose")}
          </Button>
          {file ? (
            <p className="mt-2 text-dense break-all">
              {t("upload.selected.label")}:{" "}
              <span dir="auto">
                {t("upload.selected.summary", { file: file.name, size: formatBytes(file.size) })}
              </span>
            </p>
          ) : null}
        </div>
        <p className="text-dense text-fg-muted">{t("upload.dropZone.keptUnchanged")}</p>
        <Button
          type="submit"
          variant={duplicate ? "secondary" : "primary"}
          loading={busy}
          className="w-full md:w-auto lg:w-full"
        >
          {busy ? t("upload.actions.uploading") : t("upload.actions.uploadAndCheck")}
        </Button>
        <p role="status" className="text-dense text-fg-muted">
          {busy && file ? t("upload.progress.uploading", { file: file.name }) : ""}
        </p>
      </form>
      {duplicate ? (
        <div
          ref={dupNote}
          tabIndex={-1}
          className="mt-2 flex flex-col gap-2 rounded-control border border-st-review-line bg-st-review-bg p-3 outline-none"
        >
          <p className="flex items-start gap-2 text-dense">
            <IconReview aria-hidden="true" className="mt-0.5 shrink-0 text-st-review" />
            <span>{t("upload.partial.duplicate", { date: formatTime(duplicate.createdAt) })}</span>
          </p>
          <a
            href={batchHref(workspaceId, duplicate)}
            className="focus-ring inline-flex min-h-target items-center justify-center rounded-control bg-accent px-4 font-medium text-on-accent hover:bg-accent-hover"
          >
            {t("upload.partial.openExisting")}
          </a>
        </div>
      ) : null}
    </Panel>
  );
}

// ---- API tokens entry (owners, M3-01: api-tokens.md) ----------------------------------------

function TokensEntry({ workspaceId }: { workspaceId: string }) {
  const t = useT();
  const hintId = useId();
  return (
    <p className="text-dense">
      <a
        href={`/w/${workspaceId}/settings/tokens`}
        aria-describedby={hintId}
        className="focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
      >
        {t("apiTokens.entry.link")}
      </a>
      <span id={hintId} className="block text-fg-muted">
        {t("apiTokens.entry.hint")}
      </span>
    </p>
  );
}

// ---- Invite panel (owners) -----------------------------------------------------------------

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function InvitePanel({ workspaceId }: { workspaceId: string }) {
  const t = useT();
  const titleId = useId();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"reviewer" | "owner">("reviewer");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [problem, setProblem] = useState<unknown>(undefined);
  // The one-time link lives only here, in component state (never URL, storage, logs or a toast).
  const [issued, setIssued] = useState<{
    email: string;
    role: string;
    link: string;
    expiresAt: string;
  }>();
  const emailRef = useRef<HTMLInputElement>(null);
  const linkTitle = useRef<HTMLHeadingElement>(null);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (issued) linkTitle.current?.focus();
  }, [issued]);

  const trimmed = email.trim();
  const emailError = conflict
    ? t("workspaceAdmin.invite.alreadyMember", { email: trimmed })
    : !submitted
      ? undefined
      : trimmed === ""
        ? t("signIn.error.emailRequired")
        : EMAIL.test(trimmed)
          ? undefined
          : t("signIn.error.emailInvalid");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    setConflict(false);
    setProblem(undefined);
    if (!EMAIL.test(trimmed)) {
      emailRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const r = await api.invite(workspaceId, trimmed, role);
      setIssued({
        email: trimmed,
        role,
        link: `${window.location.origin}/invite#token=${r.token}`,
        expiresAt: r.expiresAt,
      });
      setCopied("idle");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflict(true);
        emailRef.current?.focus();
      } else setProblem(err instanceof ApiError ? err.problem : {});
    } finally {
      setBusy(false);
    }
  }

  function done() {
    setIssued(undefined);
    setEmail("");
    setSubmitted(false);
    setRole("reviewer");
    setTimeout(() => emailRef.current?.focus(), 0);
  }

  const roleWord = (r: string) =>
    r === "owner" ? t("signIn.invite.roleOwner") : t("signIn.invite.roleReviewer");

  return (
    <Panel labelledBy={titleId} busy={busy}>
      <h2 id={titleId} className="text-title font-semibold">
        {t("workspaceAdmin.invite.title")}
      </h2>
      <p className="mt-1 text-dense text-fg-muted">{t("workspaceAdmin.invite.noEmail")}</p>
      {issued ? (
        <div className="mt-4 flex flex-col gap-3">
          <h3
            ref={linkTitle}
            tabIndex={-1}
            className="text-lead font-semibold outline-none break-all"
          >
            {t("workspaceAdmin.link.title", { email: issued.email })}
          </h3>
          <p className="text-dense">
            {t("workspaceAdmin.link.role", {
              role:
                issued.role === "owner"
                  ? t("workspaceAdmin.invite.roleOwner")
                  : t("workspaceAdmin.invite.roleReviewer"),
            })}
          </p>
          <div className="flex flex-col gap-2 md:flex-row md:items-end lg:flex-col lg:items-stretch">
            <div className="min-w-0 flex-1">
              <label htmlFor={`${titleId}-link`} className="text-dense font-medium">
                {t("workspaceAdmin.link.label")}
              </label>
              <textarea
                id={`${titleId}-link`}
                readOnly
                rows={3}
                value={issued.link}
                className="focus-ring mt-1 w-full resize-none rounded-control border border-line-strong bg-canvas p-2 font-code text-dense break-all"
                onFocus={(e) => e.currentTarget.select()}
              />
            </div>
            <Button
              variant="primary"
              onClick={() => {
                const clip = navigator.clipboard;
                if (!clip) {
                  setCopied("failed");
                  return;
                }
                void clip.writeText(issued.link).then(
                  () => {
                    setCopied("copied");
                    setTimeout(() => setCopied((c) => (c === "copied" ? "idle" : c)), 2000);
                  },
                  () => setCopied("failed"),
                );
              }}
            >
              {copied === "copied"
                ? t("workspaceAdmin.link.copied")
                : t("workspaceAdmin.link.copy")}
            </Button>
          </div>
          <p role="status" className="text-dense">
            {copied === "copied" ? t("workspaceAdmin.link.copiedAnnounce") : ""}
            {copied === "failed" ? t("workspaceAdmin.link.copyFailed") : ""}
          </p>
          <p className="text-dense">
            {t("workspaceAdmin.link.validity", { time: formatTime(issued.expiresAt) })}
          </p>
          <p className="flex items-start gap-2 rounded-control border border-st-warning-line bg-st-warning-bg p-3 text-dense">
            <IconWarning aria-hidden="true" className="mt-0.5 shrink-0 text-st-warning" />
            <span>
              {t("workspaceAdmin.link.onceNote", {
                email: issued.email,
                role: roleWord(issued.role),
              })}
            </span>
          </p>
          <Button variant="secondary" onClick={done} className="self-start">
            {t("workspaceAdmin.link.done")}
          </Button>
        </div>
      ) : (
        <form noValidate onSubmit={submit} className="mt-4 flex flex-col gap-4">
          {problem !== undefined ? (
            <ErrorState problem={problem} assertive headingLevel={3} />
          ) : null}
          <Input
            ref={emailRef}
            label={t("workspaceAdmin.invite.email")}
            type="email"
            autoComplete="off"
            value={email}
            readOnly={busy}
            onChange={(e) => {
              setEmail(e.target.value);
              setConflict(false);
            }}
            {...(emailError ? { error: emailError } : {})}
          />
          <fieldset disabled={busy} className="flex flex-col gap-2">
            <legend className="text-dense font-medium">{t("workspaceAdmin.invite.role")}</legend>
            {(
              [
                [
                  "reviewer",
                  "workspaceAdmin.invite.roleReviewer",
                  "workspaceAdmin.invite.roleReviewerHint",
                ],
                ["owner", "workspaceAdmin.invite.roleOwner", "workspaceAdmin.invite.roleOwnerHint"],
              ] as const
            ).map(([value, label, hint]) => (
              <label
                key={value}
                className="flex min-h-target cursor-pointer items-start gap-3 rounded-control p-1"
              >
                <input
                  type="radio"
                  name={`${titleId}-role`}
                  value={value}
                  checked={role === value}
                  onChange={() => setRole(value)}
                  className="focus-ring mt-1 size-5"
                />
                <span>
                  <span className="block text-body">{t(label)}</span>
                  <span className="block text-dense text-fg-muted">{t(hint)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <Button type="submit" loading={busy} className="w-full md:w-auto lg:w-full">
            {busy ? t("workspaceAdmin.invite.submitting") : t("workspaceAdmin.invite.submit")}
          </Button>
        </form>
      )}
    </Panel>
  );
}
