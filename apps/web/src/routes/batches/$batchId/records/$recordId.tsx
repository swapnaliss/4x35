// Record detail `/w/:workspaceId/batches/:batchId/records/:recordId` (M2-19,
// docs/design/screens/record-detail.md, `.kiro/specs/review/` R23–R31). One record: the original
// lines with the focused field's source span highlighted (D1), every element the form and message
// version allow with value, provenance and reason (an empty field says why it was not guessed),
// findings checked against the batch's pack, the decision history, and the actions of the M2-17 API:
// approve, a whole-record edit (one `edit` decision, values never cut), mark unknown and reopen.
// `[` / `]` walk the review grid's filter (search params); Back returns focus to the grid row.
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Shell, useSession } from "../../../../app/Shell";
import { useEndOnUnauthorized } from "../../../../app/session";
import { Announce, formatTime, PageHeading } from "../../../../app/ui";
import { EmptyState } from "../../../../components/EmptyState";
import { ErrorState } from "../../../../components/ErrorState";
import { ConflictPanel, StatePanel } from "../../../../components/record/ConflictPanel";
import { FieldTable } from "../../../../components/record/FieldTable";
import {
  absentElements,
  actorName,
  changedRows,
  editFields,
  type FieldRow,
  fieldRows,
  INDIVIDUAL,
  isDecided,
  mandatoryGaps,
  reapply,
  reasonOf,
} from "../../../../components/record/model";
import { OriginalLines } from "../../../../components/record/OriginalLines";
import { FindingsList, HistoryList } from "../../../../components/record/SidePanels";
import {
  badgeOf,
  elementLabel,
  langOf,
  type ReviewSearch,
  readSearch,
  toFilter,
} from "../../../../components/review/model";
import { StatusBadge } from "../../../../components/StatusBadge";
import { Button } from "../../../../components/ui/Button";
import { Dialog, DialogContent } from "../../../../components/ui/Dialog";
import { Skeleton } from "../../../../components/ui/Skeleton";
import { Toast } from "../../../../components/ui/Toast";
import { type MessageKey, useT } from "../../../../i18n";
import {
  ApiError,
  api,
  type EditField,
  patient,
  type QueuePage,
  type RecordDetail,
  type RecordStatus,
  type ReviewAction,
} from "../../../../lib/api";
import { cn } from "../../../../lib/cn";
import { focusRowOnReturn } from "../review";

const PAGE = 200;
const RECORD_ROUTE = "/w/$workspaceId/batches/$batchId/records/$recordId";
const REVIEW_ROUTE = "/w/$workspaceId/batches/$batchId/review";

const isTextField = (el: Element | null) => {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) {
    return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(
      el.type,
    );
  }
  return false;
};
const reasonOfError = (e: unknown): string | null =>
  e instanceof ApiError && typeof e.problem.type === "string"
    ? (e.problem.type.split("/").at(-1) ?? null)
    : null;

export function RecordDetailPage() {
  const { workspaceId, batchId, recordId } = useParams({ strict: false }) as {
    workspaceId: string;
    batchId: string;
    recordId: string;
  };
  const t = useT();
  return (
    <Shell
      workspaceId={workspaceId}
      wide
      crumbs={[
        { label: t("appShell.breadcrumb.batches"), to: `/w/${workspaceId}` },
        { label: t("recordDetail.header.back"), to: `/w/${workspaceId}/batches/${batchId}/review` },
      ]}
    >
      <RecordDetailBody
        key={recordId}
        workspaceId={workspaceId}
        batchId={batchId}
        recordId={recordId}
      />
    </Shell>
  );
}

type DialogKind = "approve" | "unknown" | "reopen" | "discard";
interface ToastState {
  title: string;
  variant: "success" | "error" | "info";
  action?: { label: string; onClick: () => void };
}

