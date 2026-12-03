// Review queue `/w/:workspaceId/batches/:batchId/review` (M2-18, docs/design/screens/review-queue.md).
// The batch's records, riskiest first, in a windowed ARIA grid (cards below 768px): URL filters from
// the health report links, cursor pages through TanStack Query, inline expansion with the evidence
// per field, the ticket's keyboard map, single approve (optimistic, rolled back on 409, 403 or
// error), mark unknown and bulk approve in chunks of at most 1,000. Confidence is shown only as a
// band word (an ordinal score, not accuracy); the only claim is "Checked against <pack>@<version>".
import { useInfiniteQuery, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useRouter, useSearch } from "@tanstack/react-router";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Shell } from "../../../app/Shell";
import { useEndOnUnauthorized } from "../../../app/session";
import { Announce, formatNumber, PageHeading, shortHash, WithCode } from "../../../app/ui";
import { EmptyState } from "../../../components/EmptyState";
import { ErrorState } from "../../../components/ErrorState";
import { IconPass, IconRunning } from "../../../components/icons";
import {
  BulkDialog,
  type BulkItemResult,
  type Selected,
} from "../../../components/review/BulkDialog";
import { FilterChips } from "../../../components/review/FilterChips";
import { HelpDialog } from "../../../components/review/HelpDialog";
import {
  type FilterParam,
  individualFields,
  isOpen,
  nextOpen,
  type ReviewSearch,
  readSearch,
  toFilter,
} from "../../../components/review/model";
import {
  COLUMN_COUNT,
  type Conflict,
  GRID_COLUMNS,
  ReviewRow,
} from "../../../components/review/ReviewRow";
import { useRowFocus } from "../../../components/review/useRowFocus";
import { useWindowedRows } from "../../../components/review/useWindowedRows";
import { StatusBadge } from "../../../components/StatusBadge";
import { Button } from "../../../components/ui/Button";
import { Skeleton } from "../../../components/ui/Skeleton";
import { Toast } from "../../../components/ui/Toast";
import { Tooltip } from "../../../components/ui/Tooltip";
import { useT } from "../../../i18n";
import {
  ACTIVE_STATES,
  ApiError,
  api,
  conflictOf,
  patient,
  type QueueItem,
  type QueuePage,
  type RecordDetail,
  type ReviewAction,
} from "../../../lib/api";
import { cn } from "../../../lib/cn";

const PAGE = 200;
const ESTIMATE = 76;
const DETAIL_CONCURRENCY = 6;
const RECORD_ROUTE = "/w/$workspaceId/batches/$batchId/records/$recordId";

/**
 * At most six record reads in flight, first come first served (the focused row is asked first).
 * A queued read whose row left the window is aborted (TanStack Query aborts the signal when the
 * query loses its last observer) and leaves the queue unsent, so scrolling never spends the
 * per-user API budget on rows nobody sees.
 */
let inFlight = 0;
const waiting: { go: () => void }[] = [];
async function limited<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (inFlight >= DETAIL_CONCURRENCY) {
    await new Promise<void>((resolve, reject) => {
      const entry = { go: resolve };
      waiting.push(entry);
      signal?.addEventListener(
        "abort",
        () => {
          const i = waiting.indexOf(entry);
          if (i >= 0) waiting.splice(i, 1);
          reject(new DOMException("aborted", "AbortError"));
        },
        { once: true },
      );
    });
  }
  inFlight++;
  try {
    return await run();
  } finally {
    inFlight--;
    waiting.shift()?.go();
  }
}

const detailKey = (ws: string, id: string, version: number) =>
  ["review-record", ws, id, version] as const;

/** Grid state kept in memory per batch and filter, so Back from record detail returns to it. */
interface Saved {
  focusedId: string | null;
  selection: Map<string, Selected>;
  expanded: Set<string>;
  scrollTop: number;
}
const savedViews = new Map<string, Saved>();

/**
 * M2-19: record detail names the row the grid focuses when the person comes back (the record they
 * ended on after `[` / `]`), keeping the rest of the saved view.
 */
export function focusRowOnReturn(batchId: string, search: ReviewSearch, recordId: string): void {
  const key = `${batchId}|${JSON.stringify(readSearch(search as Record<string, unknown>))}`;
  const s = savedViews.get(key);
  savedViews.set(key, {
    focusedId: recordId,
    selection: s?.selection ?? new Map(),
    expanded: s?.expanded ?? new Set(),
    scrollTop: s?.scrollTop ?? 0,
  });
}

const isTextField = (el: HTMLElement) => {
  if (el.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) {
    return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(
      el.type,
    );
  }
  return false;
};

const typeEnds = (e: unknown, reason: string) =>
  e instanceof ApiError &&
  typeof e.problem.type === "string" &&
  e.problem.type.endsWith(`/${reason}`);

