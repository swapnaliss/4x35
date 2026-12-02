// Export `/w/:workspaceId/batches/:batchId/export` (M2-22, docs/design/screens/export.md): what will
// be exported, the undecided count (export allowed, with a warning), the signature warning, the
// latest export's artefacts with size, SHA-256 and download, and previous exports with hash and
// person. Each download is fetched as a blob and its SHA-256 checked before it is saved. Keyboard:
// 1 / 2 / 3 download the payment file / the list / the audit report, b goes back, ? lists the keys
// (single keys can be turned off, WCAG 2.1.4). Wording: "checked against <pack>@<version>".
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { Shell } from "../../../app/Shell";
import { useEndOnUnauthorized, useMe } from "../../../app/session";
import {
  formatBytes,
  formatTime,
  HashWithCopy,
  PageHeading,
  Panel,
  shortHash,
  useToast,
} from "../../../app/ui";
import { EmptyState } from "../../../components/EmptyState";
import { ErrorState } from "../../../components/ErrorState";
import { IconInfo, IconRunning, IconWarning } from "../../../components/icons";
import { StatusBadge } from "../../../components/StatusBadge";
import { Button } from "../../../components/ui/Button";
import { Dialog, DialogContent } from "../../../components/ui/Dialog";
import { Skeleton } from "../../../components/ui/Skeleton";
import { type MessageKey, useT } from "../../../i18n";
import {
  ApiError,
  api,
  type ExportFile,
  type ExportOverview,
  type ExportSet,
  sha256Hex,
} from "../../../lib/api";

const SHORTCUTS_KEY = "4x35.export.shortcuts";
const linkClass =
  "focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7";

function readShortcuts(): boolean {
  try {
    return window.localStorage.getItem(SHORTCUTS_KEY) !== "off";
  } catch {
    return true;
  }
}

const EOL_NAME: Record<string, string> = { CRLF: "CRLF", LF: "LF", CR: "CR" };
const DELIMITER_NAME: Record<string, string> = {
  ",": "comma",
  ";": "semicolon",
  "\t": "tab",
  "|": "pipe",
};

/** Downloads one artefact as a blob, checks its SHA-256, then saves it under the server's name. */
function useDownload(workspaceId: string) {
  const t = useT();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, unknown>>({});
  const run = useCallback(
    async (file: ExportFile) => {
      setBusy(file.id);
      setErrors((e) => ({ ...e, [file.id]: undefined }));
      try {
        const { blob, name } = await api.downloadExport(workspaceId, file.id);
        const got = await sha256Hex(blob);
        if (got !== file.sha256) throw new ApiError(0, {});
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        toast(t("export.success.saved", { file: name, hash: shortHash(got) }));
      } catch (err) {
        setErrors((e) => ({ ...e, [file.id]: err instanceof ApiError ? err.problem : {} }));
      } finally {
        setBusy(null);
      }
    },
    [workspaceId, t, toast],
  );
  return { run, busy, errors };
}