/** The page body, one component per record id (so the grid can host it in a side panel later). */
export function RecordDetailBody({
  workspaceId,
  batchId,
  recordId,
}: {
  workspaceId: string;
  batchId: string;
  recordId: string;
}) {
  const t = useT();
  const me = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const search = readSearch(useSearch({ strict: false }) as Record<string, unknown>);
  const searchKey = JSON.stringify(search);
  // biome-ignore lint/correctness/useExhaustiveDependencies: searchKey is the identity of search
  const filter = useMemo(() => toFilter(search), [searchKey]);

  const detailKey = useMemo(
    () => ["record-detail", workspaceId, recordId] as const,
    [workspaceId, recordId],
  );
  const detail = useQuery({
    queryKey: detailKey,
    queryFn: () => patient(() => api.record(workspaceId, recordId)),
    retry: false,
  });
  // The grid's list for this filter (the same cache entry the review queue fills).
  const list = useInfiniteQuery({
    queryKey: ["review-queue", workspaceId, batchId, filter.query] as const,
    queryFn: ({ pageParam }) =>
      patient(() =>
        api.records(workspaceId, batchId, {
          ...filter.query,
          limit: PAGE,
          ...(pageParam ? { cursor: pageParam } : {}),
        }),
      ),
    initialPageParam: "" as string,
    getNextPageParam: (p: QueuePage) => p.nextCursor ?? undefined,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  useEndOnUnauthorized(detail.error);

  // Previous / next: positions in the filtered list; kept when this record leaves the filter.
  const ids = useMemo(
    () => (list.data?.pages.flatMap((p) => p.items) ?? []).filter(filter.keep).map((r) => r.id),
    [list.data, filter],
  );
  const known = useRef<{ ids: string[]; at: number }>({ ids: [], at: -1 });
  const at = ids.indexOf(recordId);
  if (at >= 0) known.current = { ids, at };
  const nav = known.current;
  const prevId = nav.at > 0 ? nav.ids[nav.at - 1] : undefined;
  const nextId = nav.at >= 0 ? nav.ids[nav.at + 1] : undefined;
  useEffect(() => {
    if (
      nav.at >= 0 &&
      nav.at >= nav.ids.length - 2 &&
      list.hasNextPage &&
      !list.isFetchingNextPage
    ) {
      void list.fetchNextPage();
    }
  }, [nav.at, nav.ids.length, list]);

  const d = detail.data;
  const status = d?.record.status;
  const lang = langOf(
    d?.record.countryHint ?? null,
    d ? [d.record.name ?? "", ...d.record.originalLines].join("\n") : undefined,
  );
  const pack = d?.proposal?.pack ?? (d ? `${d.context.pack.id}@${d.context.pack.version}` : "");
  const rows = useMemo(() => (d ? fieldRows(d.context, d.proposal?.fields ?? []) : []), [d]);
  const nothing = (d?.proposal?.fields.length ?? 0) === 0;
  const reasons = useMemo(() => {
    const out: Record<string, string> = {};
    if (!d) return out;
    for (const row of rows) {
      out[row.key] = reasonOf({
        field: row.field,
        row,
        lines: d.record.originalLines,
        decisions: d.decisions,
        meId: me.user.id,
        country: d.record.countryHint,
        nothing,
        formatTime,
      });
    }
    return out;
  }, [d, rows, me.user.id, nothing]);

  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [base, setBase] = useState<{ version: number; rows: FieldRow[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [conflict, setConflict] = useState<{
    mine: Record<string, string>;
    rows: FieldRow[];
  } | null>(null);
  const [stateBody, setStateBody] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [fourEyes, setFourEyes] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [live, setLive] = useState("");
  const say = useCallback((m: string) => setLive((cur) => (cur === m ? `${m} ` : m)), []);
  const editButton = useRef<HTMLButtonElement>(null);
  const firstInput = useRef<HTMLInputElement | null>(null);
  const editKey = useRef<string | null>(null);

  const statusLabel = (s: RecordStatus) => t(badgeOf(s).key);
  const dirty = editing && base !== null && changedRows(base.rows, values).length > 0;
  const decided = status !== undefined && isDecided(status);
  const individual = rows.filter((r) => r.field && INDIVIDUAL.has(r.field.provenance.kind));

  const reload = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: detailKey });
    await qc.invalidateQueries({ queryKey: ["review-queue", workspaceId, batchId] });
    void qc.invalidateQueries({ queryKey: ["health", workspaceId, batchId] });
  }, [qc, detailKey, workspaceId, batchId]);

  // ── navigation (asks first when an edit is unsaved) ──
  const guard = (go: () => void) => {
    if (dirty) {
      setPending(() => go);
      setDialog("discard");
    } else go();
  };
  const goRecord = (id: string | undefined) => {
    if (!id) return;
    guard(
      () =>
        void navigate({
          to: RECORD_ROUTE as "/",
          params: { workspaceId, batchId, recordId: id } as never,
          search: search as never,
        }),
    );
  };
  const goBack = () =>
    guard(() => {
      focusRowOnReturn(batchId, search as ReviewSearch, recordId);
      void navigate({
        to: REVIEW_ROUTE as "/",
        params: { workspaceId, batchId } as never,
        search: search as never,
      });
    });

  // ── edit mode ──
  const startEdit = () => {
    if (!d || !status) return;
    if (decided) return say(t("recordDetail.edit.decidedNote", { status: statusLabel(status) }));
    setBase({ version: d.record.version, rows });
    setValues({});
    setSaveError(null);
    setStateBody(null);
    setEditing(true);
    say(t("recordDetail.live.editOn", { count: rows.filter((r) => r.editable).length }));
  };
  useEffect(() => {
    if (editing) firstInput.current?.focus();
  }, [editing]);
  const endEdit = (message?: string) => {
    setEditing(false);
    setValues({});
    setBase(null);
    setSaveError(null);
    editKey.current = null;
    if (message) say(message);
    requestAnimationFrame(() => editButton.current?.focus());
  };

  const decideNow = async (action: ReviewAction, version: number, fields?: EditField[]) => {
    const key = editKey.current ?? crypto.randomUUID();
    if (action === "edit") editKey.current = key;
    return api.decide(workspaceId, recordId, action, version, key, fields);
  };

  /** A refusal of any action: conflict panels, toasts, or the error kept for the edit strip. */
  const refused = async (e: unknown, action: ReviewAction, mine?: Record<string, string>) => {
    const reason = reasonOfError(e);
    if (e instanceof ApiError && e.status === 409 && reason === "version_conflict") {
      if (action === "edit" && mine && base) {
        const rowsAtOpen = base.rows;
        await reload();
        // The panel takes the edit strip's place (spec "409 conflict"): no inputs or Save until
        // the person keeps their edit (open records) or reopens (decided ones).
        setEditing(false);
        setValues({});
        setBase(null);
        setSaveError(null);
        editKey.current = null;
        setConflict({ mine, rows: rowsAtOpen });
        return;
      }
      await reload();
      const cur = qc.getQueryData<RecordDetail>(detailKey);
      setStateBody(
        cur
          ? t("reviewQueue.error.conflict", {
              status: statusLabel(cur.record.status),
              version: cur.record.version,
            })
          : t("recordDetail.conflict.title"),
      );
      return;
    }
    if (e instanceof ApiError && e.status === 409 && reason === "illegal_transition") {
      await reload();
      const cur = qc.getQueryData<RecordDetail>(detailKey);
      setStateBody(
        t("recordDetail.conflict.stateBody", {
          status: cur ? statusLabel(cur.record.status) : "",
        }),
      );
      return;
    }
    if (e instanceof ApiError && reason === "batch_not_in_review") {
      setToast({ title: t("reviewQueue.error.batchClosed"), variant: "error" });
      return;
    }
    if (e instanceof ApiError && reason === "four_eyes") {
      setFourEyes(true);
      setToast({ title: t("reviewQueue.actions.fourEyes"), variant: "error" });
      return;
    }
    if (action === "edit") {
      setSaveError(e);
      return;
    }
    setToast({
      title:
        e instanceof ApiError && typeof e.problem.detail === "string"
          ? e.problem.detail
          : t("components.errorState.fallbackDetail"),
      variant: "error",
    });
  };

  const save = async () => {
    if (!editing || !base || busy) return;
    if (changedRows(base.rows, values).length === 0) return say(t("recordDetail.edit.unchanged"));
    const mine = { ...values };
    setBusy(true);
    setSaveError(null);
    try {
      const r = await decideNow("edit", base.version, editFields(base.rows, values));
      await reload();
      const msg = t("recordDetail.edit.saved", { status: statusLabel(r.record.status) });
      endEdit(msg);
      setToast({ title: msg, variant: "success" });
    } catch (e) {
      await refused(e, "edit", mine);
    } finally {
      setBusy(false);
    }
  };
  const cancel = () => endEdit(t("recordDetail.live.editCancelled"));

  const act = async (action: Exclude<ReviewAction, "edit">) => {
    if (!d || busy) return;
    setBusy(true);
    setDialog(null);
    setStateBody(null);
    try {
      await decideNow(action, d.record.version);
      await reload();
      if (action === "approve") {
        setToast({
          title: t("recordDetail.success.approved"),
          variant: "success",
          ...(nextId
            ? {
                action: {
                  label: t("recordDetail.success.nextRecord"),
                  onClick: () => goRecord(nextId),
                },
              }
            : {}),
        });
      } else {
        const msg = t(
          action === "unknown"
            ? "recordDetail.success.markedUnknown"
            : "recordDetail.success.reopened",
        );
        setToast({ title: msg, variant: "success" });
        say(msg);
      }
    } catch (e) {
      await refused(e, action);
    } finally {
      setBusy(false);
    }
  };
  const approve = () => {
    if (!d || decided || fourEyes) return;
    if (individual.length > 0) setDialog("approve");
    else void act("approve");
  };

  // ── conflict actions ──
  const loadLatest = async () => {
    setConflict(null);
    setStateBody(null);
    if (editing) endEdit();
    await reload();
  };
  const keepMine = () => {
    const cur = qc.getQueryData<RecordDetail>(detailKey);
    if (!conflict || !cur) return;
    const latestRows = fieldRows(cur.context, cur.proposal?.fields ?? []);
    setBase({ version: cur.record.version, rows: latestRows });
    setValues(reapply(conflict.rows, conflict.mine));
    editKey.current = null;
    setConflict(null);
    setEditing(true);
    requestAnimationFrame(() => firstInput.current?.focus());
  };

  // ── keyboard map (record-detail.md) ──
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const inDialog = document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
    if (inDialog) return;
    if (editing) {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void save();
      } else if (e.key === "Escape") {
        e.preventDefault();
        cancel();
      }
      if (isTextField(document.activeElement)) return;
    }
    if (isTextField(document.activeElement) || e.ctrlKey || e.metaKey || e.altKey) return;
    switch (e.key) {
      case "[":
        e.preventDefault();
        goRecord(prevId);
        break;
      case "]":
        e.preventDefault();
        goRecord(nextId);
        break;
      case "b":
        e.preventDefault();
        goBack();
        break;
      case "e":
        if (!editing) {
          e.preventDefault();
          startEdit();
        }
        break;
      case "a":
        if (!editing) {
          e.preventDefault();
          approve();
        }
        break;
      case "u":
        if (!editing && !decided && d) {
          e.preventDefault();
          setDialog("unknown");
        }
        break;
      case "j":
      case "k": {
        if (editing) break;
        const rowsEls = [...document.querySelectorAll<HTMLElement>('[data-testid^="field-row-"]')];
        const i = rowsEls.indexOf(document.activeElement as HTMLElement);
        const n = e.key === "j" ? Math.min(rowsEls.length - 1, i + 1) : Math.max(0, i - 1);
        rowsEls[n]?.focus();
        e.preventDefault();
        break;
      }
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keys.current(e);
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, []);

  // ── states ──
  if (detail.isError) {
    const e = detail.error;
    const code = e instanceof ApiError ? e.status : 0;
    if (code === 404 || code === 410) {
      return (
        <div className="flex flex-col gap-4" data-testid="record-state-not-found">
          <PageHeading>
            {t(code === 404 ? "recordDetail.error.notFoundTitle" : "recordDetail.error.gone")}
          </PageHeading>
          {code === 404 && <p className="text-body">{t("recordDetail.error.notFoundBody")}</p>}
          <div className="flex flex-wrap gap-3">
            <Link
              to={REVIEW_ROUTE as "/"}
              params={{ workspaceId, batchId } as never}
              search={search as never}
              className="focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
            >
              {t("recordDetail.header.back")}
            </Link>
            <Link
              to={"/w/$workspaceId" as "/"}
              params={{ workspaceId } as never}
              className="focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
            >
              {t("recordDetail.error.backToBatches")}
            </Link>
          </div>
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-4" data-testid="record-state-error">
        <PageHeading>{t("recordDetail.error.loadTitle")}</PageHeading>
        <ErrorState
          problem={e instanceof ApiError ? e.problem : undefined}
          onRetry={() => void detail.refetch()}
          retrying={detail.isFetching}
          headingLevel={2}
        />
        <BackLink onBack={goBack} />
      </div>
    );
  }
  if (!d || !status) {
    return (
      <div aria-busy="true" className="flex flex-col gap-4" data-testid="record-state-loading">
        <BackLink onBack={goBack} />
        <Skeleton variant="block" className="h-9 w-64" />
        <p className="text-dense text-fg-muted">{t("recordDetail.loading.proposal")}</p>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} variant="row" />
        ))}
      </div>
    );
  }

  const structuring = d.proposal === null && (status === "pending" || status === "proposed");
  const absent = absentElements(d.context);
  const formWord = t(
    d.context.form === "hybrid"
      ? "healthReport.header.formHybrid"
      : "healthReport.header.formStructured",
  );
  const badge = badgeOf(status);
  const latest = d.decisions.at(-1);
  const conflictRows = conflict
    ? changedRows(conflict.rows, conflict.mine).map((r) => ({
        key: r.key,
        label: r.label,
        element: r.element,
        mine: conflict.mine[r.key] ?? "",
        latest:
          d.proposal?.fields.find((f) => f.element === r.element && f.index === r.index)?.value ??
          "",
      }))
    : [];

  return (
    <div
      className="flex flex-col gap-6 pb-28 md:pb-6"
      data-testid="record-detail"
      data-status={status}
    >
      <Announce message={live} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left (sticky at 1440): header, ruler, findings, history. First in the DOM. */}
        <div className="flex min-w-0 flex-col gap-6 lg:sticky lg:top-4 lg:col-span-5 lg:self-start">
          <header className="flex flex-col gap-3">
            <BackLink onBack={goBack} />
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-1">
                <span dir="auto" lang={lang} className="break-words">
                  <PageHeading title={d.record.name ?? t("recordDetail.header.unnamed")}>
                    {d.record.name ?? t("recordDetail.header.unnamed")}
                  </PageHeading>
                </span>
                <p className="flex flex-wrap items-center gap-2 text-dense text-fg-muted">
                  <StatusBadge status={badge.status} label={t(badge.key)} />
                  {d.record.countryHint && <span>{d.record.countryHint}</span>}
                  <span>{t("recordDetail.header.partyRole", { role: d.record.partyRole })}</span>
                </p>
                <p className="text-dense" data-testid="record-scope">
                  {t("recordDetail.header.scope", { pack, form: formWord })}
                </p>
              </div>
              <nav
                aria-label={t("recordDetail.header.recordNav")}
                className="flex gap-2 max-md:w-full"
              >
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="record-previous"
                  className="max-md:flex-1"
                  {...(prevId ? {} : { disabledReason: t("recordDetail.header.noPrevious") })}
                  onClick={() => goRecord(prevId)}
                >
                  {t("recordDetail.header.previous")}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="record-next"
                  className="max-md:flex-1"
                  {...(nextId ? {} : { disabledReason: t("recordDetail.header.noNext") })}
                  onClick={() => goRecord(nextId)}
                >
                  {t("recordDetail.header.next")}
                </Button>
              </nav>
            </div>
          </header>
          <OriginalLines
            lines={d.record.originalLines}
            rows={rows}
            activeKey={activeKey}
            lang={lang}
            onFocusRow={setActiveKey}
          />
          <div className="max-lg:hidden flex flex-col gap-6">
            <FindingsList
              findings={d.proposal?.findings ?? []}
              pack={pack}
              gaps={mandatoryGaps(d.context, d.proposal?.fields ?? [], d.proposal?.findings ?? [])}
              form={formWord}
            />
            <HistoryList
              decisions={d.decisions}
              meId={me.user.id}
              proposal={
                d.proposal
                  ? { createdAt: d.proposal.createdAt, pack, version: d.record.version }
                  : null
              }
              formatTime={formatTime}
            />
          </div>
        </div>

        {/* Right: fields, edit strip, panels, actions. */}
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-7">
          <h2 className="text-lead font-semibold">{t("recordDetail.fields.title")}</h2>
          {conflict && (
            <ConflictPanel
              rows={conflictRows}
              who={
                latest
                  ? t("recordDetail.error.conflict", {
                      name: actorName(latest, me.user.id),
                      time: formatTime(latest.at),
                    })
                  : null
              }
              now={t("recordDetail.conflict.now", {
                status: statusLabel(status),
                version: d.record.version,
              })}
              canKeep={!decided}
              onLoadLatest={() => void loadLatest()}
              onKeep={keepMine}
            />
          )}
          {stateBody && !conflict && (
            <StatePanel body={stateBody} onLoadLatest={() => void loadLatest()} />
          )}
          {structuring && (
            <div
              className="flex flex-col gap-2 rounded-panel border border-line bg-panel p-4"
              data-testid="record-state-structuring"
            >
              <h3 className="font-semibold">{t("recordDetail.loading.structuring")}</h3>
              <p className="text-dense">{t("recordDetail.loading.structuringBody")}</p>
              <Button variant="secondary" className="w-fit" onClick={() => void detail.refetch()}>
                {t("recordDetail.loading.checkAgain")}
              </Button>
            </div>
          )}
          {!structuring && nothing && !editing && (
            <EmptyState
              title={t("recordDetail.empty.title")}
              body={t("recordDetail.empty.body")}
              headingLevel={3}
            />
          )}
          {editing && (
            <div
              className="flex flex-col gap-1 rounded-panel border border-accent bg-panel p-3"
              data-testid="record-edit-strip"
            >
              <h3 className="font-semibold">{t("recordDetail.edit.title")}</h3>
              <p className="text-dense">{t("recordDetail.edit.hint")}</p>
              {absent.length > 0 && (
                <p className="text-dense text-fg-muted" data-testid="record-absent-elements">
                  {t(
                    d.context.adrLineOverflow
                      ? "recordDetail.edit.absentOverflow"
                      : "recordDetail.edit.absentNoOverflow",
                    {
                      version: d.context.messageVersion ?? "",
                      elements: absent.join(", "),
                      pack,
                      form: formWord,
                    },
                  )}
                </p>
              )}
            </div>
          )}
          <div className="overflow-x-auto max-md:overflow-visible">
            <FieldTable
              rows={editing && base ? base.rows : rows}
              context={d.context}
              findings={d.proposal?.findings ?? []}
              reasons={reasons}
              activeKey={activeKey}
              onActive={setActiveKey}
              editing={editing}
              busy={busy}
              values={values}
              onChange={(key, v) => setValues((cur) => ({ ...cur, [key]: v }))}
              lang={lang}
              firstInputRef={(el) => {
                firstInput.current = el;
              }}
            />
          </div>
          {editing && saveError !== null && (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-panel border border-st-fail-line bg-st-fail-bg p-3"
              data-testid="record-save-error"
            >
              <p className="text-dense">
                {t("recordDetail.edit.saveError", {
                  detail:
                    saveError instanceof ApiError && typeof saveError.problem.detail === "string"
                      ? saveError.problem.detail
                      : t("components.errorState.fallbackDetail"),
                })}
              </p>
              <Button variant="secondary" className="w-fit" onClick={() => void save()}>
                {t("components.errorState.retry")}
              </Button>
            </div>
          )}
          {decided && !editing && (
            <p className="text-dense text-fg-muted" data-testid="record-decided-note">
              {t("recordDetail.edit.decidedNote", { status: statusLabel(status) })}
            </p>
          )}
          <div
            className={cn(
              "flex flex-wrap gap-2",
              "max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-30 max-md:border-t max-md:border-line max-md:bg-panel max-md:p-3 max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))]",
            )}
            data-testid="record-actions"
            data-fixed-actions=""
          >
            {editing ? (
              <>
                <Button
                  data-testid="record-save"
                  loading={busy}
                  className="max-md:flex-1"
                  onClick={() => void save()}
                >
                  {busy ? t("recordDetail.edit.saving") : t("recordDetail.actions.save")}
                </Button>
                <Button variant="secondary" disabled={busy} onClick={cancel}>
                  {t("recordDetail.actions.cancel")}
                </Button>
              </>
            ) : decided ? (
              <>
                <Button
                  data-testid="record-reopen"
                  className="max-md:flex-1"
                  onClick={() => setDialog("reopen")}
                >
                  {t("recordDetail.actions.reopen")}
                </Button>
                <Button
                  ref={editButton}
                  variant="secondary"
                  data-testid="record-edit"
                  disabledReason={t("recordDetail.edit.decidedNote", {
                    status: statusLabel(status),
                  })}
                  onClick={startEdit}
                >
                  {t("recordDetail.actions.edit")}
                </Button>
              </>
            ) : (
              <>
                <Button
                  data-testid="record-approve"
                  className="max-md:flex-1"
                  loading={busy}
                  {...(fourEyes ? { disabledReason: t("reviewQueue.actions.fourEyes") } : {})}
                  onClick={approve}
                >
                  {t("recordDetail.actions.approve")}
                </Button>
                <Button
                  ref={editButton}
                  variant="secondary"
                  data-testid="record-edit"
                  onClick={startEdit}
                >
                  {t("recordDetail.actions.edit")}
                </Button>
                <Button
                  variant="secondary"
                  data-testid="record-unknown"
                  onClick={() => setDialog("unknown")}
                >
                  {t("recordDetail.actions.markUnknown")}
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
      {/* Below 1440 findings and history follow the fields (reading order in the spec). */}
      <div className="flex flex-col gap-6 lg:hidden">
        <FindingsList
          findings={d.proposal?.findings ?? []}
          pack={pack}
          gaps={mandatoryGaps(d.context, d.proposal?.fields ?? [], d.proposal?.findings ?? [])}
          form={formWord}
        />
        <HistoryList
          decisions={d.decisions}
          meId={me.user.id}
          proposal={
            d.proposal ? { createdAt: d.proposal.createdAt, pack, version: d.record.version } : null
          }
          formatTime={formatTime}
        />
      </div>

      <Confirm
        open={dialog === "approve"}
        title={t("recordDetail.approveDialog.title")}
        description={t("recordDetail.approveDialog.body", { count: individual.length })}
        confirm={t("recordDetail.approveDialog.confirm")}
        busy={busy}
        onClose={() => setDialog(null)}
        onConfirm={() => void act("approve")}
      >
        <ul className="list-disc pl-5 text-dense">
          {individual.map((r) => (
            <li key={r.key} dir="auto">
              {t("recordDetail.approveDialog.item", {
                field: elementLabel(r.element, r.index),
                value: r.field?.value ?? "",
                kind: r.field ? t(`provenance.${r.field.provenance.kind}.label` as MessageKey) : "",
              })}
            </li>
          ))}
        </ul>
      </Confirm>
      <Confirm
        open={dialog === "unknown"}
        title={t("recordDetail.unknownDialog.title")}
        description={t("recordDetail.unknownDialog.body")}
        confirm={t("recordDetail.unknownDialog.confirm")}
        busy={busy}
        onClose={() => setDialog(null)}
        onConfirm={() => void act("unknown")}
      />
      <Confirm
        open={dialog === "reopen"}
        title={t("recordDetail.reopenDialog.title")}
        description={t("recordDetail.reopenDialog.body")}
        confirm={t("recordDetail.reopenDialog.confirm")}
        busy={busy}
        onClose={() => setDialog(null)}
        onConfirm={() => void act("reopen")}
      />
      <Confirm
        open={dialog === "discard"}
        title={t("recordDetail.discardDialog.title")}
        description={t("recordDetail.discardDialog.body")}
        confirm={t("recordDetail.discardDialog.confirm")}
        busy={false}
        onClose={() => {
          setDialog(null);
          setPending(null);
        }}
        onConfirm={() => {
          const go = pending;
          setDialog(null);
          setPending(null);
          setEditing(false);
          go?.();
        }}
      />
      {toast && (
        <Toast
          variant={toast.variant}
          title={toast.title}
          open
          onOpenChange={(o) => {
            if (!o) setToast(null);
          }}
          {...(toast.action ? { action: toast.action } : {})}
        />
      )}
    </div>
  );
}

function BackLink({ onBack }: { onBack: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      data-testid="record-back"
      onClick={onBack}
      className="focus-ring inline-flex min-h-target w-fit items-center rounded-control text-dense text-accent underline lg:min-h-7"
    >
      {t("recordDetail.header.back")}
    </button>
  );
}

function Confirm({
  open,
  title,
  description,
  confirm,
  busy,
  onClose,
  onConfirm,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  confirm: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  children?: React.ReactNode;
}) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={title}
        description={description}
        busy={busy}
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={onClose}>
              {t("recordDetail.actions.cancel")}
            </Button>
            <Button data-testid="dialog-confirm" loading={busy} onClick={onConfirm}>
              {confirm}
            </Button>
          </>
        }
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}