export function ReviewPage() {
  const { workspaceId, batchId } = useParams({ strict: false }) as {
    workspaceId: string;
    batchId: string;
  };
  const search = readSearch(useSearch({ strict: false }) as Record<string, unknown>);
  const searchKey = JSON.stringify(search);
  // biome-ignore lint/correctness/useExhaustiveDependencies: searchKey is the identity of search
  const filter = useMemo(() => toFilter(search), [searchKey]);
  const t = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const canOpen = RECORD_ROUTE in router.routesByPath;
  const viewKey = `${batchId}|${searchKey}`;
  const saved = useRef(savedViews.get(viewKey));

  const healthKey = useMemo(
    () => ["health", workspaceId, batchId] as const,
    [workspaceId, batchId],
  );
  const health = useQuery({
    queryKey: healthKey,
    queryFn: () => api.health(workspaceId, batchId),
    retry: false,
  });
  const listKey = useMemo(
    () => ["review-queue", workspaceId, batchId, filter.query] as const,
    [workspaceId, batchId, filter],
  );
  const list = useInfiniteQuery({
    queryKey: listKey,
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
  useEndOnUnauthorized(list.error ?? health.error);

  const rows = useMemo(
    () => (list.data?.pages.flatMap((p) => p.items) ?? []).filter(filter.keep),
    [list.data, filter],
  );
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const complete = list.isSuccess && !list.hasNextPage;

  const [focused, setFocused] = useState(0);
  const [selection, setSelection] = useState<Map<string, Selected>>(
    () => saved.current?.selection ?? new Map(),
  );
  const [expanded, setExpanded] = useState<Set<string>>(() => saved.current?.expanded ?? new Set());
  const [busy, setBusy] = useState<Map<string, "approve" | "unknown">>(new Map());
  const [conflicts, setConflicts] = useState<Map<string, Conflict>>(new Map());
  const [confirming, setConfirming] = useState<string | null>(null);
  const [fourEyes, setFourEyes] = useState(false);
  const [batchStatus, setBatchStatus] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [errorToast, setErrorToast] = useState<{ title: string; retry?: () => void } | null>(null);
  const flip = useRef(false);
  const say = useCallback((m: string) => {
    flip.current = !flip.current;
    setAnnounce(flip.current ? m : `${m} `);
  }, []);

  const scrollRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  // The grid mounts after the first page arrives: a callback ref re-arms the windowing listeners.
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const setScroll = useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el;
    setScrollEl(el);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrollEl is the re-arm trigger
  const getScrollElement = useCallback(() => scrollRef.current, [scrollEl]);
  const getKey = useCallback((i: number) => rowsRef.current[i]?.id ?? String(i), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: getKey reads rowsRef; rows re-keys
  const keyOf = useMemo(() => (i: number) => getKey(i), [getKey, rows]);
  const win = useWindowedRows({
    count: rows.length,
    getKey: keyOf,
    estimateSize: ESTIMATE,
    overscan: 8,
    getScrollElement,
    paddingStart: headerHeight,
    keep: [focused],
  });

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeaderHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  });

  // Next page when the window nears the loaded end; every page for a browser filter.
  useEffect(() => {
    if (!list.hasNextPage || list.isFetchingNextPage || list.isFetchNextPageError) return;
    if (filter.browser || win.lastVisible >= rows.length - 30 || focused >= rows.length - 30) {
      void list.fetchNextPage();
    }
  }, [list, filter.browser, win.lastVisible, rows.length, focused]);

  // Record reads for the rendered rows only, focused row first, at most six in flight.
  // Reads start once scrolling settles (150 ms), so a fast scroll does not read every row.
  const windowIds = win.items.map((v) => rows[v.index]?.id ?? "").join(",");
  const [settledIds, setSettledIds] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setSettledIds(windowIds), 150);
    return () => clearTimeout(id);
  }, [windowIds]);
  const settled = new Set(settledIds.split(","));
  const rendered = win.items
    .map((v) => rows[v.index])
    .filter((r): r is QueueItem => !!r && settled.has(r.id));
  const focusedRow = rows[focused];
  const wanted = focusedRow
    ? [focusedRow, ...rendered.filter((r) => r.id !== focusedRow.id)]
    : rendered;
  const details = useQueries({
    queries: wanted.map((r) => ({
      queryKey: detailKey(workspaceId, r.id, r.version),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        limited(() => patient(() => api.record(workspaceId, r.id)), signal),
      staleTime: Number.POSITIVE_INFINITY,
      retry: 1,
    })),
  });
  const detailById = new Map<string, { data: RecordDetail | undefined; error: unknown }>();
  wanted.forEach((r, i) => {
    const q = details[i];
    detailById.set(r.id, { data: q?.data, error: q?.error ?? null });
  });

  // Focus follows `focused` after a keyboard move (not after a click or Tab).
  const requestFocus = useRowFocus(scrollRef);
  const moveTo = useCallback(
    (i: number) => {
      const n = rowsRef.current.length;
      if (n === 0) return;
      const next = Math.max(0, Math.min(n - 1, i));
      setFocused(next);
      win.scrollToIndex(next);
      requestFocus(next);
    },
    [win, requestFocus],
  );
  const focusGrid = useCallback(() => moveTo(focused), [moveTo, focused]);

  // Restore the focused row and scroll position once the rows are there (Back from record detail).
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || rows.length === 0) return;
    restored.current = true;
    const s = saved.current;
    if (!s) return;
    const i = s.focusedId ? rows.findIndex((r) => r.id === s.focusedId) : -1;
    if (scrollRef.current) scrollRef.current.scrollTop = s.scrollTop;
    if (i >= 0) moveTo(i);
  }, [rows, moveTo]);
  const live = useRef({ focusedId: null as string | null, selection, expanded });
  live.current = { focusedId: rows[focused]?.id ?? null, selection, expanded };
  useEffect(
    () => () => {
      savedViews.set(viewKey, {
        ...live.current,
        scrollTop: scrollRef.current?.scrollTop ?? 0,
      });
    },
    [viewKey],
  );

  const healthTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refreshHealth = useCallback(() => {
    clearTimeout(healthTimer.current);
    healthTimer.current = setTimeout(
      () => void qc.invalidateQueries({ queryKey: healthKey }),
      1500,
    );
  }, [qc, healthKey]);
  useEffect(() => () => clearTimeout(healthTimer.current), []);

  /** Patches one loaded row in place (no reordering). */
  const patch = useCallback(
    (id: string, change: Partial<QueueItem>) => {
      qc.setQueryData<{ pages: QueuePage[]; pageParams: string[] }>(listKey, (old) =>
        old
          ? {
              ...old,
              pages: old.pages.map((p) => ({
                ...p,
                items: p.items.map((it) => (it.id === id ? { ...it, ...change } : it)),
              })),
            }
          : old,
      );
    },
    [qc, listKey],
  );
  const setRowBusy = (id: string, v: "approve" | "unknown" | null) =>
    setBusy((m) => {
      const n = new Map(m);
      if (v) n.set(id, v);
      else n.delete(id);
      return n;
    });

  const data = health.data;
  const pack = data?.checkedAgainst.ref ?? "";
  const status = batchStatus ?? data?.batch.status ?? null;
  const review = data?.totals.review;
  const toReview = review ? review.auto_approvable + review.needs_review + review.pending : 0;
  // Decisions made since the health counts were last read (they refetch after a pause).
  const sinceHealth = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new health read resets the count
  useEffect(() => {
    sinceHealth.current = 0;
  }, [health.dataUpdatedAt]);
  const left = review
    ? Math.max(0, review.auto_approvable + review.needs_review - sinceHealth.current)
    : 0;
  const nameOf = (r: QueueItem) => r.name ?? "";

  const onDecided = (row: QueueItem, res: Awaited<ReturnType<typeof api.decide>>) => {
    patch(row.id, { status: res.record.status, version: res.record.version });
    qc.setQueryData<RecordDetail>(detailKey(workspaceId, row.id, res.record.version), (old) => {
      const base =
        old ?? qc.getQueryData<RecordDetail>(detailKey(workspaceId, row.id, row.version));
      return base
        ? { ...base, record: res.record, proposal: res.proposal ?? base.proposal }
        : undefined;
    });
    setBatchStatus(res.batch.status);
    refreshHealth();
  };

  const onFailed = (
    row: QueueItem,
    index: number,
    action: ReviewAction,
    e: unknown,
    retry: () => void,
  ) => {
    moveTo(index);
    const c = conflictOf(e);
    if (c && !typeEnds(e, "batch_not_in_review")) {
      setConflicts((m) => new Map(m).set(row.id, c));
      say(t("reviewQueue.live.conflict", { name: nameOf(row) }));
      return;
    }
    if (typeEnds(e, "batch_not_in_review")) {
      setErrorToast({ title: t("reviewQueue.error.batchClosed") });
      void qc.invalidateQueries({ queryKey: healthKey });
      return;
    }
    if (typeEnds(e, "four_eyes")) {
      setFourEyes(true);
      setErrorToast({ title: t("reviewQueue.actions.fourEyes") });
      return;
    }
    void action;
    setErrorToast({
      title: t("reviewQueue.error.decision", {
        name: nameOf(row),
        detail:
          e instanceof ApiError && e.problem.detail
            ? e.problem.detail
            : t("components.errorState.fallbackDetail"),
      }),
      retry,
    });
  };

  /** `a`: approve the row (optimistic), asking for a second `a` on a value that needs it. */
  const approve = async (index: number, key: string = crypto.randomUUID()) => {
    const row = rowsRef.current[index];
    if (!row || busy.has(row.id)) return;
    if (!isOpen(row.status)) return notOpen(row);
    if (fourEyes) return say(t("reviewQueue.actions.fourEyes"));
    // Does the record hold a value that needs individual approval? From the record read when it is
    // cached; else the classify reason `provenance_not_auto` says so without waiting; a record with
    // no reasons (an edit, not classified) is read first, directly, not behind the queued reads.
    let detail = qc.getQueryData<RecordDetail>(detailKey(workspaceId, row.id, row.version));
    const flagged = row.reasons.includes("classify.reason.provenance_not_auto");
    if (!detail && !flagged && row.reasons.length === 0) {
      setRowBusy(row.id, "approve");
      try {
        detail = await patient(() => api.record(workspaceId, row.id));
        qc.setQueryData(detailKey(workspaceId, row.id, row.version), detail);
      } catch (e) {
        setRowBusy(row.id, null);
        return onFailed(row, index, "approve", e, () => void approve(index, key));
      }
      setRowBusy(row.id, null);
    }
    const individual = individualFields(detail?.proposal?.fields ?? []);
    if ((individual.length > 0 || (!detail && flagged)) && confirming !== row.id) {
      setConfirming(row.id);
      setExpanded((s) => new Set(s).add(row.id));
      const f = individual[0];
      return say(
        f
          ? t("reviewQueue.actions.confirmIndividual", {
              key: "a",
              kind: t(`provenance.${f.provenance.kind}.label`).toLocaleLowerCase(),
              element: f.element,
            })
          : t("reviewQueue.actions.confirmIndividualGeneric", { key: "a" }),
      );
    }
    setConfirming(null);
    const prev = { status: row.status, version: row.version };
    patch(row.id, { status: "approved" });
    setRowBusy(row.id, "approve");
    setConflicts((m) => {
      if (!m.has(row.id)) return m;
      const n = new Map(m);
      n.delete(row.id);
      return n;
    });
    const after = rowsRef.current.map((r) =>
      r.id === row.id ? { ...r, status: "approved" as const } : r,
    );
    const next = nextOpen(after, index);
    if (next >= 0) moveTo(next);
    sinceHealth.current++;
    say(
      t("reviewQueue.success.approvedOne", {
        name: nameOf(row),
        left: formatNumber(Math.max(0, left - 1)),
      }),
    );
    try {
      const res = await patient(() =>
        api.decide(workspaceId, row.id, "approve", prev.version, key),
      );
      onDecided(row, res);
    } catch (e) {
      sinceHealth.current = Math.max(0, sinceHealth.current - 1);
      patch(row.id, prev);
      onFailed(row, index, "approve", e, () => void approve(index, key));
    } finally {
      setRowBusy(row.id, null);
    }
  };

  /** `u`: mark the row unknown (not optimistic). */
  const markUnknown = async (index: number, key: string = crypto.randomUUID()) => {
    const row = rowsRef.current[index];
    if (!row || busy.has(row.id)) return;
    if (!isOpen(row.status)) return notOpen(row);
    setConfirming(null);
    setRowBusy(row.id, "unknown");
    try {
      const res = await patient(() => api.decide(workspaceId, row.id, "unknown", row.version, key));
      onDecided(row, res);
      setConflicts((m) => {
        const n = new Map(m);
        n.delete(row.id);
        return n;
      });
      const after = rowsRef.current.map((r) =>
        r.id === row.id ? { ...r, status: "unknown" as const } : r,
      );
      const next = nextOpen(after, index);
      if (next >= 0) moveTo(next);
      sinceHealth.current++;
      say(t("reviewQueue.success.markedUnknown", { name: nameOf(row) }));
    } catch (e) {
      onFailed(row, index, "unknown", e, () => void markUnknown(index, key));
    } finally {
      setRowBusy(row.id, null);
    }
  };

  const notOpen = (row: QueueItem) => {
    if (row.status === "already_valid")
      say(t("reviewQueue.live.alreadyValid", { name: nameOf(row), pack }));
    else if (row.status === "pending" || row.status === "proposed")
      say(t("reviewQueue.live.notReady", { name: nameOf(row) }));
    else
      say(
        t("reviewQueue.live.alreadyDecided", {
          name: nameOf(row),
          status: t(
            row.status === "approved"
              ? "reviewQueue.status.approved"
              : row.status === "edited"
                ? "reviewQueue.status.edited"
                : "reviewQueue.status.unknown",
          ),
        }),
      );
  };

  /** Reloads records from the API and replaces their rows in place. */
  const reload = useCallback(
    async (ids: string[]) => {
      await Promise.all(
        ids.map(async (id) => {
          const d = await limited(() => patient(() => api.record(workspaceId, id)));
          qc.setQueryData(detailKey(workspaceId, id, d.record.version), d);
          patch(id, { status: d.record.status, version: d.record.version });
        }),
      );
      setConflicts((m) => {
        const n = new Map(m);
        for (const id of ids) n.delete(id);
        return n;
      });
    },
    [qc, workspaceId, patch],
  );

  const toggleSelect = (index: number) => {
    const row = rowsRef.current[index];
    if (!row) return;
    const n = new Map(selection);
    const had = n.delete(row.id);
    if (!had)
      n.set(row.id, { id: row.id, version: row.version, status: row.status, name: row.name });
    setSelection(n);
    say(
      t(had ? "reviewQueue.live.unselected" : "reviewQueue.live.selected", {
        name: nameOf(row),
        count: formatNumber(n.size),
      }),
    );
  };

  const [selectingAuto, setSelectingAuto] = useState(false);
  const selectAuto = async () => {
    if (selectingAuto) return;
    setSelectingAuto(true);
    try {
      let all = rowsRef.current;
      if (list.hasNextPage) {
        let r = await list.fetchNextPage();
        while (r.hasNextPage && !r.isError) r = await list.fetchNextPage();
        all = (r.data?.pages.flatMap((p) => p.items) ?? []).filter(filter.keep);
      }
      const n = new Map(selection);
      let added = 0;
      for (const row of all) {
        if (row.status === "auto_approvable" && !n.has(row.id)) {
          n.set(row.id, { id: row.id, version: row.version, status: row.status, name: row.name });
          added++;
        }
      }
      setSelection(n);
      say(
        added === 0 && ![...n.values()].some((s) => s.status === "auto_approvable")
          ? t("reviewQueue.live.selectedAutoNone")
          : t("reviewQueue.live.selectedAuto", {
              added: formatNumber(added),
              count: formatNumber(n.size),
            }),
      );
    } finally {
      setSelectingAuto(false);
    }
  };

  const openBulk = () => {
    if (fourEyes) return say(t("reviewQueue.actions.fourEyes"));
    if (selection.size === 0) return say(t("reviewQueue.live.nothingSelected"));
    setBulkOpen(true);
  };
  const bulkTotals = useRef({ ok: 0, conflict: 0, forbidden: 0, notAuto: 0 });
  const onBulkResults = (results: BulkItemResult[], bStatus: string) => {
    const n = new Map(selection);
    for (const r of results) {
      if (r.result === "ok") {
        patch(r.id, {
          status: "approved",
          ...(r.version !== undefined ? { version: r.version } : {}),
        });
        n.delete(r.id);
        bulkTotals.current.ok++;
      } else if (r.result === "conflict") bulkTotals.current.conflict++;
      else if (r.result === "forbidden") bulkTotals.current.forbidden++;
      else bulkTotals.current.notAuto++;
    }
    setSelection((cur) => {
      const m = new Map(cur);
      for (const id of cur.keys()) if (!n.has(id)) m.delete(id);
      return m;
    });
    setBatchStatus(bStatus);
    refreshHealth();
  };

  const openRecord = (index: number) => {
    const row = rowsRef.current[index];
    if (!row) return;
    if (!canOpen) return say(t("reviewQueue.live.detailNotYet"));
    savedViews.set(viewKey, {
      ...live.current,
      focusedId: row.id,
      scrollTop: scrollRef.current?.scrollTop ?? 0,
    });
    void navigate({
      to: RECORD_ROUTE as "/",
      params: { workspaceId, batchId, recordId: row.id } as never,
      // M2-19: the grid's filter travels with the record, so `[` / `]` and Back follow it.
      search: search as never,
    });
  };

  const toggleExpand = (index: number) => {
    const row = rowsRef.current[index];
    if (!row) return;
    setExpanded((s) => {
      const n = new Set(s);
      if (!n.delete(row.id)) n.add(row.id);
      return n;
    });
  };

  type Keys = Pick<
    KeyboardEvent<HTMLDivElement>,
    | "key"
    | "shiftKey"
    | "ctrlKey"
    | "metaKey"
    | "altKey"
    | "target"
    | "defaultPrevented"
    | "preventDefault"
  >;
  const onKeyDown = (e: Keys) => {
    const target = e.target as HTMLElement;
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (target.closest('[role="dialog"]') || isTextField(target)) return;
    const inGrid = !!target.closest('[role="grid"]');
    const onRow = target.getAttribute("role") === "row";
    const region = target.closest<HTMLElement>("[data-region]");
    const n = rows.length;
    const handled = () => e.preventDefault();
    if (e.key === "?") {
      handled();
      setHelpOpen(true);
      return;
    }
    if (e.key === "Escape") {
      if (region) {
        handled();
        focusGrid();
      } else if (confirming) {
        handled();
        setConfirming(null);
      } else if (selection.size > 0) {
        handled();
        setSelection(new Map());
        say(t("reviewQueue.live.selectionCleared"));
      }
      return;
    }
    if (e.shiftKey && (e.key === "A" || e.key === "a")) {
      handled();
      void selectAuto();
      return;
    }
    if (e.shiftKey && e.key === "Enter") {
      handled();
      openBulk();
      return;
    }
    if (n === 0 || e.shiftKey) return;
    // A row key acts on the row that holds keyboard focus (also from a control inside its expanded
    // region); the focused index follows it, so a key never lands on another row.
    const rowEl = target.closest<HTMLElement>("[data-row-index]");
    const fromDom = rowEl ? Number(rowEl.dataset.rowIndex) : Number.NaN;
    const at = Number.isInteger(fromDom) ? fromDom : focused;
    if (at !== focused) setFocused(at);
    switch (e.key) {
      case "j":
        handled();
        if (confirming) setConfirming(null);
        moveTo(inGrid || target.tagName === "H1" ? at + 1 : at);
        return;
      case "k":
        handled();
        if (confirming) setConfirming(null);
        moveTo(at - 1);
        return;
      case "ArrowDown":
      case "ArrowUp":
        if (!inGrid || region) return;
        handled();
        if (confirming) setConfirming(null);
        moveTo(at + (e.key === "ArrowDown" ? 1 : -1));
        return;
      case "Home":
      case "End":
      case "PageDown":
      case "PageUp":
        if (!inGrid || region) return;
        handled();
        moveTo(
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? n - 1
              : at + (e.key === "PageDown" ? win.pageSize : -win.pageSize),
        );
        if (e.key === "End" && list.hasNextPage) void list.fetchNextPage();
        return;
      case "Enter":
        if (!onRow) return;
        handled();
        toggleExpand(at);
        return;
      case "a":
        handled();
        void approve(at);
        return;
      case "u":
        handled();
        void markUnknown(at);
        return;
      case "e":
        handled();
        openRecord(at);
        return;
      case "x":
        handled();
        toggleSelect(at);
        return;
    }
  };

  // A closed dialog can leave focus on the body (outside the screen's keyboard scope): keys
  // pressed there act as if on the focused row, so the shortcuts never go dead.
  const keyRef = useRef(onKeyDown);
  keyRef.current = onKeyDown;
  useEffect(() => {
    const onBody = (e: globalThis.KeyboardEvent) => {
      if (e.target === document.body) keyRef.current(e as unknown as Keys);
    };
    document.addEventListener("keydown", onBody);
    return () => document.removeEventListener("keydown", onBody);
  }, []);

  // Stable row callbacks (the rows are memoised): they call the latest handlers through a ref.
  const handlers = useRef({
    approve,
    markUnknown,
    toggleSelect,
    toggleExpand,
    openRecord,
    reload,
    moveTo,
  });
  handlers.current = {
    approve,
    markUnknown,
    toggleSelect,
    toggleExpand,
    openRecord,
    reload,
    moveTo,
  };
  const rowActions = useMemo(
    () => ({
      approve: (i: number) => void handlers.current.approve(i),
      unknown: (i: number) => void handlers.current.markUnknown(i),
      toggleSelect: (i: number) => handlers.current.toggleSelect(i),
      toggleExpand: (i: number) => handlers.current.toggleExpand(i),
      open: (i: number) => handlers.current.openRecord(i),
      reload: (i: number) => {
        const r = rowsRef.current[i];
        if (r) void handlers.current.reload([r.id]).then(() => handlers.current.moveTo(i));
      },
      retryDetail: (i: number) => {
        const r = rowsRef.current[i];
        if (r) void qc.refetchQueries({ queryKey: detailKey(workspaceId, r.id, r.version) });
      },
    }),
    [qc, workspaceId],
  );

  const notFound =
    (list.error instanceof ApiError && (list.error.status === 404 || list.error.status === 403)) ||
    (health.error instanceof ApiError &&
      (health.error.status === 404 || health.error.status === 403));
  const failed = (list.isError && !list.data) || (health.isError && !data);
  const loading = !failed && (list.isPending || health.isPending);
  const notReady = data ? ACTIVE_STATES.includes(data.batch.status) : false;
  const nothing =
    data !== undefined && !notReady && toReview === 0 && (review?.reviewed ?? 0) === 0;
  const allDone =
    data !== undefined &&
    !notReady &&
    (review?.reviewed ?? 0) + bulkTotals.current.ok > 0 &&
    (status === "reviewed" || status === "exported" || toReview === 0);
  const selected = [...selection.values()];
  const totalRows = complete ? rows.length : rows.length;

  // All decided: announce once and move focus to the panel's heading.
  const doneRef = useRef<HTMLHeadingElement>(null);
  const announcedDone = useRef(false);
  useEffect(() => {
    if (allDone && !announcedDone.current) {
      announcedDone.current = true;
      say(t("reviewQueue.live.allDone"));
      doneRef.current?.focus();
    }
  }, [allDone, say, t]);

  const removeFilter = (param: FilterParam) => {
    const next: Record<string, string> = { ...search } as Record<string, string>;
    delete next[param];
    void navigate({ to: ".", search: next as never });
  };
  const clearFilters = () => {
    void navigate({ to: ".", search: (search.sort ? { sort: search.sort } : {}) as never });
  };

  const bulkDisabled = fourEyes
    ? t("reviewQueue.actions.fourEyes")
    : selection.size === 0
      ? t("reviewQueue.toolbar.bulkNeedsSelection")
      : undefined;

  const bulkButton = (
    <Button
      size="sm"
      variant={selection.size > 0 ? "primary" : "secondary"}
      aria-keyshortcuts="Shift+Enter"
      data-testid="review-bulk-approve"
      {...(bulkDisabled ? { disabledReason: bulkDisabled } : {})}
      onClick={openBulk}
    >
      {t("reviewQueue.toolbar.bulkApprove")}
    </Button>
  );

  return (
    <Shell
      workspaceId={workspaceId}
      wide
      crumbs={[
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
        {
          label: t("appShell.breadcrumb.report"),
          to: `/w/${workspaceId}/batches/${batchId}/health`,
        },
        { label: t("reviewQueue.page.title") },
      ]}
    >
      {notFound ? (
        <div>
          <PageHeading>{t("batchStatus.notFound.title")}</PageHeading>
          <a
            href={`/w/${workspaceId}`}
            className="focus-ring mt-4 inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
          >
            {t("batchStatus.notFound.back")}
          </a>
        </div>
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: keyboard shortcuts of the queue (scoped)
        <div onKeyDown={onKeyDown} className={cn(selection.size > 0 && "max-md:pb-24")}>
          <PageHeading>{t("reviewQueue.page.title")}</PageHeading>
          <div className="sticky top-0 z-20 -mx-4 mt-3 flex flex-col gap-2 border-y border-line bg-panel-raised px-4 py-2 md:-mx-6 md:flex-row md:flex-wrap md:items-center md:justify-between md:px-6">
            <div className="flex min-w-0 flex-col gap-1 text-dense md:flex-row md:flex-wrap md:items-center md:gap-x-3">
              {review && data && !failed && !nothing && !notReady ? (
                <p data-testid="review-progress">
                  {t("reviewQueue.toolbar.progress", {
                    reviewed: formatNumber(review.reviewed),
                    total: formatNumber(data.totals.records),
                  })}
                  {" · "}
                  {t("reviewQueue.toolbar.readyForBulk", {
                    count: formatNumber(review.auto_approvable),
                  })}
                </p>
              ) : !loading ? null : (
                <Skeleton variant="text" className="w-56" />
              )}
              <Tooltip content={t("reviewQueue.toolbar.riskRules")}>
                <button
                  type="button"
                  className="focus-ring min-h-target self-start rounded-chip text-left text-fg-muted underline decoration-dotted underline-offset-2 md:self-auto lg:min-h-6"
                >
                  {t("reviewQueue.toolbar.sortedByRisk")}
                </button>
              </Tooltip>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selection.size > 0 ? (
                <span className="hidden items-center gap-1 md:inline-flex">
                  <span data-testid="review-selected-count" className="text-dense font-medium">
                    {t("reviewQueue.toolbar.selected", { count: formatNumber(selection.size) })}
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => setSelection(new Map())}>
                    {t("reviewQueue.toolbar.clearSelection")}
                  </Button>
                </span>
              ) : null}
              {!notReady && !nothing && !failed && !allDone ? (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-keyshortcuts="Shift+A"
                    loading={selectingAuto}
                    data-testid="review-select-auto"
                    onClick={() => void selectAuto()}
                  >
                    {t("reviewQueue.toolbar.selectAuto")}
                  </Button>
                  <span className="hidden md:inline-flex">{bulkButton}</span>
                </>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                aria-keyshortcuts="?"
                data-testid="review-shortcuts"
                onClick={() => setHelpOpen(true)}
              >
                {t("reviewQueue.toolbar.shortcuts")}
              </Button>
            </div>
          </div>
          <FilterChips
            filter={filter}
            onRemove={removeFilter}
            onClear={clearFilters}
            focusGrid={focusGrid}
          />

          {allDone ? (
            <section
              data-testid="review-state-done"
              aria-labelledby="review-done-title"
              className="mt-4 flex flex-col items-start gap-2 rounded-panel border border-st-approved-line bg-panel p-4"
            >
              <StatusBadge status="approved" />
              <h2
                id="review-done-title"
                ref={doneRef}
                tabIndex={-1}
                className="text-title font-semibold outline-none"
              >
                {t("reviewQueue.done.title")}
              </h2>
              <p className="text-body">
                <WithCode text={t("reviewQueue.done.body", { pack })} />
              </p>
              <div className="flex flex-wrap gap-2">
                {"/w/$workspaceId/batches/$batchId/preflight" in router.routesByPath ? (
                  <a
                    href={`/w/${workspaceId}/batches/${batchId}/preflight`}
                    className="focus-ring inline-flex min-h-target items-center justify-center rounded-control bg-accent px-4 font-medium text-on-accent hover:bg-accent-hover lg:min-h-9"
                  >
                    {t("reviewQueue.done.preflight")}
                  </a>
                ) : null}
                <a
                  href={`/w/${workspaceId}/batches/${batchId}/health#export`}
                  className="focus-ring inline-flex min-h-target items-center justify-center rounded-control border border-line-strong bg-panel px-4 font-medium hover:bg-row-hover lg:min-h-9"
                >
                  {t("reviewQueue.done.export")}
                </a>
              </div>
            </section>
          ) : null}

          {loading ? (
            <LoadingRows />
          ) : failed ? (
            <div data-testid="review-state-error" className="mt-6">
              <ErrorState
                problem={errorProblem(list.error ?? health.error)}
                onRetry={() => {
                  void list.refetch();
                  void health.refetch();
                }}
                retrying={list.isFetching || health.isFetching}
              />
            </div>
          ) : notReady ? (
            <div data-testid="review-state-not-ready" className="mt-6">
              <EmptyState
                align="start"
                headingLevel={2}
                icon={<IconRunning aria-hidden="true" className="text-st-running" />}
                title={t("reviewQueue.empty.notReadyTitle")}
                body={t("reviewQueue.empty.notReadyBody")}
                action={<HealthLink workspaceId={workspaceId} batchId={batchId} />}
              />
            </div>
          ) : nothing ? (
            <div data-testid="review-state-empty" className="mt-6">
              <EmptyState
                align="start"
                headingLevel={2}
                // Nothing needs review: every record passed (the pass icon); no records at all keeps
                // the default empty icon.
                {...(data && data.totals.records > 0
                  ? { icon: <IconPass aria-hidden="true" className="text-st-pass" /> }
                  : {})}
                title={t("reviewQueue.empty.nothingTitle")}
                body={
                  data && data.totals.records === 0
                    ? t("reviewQueue.empty.noRecordsBody")
                    : t("reviewQueue.empty.nothingBody", {
                        total: formatNumber(data?.totals.records ?? 0),
                        pack,
                      })
                }
                action={<HealthLink workspaceId={workspaceId} batchId={batchId} />}
              />
            </div>
          ) : (
            <div className="mt-4">
              {complete && rows.length === 0 ? (
                <div data-testid="review-state-no-match">
                  <EmptyState
                    align="start"
                    headingLevel={2}
                    title={t("reviewQueue.empty.noMatchTitle")}
                    body={t("reviewQueue.empty.noMatchBody")}
                    action={
                      <Button variant="secondary" onClick={clearFilters}>
                        {t("reviewQueue.filters.clear")}
                      </Button>
                    }
                  />
                </div>
              ) : null}
              {filter.browser && list.hasNextPage ? (
                <p className="mb-2 text-dense text-fg-muted">
                  {t("reviewQueue.loading.moreRows", { loaded: formatNumber(rows.length) })}
                </p>
              ) : null}
              {/* biome-ignore lint/a11y/useSemanticElements: a windowed ARIA grid, not a table */}
              <div
                hidden={complete && rows.length === 0}
                ref={setScroll}
                role="grid"
                data-testid="review-grid"
                aria-label={t("reviewQueue.grid.label", { total: formatNumber(totalRows) })}
                aria-rowcount={complete ? rows.length + 1 : -1}
                aria-colcount={COLUMN_COUNT}
                aria-multiselectable="true"
                className="relative max-h-[max(28rem,calc(100dvh-10rem))] overflow-auto rounded-panel border border-line bg-panel"
              >
                {/* biome-ignore lint/a11y/useSemanticElements: ARIA grid header row group */}
                <div role="rowgroup" ref={headerRef} className="sticky top-0 z-10 hidden md:block">
                  {/* biome-ignore lint/a11y/useSemanticElements: ARIA grid header row */}
                  <div
                    role="row"
                    tabIndex={-1}
                    aria-rowindex={1}
                    className={cn(
                      GRID_COLUMNS,
                      "items-end gap-x-3 border-b border-l-[3px] border-line border-l-transparent bg-panel-raised px-2 py-2 text-cap font-semibold text-fg-muted",
                    )}
                  >
                    <HeaderCell>
                      <span className="sr-only">{t("reviewQueue.grid.select")}</span>
                    </HeaderCell>
                    <HeaderCell>
                      <span className="sr-only">{t("reviewQueue.grid.expand")}</span>
                    </HeaderCell>
                    <HeaderCell>{t("reviewQueue.grid.status")}</HeaderCell>
                    <HeaderCell>{t("reviewQueue.grid.name")}</HeaderCell>
                    <HeaderCell className="hidden lg:block">
                      {t("reviewQueue.grid.country")}
                    </HeaderCell>
                    <HeaderCell>{t("reviewQueue.grid.originalLines")}</HeaderCell>
                    <HeaderCell>{t("reviewQueue.grid.proposal")}</HeaderCell>
                    <HeaderCell className="hidden lg:block">
                      {t("reviewQueue.grid.topFinding")}
                    </HeaderCell>
                    <HeaderCell className="hidden lg:block">
                      <Tooltip content={t("reviewQueue.grid.confidenceHint")}>
                        <button
                          type="button"
                          className="focus-ring rounded-chip underline decoration-dotted underline-offset-2 min-h-target lg:min-h-6"
                        >
                          {t("reviewQueue.grid.confidence")}
                        </button>
                      </Tooltip>
                    </HeaderCell>
                  </div>
                </div>
                {
                  // biome-ignore lint/a11y/useSemanticElements: ARIA grid body row group
                  <div role="rowgroup" className="relative" style={{ height: win.totalSize }}>
                    {win.items.map((v) => {
                      const row = rows[v.index];
                      if (!row) return null;
                      const d = detailById.get(row.id);
                      return (
                        <ReviewRow
                          key={row.id}
                          item={row}
                          index={v.index}
                          total={totalRows}
                          start={v.start}
                          pack={pack}
                          detail={
                            d?.data ??
                            qc.getQueryData<RecordDetail>(
                              detailKey(workspaceId, row.id, row.version),
                            )
                          }
                          detailError={d?.error ?? null}
                          focused={v.index === focused}
                          selected={selection.has(row.id)}
                          expanded={expanded.has(row.id)}
                          busy={busy.get(row.id) ?? null}
                          confirming={confirming === row.id}
                          conflict={conflicts.get(row.id)}
                          canOpen={canOpen}
                          approveBlocked={fourEyes ? t("reviewQueue.actions.fourEyes") : undefined}
                          measure={win.measureElement}
                          onFocusRow={setFocused}
                          onToggleSelect={rowActions.toggleSelect}
                          onToggleExpand={rowActions.toggleExpand}
                          onApprove={rowActions.approve}
                          onUnknown={rowActions.unknown}
                          onOpen={rowActions.open}
                          onReload={rowActions.reload}
                          onRetryDetail={rowActions.retryDetail}
                        />
                      );
                    })}
                  </div>
                }
                {list.isFetchNextPageError ? (
                  <div className="flex flex-wrap items-center gap-3 border-t border-line p-3 text-dense">
                    <StatusBadge status="fail" size="sm" />
                    <span>{t("reviewQueue.grid.rowsFailed", { count: formatNumber(PAGE) })}</span>
                    <Button size="sm" variant="secondary" onClick={() => void list.fetchNextPage()}>
                      {t("components.errorState.retry")}
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {selection.size > 0 ? (
            <div className="fixed inset-x-0 bottom-0 z-30 flex flex-wrap items-center gap-2 border-t border-line bg-panel-raised px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:hidden">
              <span className="text-dense font-medium">
                {t("reviewQueue.toolbar.selected", { count: formatNumber(selection.size) })}
              </span>
              {bulkButton}
              <Button size="sm" variant="ghost" onClick={() => setSelection(new Map())}>
                {t("reviewQueue.toolbar.clearSelection")}
              </Button>
            </div>
          ) : null}

          <HelpDialog open={helpOpen} onOpenChange={setHelpOpen} />
          {bulkOpen ? (
            <BulkDialog
              open={bulkOpen}
              onOpenChange={(o) => {
                setBulkOpen(o);
                if (!o) {
                  const b = bulkTotals.current;
                  if (b.ok + b.conflict + b.forbidden + b.notAuto > 0) {
                    say(
                      t("reviewQueue.live.bulkDone", {
                        approved: formatNumber(b.ok),
                        conflict: formatNumber(b.conflict),
                        forbidden: formatNumber(b.forbidden),
                        notAuto: formatNumber(b.notAuto),
                      }),
                    );
                  }
                  bulkTotals.current = { ok: 0, conflict: 0, forbidden: 0, notAuto: 0 };
                  const r = rowsRef.current;
                  const i =
                    r[focused] && isOpen(r[focused].status) ? focused : nextOpen(r, focused);
                  moveTo(i >= 0 ? i : focused);
                }
              }}
              workspaceId={workspaceId}
              batchId={batchId}
              pack={pack}
              selected={selected}
              fourEyesNote={t("reviewQueue.actions.fourEyes")}
              onResults={onBulkResults}
              onRefresh={async (ids) => {
                await reload(ids);
                setSelection((cur) => {
                  const m = new Map(cur);
                  for (const id of ids) m.delete(id);
                  return m;
                });
              }}
            />
          ) : null}
          {errorToast ? (
            <Toast
              variant="error"
              title={errorToast.title}
              open
              onOpenChange={(o) => {
                if (!o) setErrorToast(null);
              }}
              {...(errorToast.retry
                ? {
                    action: {
                      label: t("components.errorState.retry"),
                      onClick: () => {
                        const retry = errorToast.retry;
                        setErrorToast(null);
                        retry?.();
                      },
                    },
                  }
                : {})}
            />
          ) : null}
          <div data-testid="review-live">
            <Announce message={announce} />
          </div>
        </div>
      )}
    </Shell>
  );
}

function errorProblem(e: unknown) {
  return e instanceof ApiError ? e.problem : {};
}

function HeaderCell({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: ARIA grid column header
    <div role="columnheader" tabIndex={-1} className={cn("min-w-0", className)}>
      {children}
    </div>
  );
}

function HealthLink({ workspaceId, batchId }: { workspaceId: string; batchId: string }) {
  const t = useT();
  return (
    <a
      href={`/w/${workspaceId}/batches/${batchId}/health`}
      className="focus-ring inline-flex min-h-target items-center justify-center rounded-control border border-line-strong bg-panel px-4 font-medium hover:bg-row-hover lg:min-h-9"
    >
      {t("reviewQueue.empty.backToHealth")}
    </a>
  );
}

function LoadingRows() {
  const t = useT();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(id);
  }, []);
  return (
    <div data-testid="review-state-loading" aria-busy="true" className="mt-4">
      <p className="text-dense text-fg-muted">{t("reviewQueue.loading.records")}</p>
      {slow ? <p className="text-dense text-fg-muted">{t("reviewQueue.loading.slow")}</p> : null}
      <div className="mt-2 flex flex-col gap-2 rounded-panel border border-line bg-panel p-2">
        {Array.from({ length: 12 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders
          <Skeleton key={i} variant="row" />
        ))}
      </div>
    </div>
  );
}