export function ExportPage() {
  const { workspaceId, batchId } = useParams({ strict: false }) as {
    workspaceId: string;
    batchId: string;
  };
  const t = useT();
  const toast = useToast();
  const me = useMe();
  const qc = useQueryClient();
  const [pendingSet, setPendingSet] = useState<string | null>(null);
  const overview = useQuery({
    queryKey: ["exports", workspaceId, batchId],
    queryFn: () => api.exportOverview(workspaceId, batchId),
    retry: false,
    refetchInterval: (q) =>
      pendingSet !== null && !q.state.data?.sets.some((s) => s.id === pendingSet) ? 1000 : false,
  });
  useEndOnUnauthorized(overview.error);
  const data = overview.data;
  useEffect(() => {
    if (pendingSet !== null && data?.sets.some((s) => s.id === pendingSet)) {
      setPendingSet(null);
      toast(t("export.m2.created"));
    }
  }, [pendingSet, data, toast, t]);

  const [confirm, setConfirm] = useState(false);
  const [newMsgId, setNewMsgId] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<unknown>(undefined);
  const latestRef = useRef<HTMLHeadingElement>(null);
  const download = useDownload(workspaceId);

  const create = async () => {
    setCreating(true);
    setCreateError(undefined);
    try {
      const r = await api.createExport(
        workspaceId,
        batchId,
        data?.batch.signed ? { confirmSignature: confirm, newMsgId } : {},
        crypto.randomUUID(),
      );
      if ("status" in r) setPendingSet(r.setId);
      else toast(t("export.m2.created"));
      await qc.invalidateQueries({ queryKey: ["exports", workspaceId, batchId] });
      if (!("status" in r)) setTimeout(() => latestRef.current?.focus(), 0);
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.problem : {});
    } finally {
      setCreating(false);
    }
  };

  const latest: ExportSet | undefined = data?.sets[0];
  const byKind = (k: string) => latest?.artefacts.find((a) => a.kind === k);
  const isPayment = data?.batch.format === "pain001" || data?.batch.format === "mt101";
  const backHref = isPayment
    ? `/w/${workspaceId}/batches/${batchId}/preflight`
    : `/w/${workspaceId}/batches/${batchId}/review`;

  // Page shortcuts (not in inputs or dialogs): 1, 2, 3, b and ?.
  const [shortcuts, setShortcuts] = useState(readShortcuts);
  const [helpOpen, setHelpOpen] = useState(false);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [role='dialog']")) return;
      if (!shortcuts) return;
      const file =
        e.key === "1"
          ? byKind("payment-file")
          : e.key === "2"
            ? byKind("corrected-list")
            : e.key === "3"
              ? byKind("audit-csv")
              : undefined;
      if (file) {
        e.preventDefault();
        void download.run(file);
      } else if (e.key === "b") {
        e.preventDefault();
        window.location.assign(backHref);
      } else if (e.key === "?") {
        e.preventDefault();
        setHelpOpen(true);
      }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  });
  const setShortcutsOn = (v: boolean) => {
    setShortcuts(v);
    try {
      window.localStorage.setItem(SHORTCUTS_KEY, v ? "on" : "off");
    } catch {
      // private mode: the choice lasts for this page only
    }
  };

  const gone =
    overview.error instanceof ApiError &&
    (overview.error.status === 404 ||
      overview.error.status === 403 ||
      overview.error.status === 410);
  const crumbs = [
    { label: t("appShell.breadcrumb.batches"), to: `/w/${workspaceId}` },
    {
      label: data ? (
        <>
          {t("appShell.breadcrumb.batch", { hash: "" })}
          <code className="font-code">{shortHash(data.batch.sha256)}</code>
        </>
      ) : (
        t("batchStatus.page.title")
      ),
      to: `/w/${workspaceId}/batches/${batchId}`,
    },
    { label: t("export.header.title") },
  ];

  let body: ReactNode;
  if (overview.isPending) {
    body = (
      <section
        aria-busy="true"
        aria-label={t("export.progress.loading")}
        className="flex flex-col gap-3"
        data-testid="export-state-loading"
      >
        <p className="text-dense text-fg-muted">{t("export.progress.loading")}</p>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} variant="block" className="h-24" />
        ))}
      </section>
    );
  } else if (gone) {
    body = (
      <div data-testid="export-state-gone">
        <EmptyState
          icon={<IconInfo />}
          title={t("export.error.purged")}
          headingLevel={2}
          action={
            <a href={`/w/${workspaceId}`} className={linkClass}>
              {t("export.error.backToBatches")}
            </a>
          }
        />
      </div>
    );
  } else if (overview.isError || !data) {
    body = (
      <div data-testid="export-state-error">
        <ErrorState
          problem={overview.error instanceof ApiError ? overview.error.problem : {}}
          headingLevel={2}
          onRetry={() => void overview.refetch()}
          retrying={overview.isFetching}
        />
      </div>
    );
  } else {
    body = (
      <Loaded
        data={data}
        workspaceId={workspaceId}
        batchId={batchId}
        meId={me.data?.user.id}
        confirm={confirm}
        onConfirm={setConfirm}
        newMsgId={newMsgId}
        onNewMsgId={setNewMsgId}
        creating={creating}
        queued={pendingSet !== null}
        createError={createError}
        onCreate={() => void create()}
        latestRef={latestRef}
        download={download}
        backHref={backHref}
        onHelp={() => setHelpOpen(true)}
      />
    );
  }

  return (
    <Shell workspaceId={workspaceId} crumbs={crumbs}>
      <div className="flex flex-col gap-4">
        <PageHeading>{t("export.header.title")}</PageHeading>
        {body}
      </div>
      <ShortcutsDialog
        open={helpOpen}
        onOpenChange={setHelpOpen}
        on={shortcuts}
        onToggle={setShortcutsOn}
      />
    </Shell>
  );
}

function Loaded({
  data,
  workspaceId,
  batchId,
  meId,
  confirm,
  onConfirm,
  newMsgId,
  onNewMsgId,
  creating,
  queued,
  createError,
  onCreate,
  latestRef,
  download,
  backHref,
  onHelp,
}: {
  data: ExportOverview;
  workspaceId: string;
  batchId: string;
  meId: string | undefined;
  confirm: boolean;
  onConfirm: (v: boolean) => void;
  newMsgId: boolean;
  onNewMsgId: (v: boolean) => void;
  creating: boolean;
  queued: boolean;
  createError: unknown;
  onCreate: () => void;
  latestRef: React.RefObject<HTMLHeadingElement | null>;
  download: ReturnType<typeof useDownload>;
  backHref: string;
  onHelp: () => void;
}) {
  const t = useT();
  const confirmId = useId();
  const msgIdId = useId();
  const { batch, counts, preflight, paymentFile, refusal } = data;
  const isPain = batch.format === "pain001";
  const isList = batch.format === "csv" || batch.format === "xlsx";
  const latest = data.sets[0];
  const reviewHref = (status?: string) =>
    `/w/${workspaceId}/batches/${batchId}/review${status ? `?status=${status}` : ""}`;
  const blocked =
    refusal === "not_ready" || refusal === "no_preflight" || refusal === "gone" ? refusal : null;
  const needsConfirm = isPain && batch.signed && !confirm;
  const nothingDecided = isList && counts.approved + counts.edited === 0;
  const actorName = (s: { actorId: string; actorKind: string }) =>
    s.actorKind === "token"
      ? t("export.m2.actorToken")
      : s.actorId === meId
        ? t("export.m2.actorYou")
        : t("export.m2.actorReviewer");
  const packOf = (s: ExportSet) =>
    String((s.artefacts[0]?.meta as { pack?: string } | undefined)?.pack ?? batch.packRef);

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="flex flex-col gap-6 lg:col-span-8">
        <p className="max-w-3xl text-body">{t("export.m2.intro")}</p>
        {batch.fileName ? (
          <p className="text-dense text-fg-muted">
            <code className="font-code break-all">{batch.fileName}</code>
          </p>
        ) : null}

        {counts ? (
          <section aria-labelledby="export-summary" className="flex flex-col gap-2">
            <h2 id="export-summary" className="text-title font-semibold">
              {t("export.summary.title")}
            </h2>
            <ul className="flex flex-col gap-1 text-body md:flex-row md:flex-wrap md:gap-x-4">
              <li>
                <a className={linkClass} href={reviewHref("approved")}>
                  {t("export.summary.approved", { count: counts.approved })}
                </a>
              </li>
              <li>
                <a className={linkClass} href={reviewHref("edited")}>
                  {t("export.summary.edited", { count: counts.edited })}
                </a>
              </li>
              <li>
                <a className={linkClass} href={reviewHref("unknown")}>
                  {t("export.summary.unknown", { count: counts.unknown })}
                </a>
              </li>
              <li>
                <a className={linkClass} href={reviewHref("pending")}>
                  {t("export.summary.pending", { count: counts.pending })}
                </a>
              </li>
            </ul>
            {counts.pending > 0 ? (
              <Note tone="warning" testId="export-undecided">
                {t("export.m2.undecided", { count: counts.pending })}
              </Note>
            ) : null}
          </section>
        ) : null}

        {isPain && paymentFile.reason === "version_read_only" ? (
          <Note tone="info" testId="export-read-only">
            {t("export.m2.readOnly")}
          </Note>
        ) : null}
        {blocked === "no_preflight" ? (
          <Note tone="info" testId="export-no-preflight">
            {t("export.m2.noPreflight")}{" "}
            <a className={linkClass} href={`/w/${workspaceId}/batches/${batchId}/preflight`}>
              {t("export.m2.goPreflight")}
            </a>
          </Note>
        ) : null}
        {blocked === "not_ready" ? (
          <Note tone="info" testId="export-not-ready">
            {t("export.m2.notReady")}
          </Note>
        ) : null}

        {isPain && batch.signed ? (
          <section
            aria-labelledby="export-signature"
            className="flex flex-col gap-2 rounded-panel border border-line-strong bg-panel p-4"
            data-testid="export-signature"
          >
            <h2 id="export-signature" className="flex items-center gap-2 text-title font-semibold">
              <IconWarning aria-hidden="true" className="text-warning" />
              {t("export.m2.signatureTitle")}
            </h2>
            <p className="text-body">{t("export.m2.signatureBody")}</p>
            <div className="flex items-start gap-2">
              <input
                id={confirmId}
                type="checkbox"
                className="focus-ring mt-1 size-5"
                checked={confirm}
                onChange={(e) => onConfirm(e.target.checked)}
              />
              <label htmlFor={confirmId} className="text-body">
                {t("export.m2.signatureConfirm")}
              </label>
            </div>
            <div className="flex items-start gap-2">
              <input
                id={msgIdId}
                type="checkbox"
                className="focus-ring mt-1 size-5"
                checked={newMsgId}
                disabled={!confirm}
                onChange={(e) => onNewMsgId(e.target.checked)}
              />
              <label htmlFor={msgIdId} className="text-body">
                {t("export.m2.newMsgId")}
              </label>
            </div>
          </section>
        ) : null}

        {createError !== undefined ? (
          <ErrorState
            problem={createError}
            assertive
            headingLevel={2}
            onRetry={onCreate}
            retrying={creating}
          />
        ) : null}

        <div className="flex flex-col gap-2">
          <Button
            variant={latest ? "secondary" : "primary"}
            loading={creating}
            disabled={blocked !== null || needsConfirm || queued}
            onClick={onCreate}
            className="w-full md:w-auto md:self-start"
            data-testid="export-create"
          >
            {creating
              ? t("export.m2.creating")
              : latest
                ? t("export.m2.createAgain")
                : t("export.m2.create")}
          </Button>
          {needsConfirm && blocked === null ? (
            <p className="text-dense text-fg-muted">{t("export.m2.signatureNeeded")}</p>
          ) : null}
          {latest ? <p className="text-dense text-fg-muted">{t("export.m2.newEachTime")}</p> : null}
          <p role="status" className="sr-only">
            {creating ? t("export.m2.creating") : queued ? t("export.m2.queued") : ""}
          </p>
          {queued ? (
            <p className="flex items-center gap-2 text-body" data-testid="export-queued">
              <IconRunning aria-hidden="true" />
              {t("export.m2.queued")}
            </p>
          ) : null}
        </div>

        <section aria-labelledby="export-latest" className="flex flex-col gap-3">
          <h2
            id="export-latest"
            ref={latestRef}
            tabIndex={-1}
            className="text-title font-semibold focus:outline-none"
          >
            {t("export.m2.latest")}
          </h2>
          {latest ? (
            <ol className="flex flex-col gap-4" data-testid="export-artefacts">
              <ArtefactCards
                set={latest}
                data={data}
                download={download}
                onRetry={onCreate}
                retrying={creating}
                preflightHref={`/w/${workspaceId}/batches/${batchId}/preflight`}
              />
            </ol>
          ) : nothingDecided ? (
            <div data-testid="export-state-empty">
              <EmptyState
                title={t("export.empty.title")}
                body={t("export.empty.body")}
                headingLevel={3}
                align="start"
                action={
                  <a className={linkClass} href={reviewHref()}>
                    {t("export.empty.review")}
                  </a>
                }
              />
            </div>
          ) : (
            <p className="text-body text-fg-muted" data-testid="export-state-empty">
              {t("export.m2.noExportYet")}
            </p>
          )}
        </section>

        <section aria-labelledby="export-history" className="flex flex-col gap-3">
          <h2 id="export-history" className="text-title font-semibold">
            {t("export.history.title")}
          </h2>
          {data.sets.length === 0 ? (
            <p className="text-body text-fg-muted">{t("export.m2.historyEmpty")}</p>
          ) : (
            <ul
              className="flex flex-col gap-3"
              aria-label={t("export.history.caption")}
              data-testid="export-history"
            >
              {data.sets.map((s) => (
                <li key={s.id} className="rounded-panel border border-line bg-panel p-3">
                  <p className="text-body">
                    <span className="font-semibold">{formatTime(s.at)}</span> ·{" "}
                    {t("export.history.person")}: {actorName(s)} · {t("export.history.pack")}:{" "}
                    <code className="font-code">{packOf(s)}</code>
                  </p>
                  <ul className="mt-2 flex flex-col gap-1 text-dense">
                    {s.artefacts.map((a) => (
                      <li key={a.id} className="flex flex-col md:flex-row md:gap-2">
                        <code className="font-code break-all">{a.fileName}</code>
                        <code className="font-code break-all text-fg-muted">
                          <span aria-hidden="true">{shortHash(a.sha256)}</span>
                          <span className="sr-only">
                            {t("export.artefact.hashLabel", { hash: shortHash(a.sha256) })}
                          </span>
                        </code>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </section>
        <p className="text-dense text-fg-muted">{t("export.note.retention")}</p>
      </div>

      <aside className="lg:col-span-4" aria-labelledby="export-panel">
        <Panel labelledBy="export-panel" className="flex flex-col gap-3">
          <h2 id="export-panel" className="text-title font-semibold">
            {t("export.panel.title")}
          </h2>
          {preflight ? (
            <>
              <p className="text-dense">
                {t("export.header.scope", { pack: preflight.pack, time: formatTime(preflight.at) })}
              </p>
              <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-dense">
                <dt>{t("export.m2.before")}</dt>
                <dd>
                  <StatusBadge status="fail" count={preflight.before.red} size="sm" />
                </dd>
                {paymentFile.reason === "version_read_only" ? null : (
                  <>
                    <dt>{t("export.m2.after")}</dt>
                    <dd>
                      <StatusBadge
                        status={preflight.after.red > 0 ? "fail" : "pass"}
                        count={
                          preflight.after.red > 0 ? preflight.after.red : preflight.after.green
                        }
                        size="sm"
                      />
                    </dd>
                  </>
                )}
              </dl>
            </>
          ) : (
            <p className="text-dense">
              {t("export.m2.auditRecords", {
                count: counts.approved + counts.edited + counts.unknown,
                pack: batch.packRef,
              })}
            </p>
          )}
          <p className="text-dense text-fg-muted">
            <a className={linkClass} href={backHref}>
              {isPain || batch.format === "mt101"
                ? t("export.actions.backToPreflight")
                : t("export.m2.backToReview")}
            </a>
          </p>
          <Button variant="ghost" size="sm" onClick={onHelp} className="self-start">
            {t("export.m2.shortcutsShow")}
          </Button>
        </Panel>
      </aside>
    </div>
  );
}

function Note({
  tone,
  children,
  testId,
}: {
  tone: "warning" | "info";
  children: ReactNode;
  testId: string;
}) {
  return (
    <p
      className="flex items-start gap-2 rounded-panel border border-line bg-panel p-3 text-body"
      data-testid={testId}
    >
      {tone === "warning" ? (
        <IconWarning aria-hidden="true" className="mt-0.5 shrink-0 text-warning" />
      ) : (
        <IconInfo aria-hidden="true" className="mt-0.5 shrink-0" />
      )}
      <span>{children}</span>
    </p>
  );
}

function ArtefactCards({
  set,
  data,
  download,
  onRetry,
  retrying,
  preflightHref,
}: {
  set: ExportSet;
  data: ExportOverview;
  download: ReturnType<typeof useDownload>;
  onRetry: () => void;
  retrying: boolean;
  preflightHref: string;
}) {
  const t = useT();
  const find = (k: string) => set.artefacts.find((a) => a.kind === k);
  const payment = find("payment-file");
  const list = find("corrected-list");
  const auditCsv = find("audit-csv");
  const auditJson = find("audit-json");
  const original = find("original");
  const notes = ((auditCsv?.meta as { notes?: string[] } | undefined)?.notes ?? []).filter(
    (n) => typeof n === "string",
  );
  const withheld =
    (
      auditCsv?.meta as
        | { withheld?: { reason?: string; detail?: string | null } | null }
        | undefined
    )?.withheld ?? null;
  const keptCount = data.counts.pending + data.counts.unknown;
  const kept =
    keptCount > 0 ? (
      <p className="text-dense text-fg-muted" data-testid="artefact-kept-original">
        {t("export.artefact.keptOriginal", { count: keptCount })}
      </p>
    ) : null;
  const preflightLink = (
    <a className={linkClass} href={preflightHref} data-testid="artefact-preflight-link">
      {t("export.m2.goPreflight")}
    </a>
  );
  const cards: ReactNode[] = [];
  if (data.batch.format === "pain001" || data.batch.format === "mt101") {
    const readOnly = data.paymentFile.reason === "version_read_only";
    const schemaFailed = !payment && withheld?.reason === "schema";
    const version = (data.batch.messageVersion ?? "").replace(/^pain\.001\.001\./, "");
    const m = (payment?.meta ?? {}) as {
      changed?: number;
      total?: number;
      messageVersion?: string;
    };
    cards.push(
      <Card
        key="payment"
        testId="artefact-payment-file"
        title={t("export.artefact.paymentFile")}
        format={
          data.batch.format === "mt101"
            ? t("export.m2.mt101Format")
            : t("export.artefact.paymentFormat", { version: data.batch.messageVersion ?? "" })
        }
        status={
          payment
            ? data.preflight && data.preflight.remaining > 0
              ? {
                  status: "warning",
                  label: t("export.artefact.readyWithNotes", {
                    count: data.preflight.remaining,
                    pack: data.preflight.pack,
                  }),
                }
              : { status: "pass", label: t("export.artefact.ready") }
            : { status: "fail", label: t("export.artefact.notAvailable") }
        }
        description={
          payment
            ? t("export.artefact.paymentChanged", { changed: m.changed ?? 0, total: m.total ?? 0 })
            : schemaFailed
              ? t("export.error.schema", { version, detail: withheld?.detail ?? "" })
              : t("export.m2.notOffered", {
                  reason: readOnly
                    ? t("export.m2.readOnly")
                    : (notes[0] ?? t("export.artefact.notAvailable")),
                })
        }
        files={
          payment ? [{ file: payment, label: t("export.m2.downloadPayment"), primary: true }] : []
        }
        download={download}
        extra={
          <>
            {payment ? kept : null}
            {payment && data.preflight && data.preflight.remaining > 0 ? preflightLink : null}
            {!payment && !readOnly ? (
              <div
                className="flex flex-col gap-2 md:flex-row md:items-center"
                data-testid="artefact-payment-error"
              >
                {schemaFailed ? preflightLink : null}
                <Button
                  variant="secondary"
                  loading={retrying}
                  onClick={onRetry}
                  className="w-full min-h-12 md:min-h-11 md:w-auto lg:min-h-9"
                  data-testid="artefact-retry"
                >
                  {t("components.errorState.retry")}
                </Button>
              </div>
            ) : null}
          </>
        }
      />,
    );
  }
  if (list) {
    const m = list.meta as {
      counts?: { changed?: number; total?: number };
      encoding?: string;
      delimiter?: string;
      eol?: string;
      columns?: string[];
    };
    cards.push(
      <Card
        key="list"
        testId="artefact-corrected-list"
        title={t("export.artefact.list")}
        format={
          data.batch.format === "csv"
            ? t("export.artefact.listFormat", {
                format: "CSV",
                encoding: m.encoding ?? "",
                delimiter: DELIMITER_NAME[m.delimiter ?? ""] ?? m.delimiter ?? "",
                lineEnding: EOL_NAME[m.eol ?? ""] ?? m.eol ?? "",
              })
            : "XLSX"
        }
        status={{ status: "pass", label: t("export.artefact.ready") }}
        description={`${t("export.artefact.listChanged", {
          changed: m.counts?.changed ?? 0,
          total: m.counts?.total ?? 0,
        })} ${t("export.m2.listColumns", { columns: (m.columns ?? []).join(", ") })}`}
        files={[{ file: list, label: t("export.m2.downloadList"), primary: true }]}
        download={download}
        extra={kept}
      />,
    );
  }
  if (auditCsv && auditJson) {
    const m = auditCsv.meta as { records?: number; pack?: string };
    cards.push(
      <Card
        key="audit"
        testId="artefact-audit"
        title={t("export.artefact.audit")}
        format={t("export.artefact.auditFormat")}
        status={{ status: "pass", label: t("export.artefact.ready") }}
        description={`${t("export.artefact.auditContents")} ${t("export.m2.auditRecords", {
          count: m.records ?? 0,
          pack: m.pack ?? data.batch.packRef,
        })}`}
        files={[
          { file: auditCsv, label: t("export.m2.downloadAuditCsv"), primary: false },
          { file: auditJson, label: t("export.m2.downloadAuditJson"), primary: false },
        ]}
        download={download}
      />,
    );
  }
  if (original) {
    cards.push(
      <Card
        key="original"
        testId="artefact-original"
        title={t("export.artefact.original")}
        format={t("export.artefact.hashMatches")}
        status={
          original.sha256 === data.batch.sha256
            ? { status: "pass", label: t("export.artefact.ready") }
            : { status: "fail", label: t("export.artefact.notAvailable") }
        }
        description={t("export.m2.originalContents")}
        files={
          original.sha256 === data.batch.sha256
            ? [{ file: original, label: t("export.artefact.downloadOriginal"), primary: false }]
            : []
        }
        download={download}
      />,
    );
  }
  return <>{cards}</>;
}

function Card({
  testId,
  title,
  format,
  status,
  description,
  files,
  download,
  extra,
}: {
  testId: string;
  title: string;
  format: string;
  status: { status: "pass" | "warning" | "fail"; label: string };
  description: string;
  files: { file: ExportFile; label: string; primary: boolean }[];
  download: ReturnType<typeof useDownload>;
  extra?: ReactNode;
}) {
  const t = useT();
  const titleId = useId();
  return (
    <li
      aria-labelledby={titleId}
      data-testid={testId}
      className="flex flex-col gap-2 rounded-panel border border-line bg-panel p-4"
    >
      <h3 id={titleId} className="text-body font-semibold">
        {title}
      </h3>
      <StatusBadge
        status={status.status}
        label={status.label}
        className="max-w-full self-start whitespace-normal!"
      />
      <p className="text-dense text-fg-muted">{format}</p>
      <p className="text-body">{description}</p>
      {extra}
      {files.map(({ file, label, primary }) => (
        <div
          key={file.id}
          className="flex flex-col gap-2 border-t border-line pt-2 md:flex-row md:items-center md:justify-between"
        >
          <div className="flex flex-col gap-1 text-dense">
            <code className="font-code break-all">{file.fileName}</code>
            <span>
              {t("export.artefact.size", { size: formatBytes(file.size) })} ·{" "}
              {t("export.artefact.sha256")}{" "}
              <HashWithCopy
                sha256={file.sha256}
                label={t("export.artefact.hashLabel", { hash: shortHash(file.sha256) })}
                copyLabel={`${t("export.artefact.copyHash")}: ${file.fileName}`}
                copiedMessage={t("export.artefact.hashCopied")}
              />
            </span>
          </div>
          <Button
            variant={primary ? "primary" : "secondary"}
            loading={download.busy === file.id}
            onClick={() => void download.run(file)}
            className="w-full min-h-12 md:min-h-11 md:w-auto lg:min-h-9"
            data-testid={`download-${file.kind}`}
          >
            {download.busy === file.id ? t("export.artefact.downloading") : label}
          </Button>
          {download.errors[file.id] !== undefined ? (
            <ErrorState
              problem={download.errors[file.id]}
              headingLevel={4}
              onRetry={() => void download.run(file)}
            />
          ) : null}
        </div>
      ))}
    </li>
  );
}

function ShortcutsDialog({
  open,
  onOpenChange,
  on,
  onToggle,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  on: boolean;
  onToggle: (on: boolean) => void;
}) {
  const t = useT();
  const toggleId = useId();
  const rows: [string, MessageKey][] = [
    ["1", "export.m2.keyPayment"],
    ["2", "export.m2.keyList"],
    ["3", "export.m2.keyAudit"],
    ["b", "export.m2.keyBack"],
    ["?", "export.m2.keyHelp"],
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t("export.m2.shortcutsTitle")}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-dense">
          {rows.map(([k, label]) => (
            <div key={label} className="contents">
              <dt>
                <kbd className="rounded-chip border border-line-strong bg-panel-raised px-1.5 font-code text-cap">
                  {k}
                </kbd>
              </dt>
              <dd className="text-fg">{t(label)}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4 flex items-start gap-2">
          <input
            id={toggleId}
            type="checkbox"
            className="focus-ring mt-1 size-5"
            checked={on}
            onChange={(e) => onToggle(e.target.checked)}
          />
          <label htmlFor={toggleId} className="text-body">
            {t("export.m2.shortcutsToggle")}
          </label>
        </div>
      </DialogContent>
    </Dialog>
  );
}
