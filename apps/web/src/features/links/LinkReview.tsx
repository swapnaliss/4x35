// Link review (M2-20, docs/design/screens/link-review.md): start a link run against a master list,
// follow it, then decide each party that matched several master records or none. A pick is saved at
// once (`POST …/links/{id}/resolve`, one Idempotency-Key per party and choice, reused on retry).
// Keyboard: j/k move between parties, 1–9 pick a candidate, n keeps the original address, ? lists
// the shortcuts. Accounts are only ever shown masked (`•••• 4931`).
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMembership, useSession } from "../../app/Shell";
import {
  Announce,
  formatClock,
  formatNumber,
  formatTime,
  useRoleWord,
  useToast,
  useVisible,
} from "../../app/ui";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import {
  IconApproved,
  IconCheck,
  IconHuman,
  IconInfo,
  IconLinkAmbiguous,
  IconLinkMatched,
  IconLinkNone,
  IconReview,
  IconRunning,
} from "../../components/icons";
import { ProgressPanel } from "../../components/ProgressPanel";
import { type Status, StatusBadge } from "../../components/StatusBadge";
import { Button } from "../../components/ui/Button";
import { Dialog, DialogContent } from "../../components/ui/Dialog";
import { Select } from "../../components/ui/Select";
import { Skeleton } from "../../components/ui/Skeleton";
import { Toast } from "../../components/ui/Toast";
import { type MessageKey, useT } from "../../i18n";
import {
  ApiError,
  api,
  type LinkCandidate,
  type LinkStatus,
  type Links,
  type PaymentFileLink,
} from "../../lib/api";
import { cn } from "../../lib/cn";

type Filter = "all" | LinkStatus;
const FILTERS: readonly Filter[] = ["all", "ambiguous", "none", "matched"];
const MAX_CANDIDATES = 9;
const SHORTCUTS_KEY = "4x35.links.shortcuts";

function useNarrow(): boolean {
  const query = "(max-width: 767px)";
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}

function readShortcuts(): boolean {
  try {
    return window.localStorage.getItem(SHORTCUTS_KEY) !== "off";
  } catch {
    return true;
  }
}

function suffixOf(masked: string | null): string {
  return masked ? masked.replace(/^•+\s*/, "") : "";
}

/** `•••• 4931` with the bullets hidden from assistive technology: it reads "Account ending 4931". */
function MaskedAccount({ masked }: { masked: string | null }) {
  const t = useT();
  if (!masked) return null;
  const suffix = suffixOf(masked);
  return (
    <span className="font-code text-dense">
      <span aria-hidden="true">
        <span className="text-fg-muted">••••</span> <span className="text-fg">{suffix}</span>
      </span>
      <span className="sr-only">{t("links.list.accountLabel", { suffix })}</span>
    </span>
  );
}

const ROLE_KEY: Record<string, MessageKey> = {
  debtor: "links.list.roleDebtor",
  creditor: "links.list.roleCreditor",
  ultimate_debtor: "links.list.roleUltimateDebtor",
  ultimate_creditor: "links.list.roleUltimateCreditor",
};

function useLabels(meId: string) {
  const t = useT();
  return useMemo(() => {
    const role = (r: string) => (ROLE_KEY[r] ? t(ROLE_KEY[r]) : r);
    const actor = (id: string) =>
      id === meId ? t("links.list.actorYou") : t("links.list.actorMember");
    const status = (l: PaymentFileLink) =>
      l.status === "matched"
        ? t("links.list.statusMatched")
        : l.status === "ambiguous"
          ? t("links.list.statusAmbiguous", { count: l.candidates.length })
          : t("links.list.statusNone");
    const candidateName = (l: PaymentFileLink, id: string | null) =>
      l.candidates.find((c) => c.recordId === id)?.name ?? "";
    const resolution = (l: PaymentFileLink): string => {
      if (l.status === "matched") {
        return `${t("links.list.exactMatch")}. ${l.applied ? t("links.list.readyToApply") : t("links.list.notApplied")}`;
      }
      if (!l.resolution) return `${t("status.review.label")}. ${t("links.list.open")}`;
      const time = formatTime(l.resolution.at);
      return l.resolution.choice === "keep_original"
        ? t("links.list.resolvedKeep", { actor: actor(l.resolution.actorId), time })
        : t("links.list.resolvedRecord", {
            recordName: candidateName(l, l.resolution.masterRecordId),
            actor: actor(l.resolution.actorId),
            time,
          });
    };
    return { role, actor, status, resolution, candidateName };
  }, [t, meId]);
}

function LinkTag({ link }: { link: PaymentFileLink }) {
  const t = useT();
  const Icon =
    link.status === "matched"
      ? IconLinkMatched
      : link.status === "ambiguous"
        ? IconLinkAmbiguous
        : IconLinkNone;
  const label =
    link.status === "matched"
      ? t("links.list.statusMatched")
      : link.status === "ambiguous"
        ? t("links.list.statusAmbiguous", { count: link.candidates.length })
        : t("links.list.statusNone");
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-chip border border-line-strong bg-panel-raised px-1.5 py-0.5 text-cap font-medium text-fg-muted">
      <Icon />
      {label}
    </span>
  );
}

/** The record's decision state as a StatusBadge, with its secondary line. */
function recordState(
  c: LinkCandidate,
  t: ReturnType<typeof useT>,
): { status: Status; note?: string } {
  switch (c.recordStatus) {
    case "approved":
      return { status: "approved" };
    case "edited":
      return { status: "approved", note: t("links.pane.recordEdited") };
    case "auto_approvable":
      return { status: "review", note: t("links.pane.recordAutoApprovable") };
    case "unknown":
      return { status: "empty", note: t("links.pane.recordUnknown") };
    case "pending":
    case "proposed":
      return { status: "running", note: t("links.pane.recordStructuring") };
    default:
      return { status: "review" };
  }
}

/** problem+json of an API error (status, title, detail, trace id), else the thrown value. */
const problemOf = (e: unknown): unknown => (e instanceof ApiError ? e.problem : e);

const isApplicable = (c: LinkCandidate) =>
  c.recordStatus === "approved" || c.recordStatus === "edited";
const isOpen = (l: PaymentFileLink) => l.status !== "matched" && l.resolution === null;

function rowOrder(items: PaymentFileLink[]): PaymentFileLink[] {
  const rank = (l: PaymentFileLink) =>
    isOpen(l) && l.status === "ambiguous" ? 0 : isOpen(l) ? 1 : l.status !== "matched" ? 2 : 3;
  // Stable: the server's file order within a rank; decided rows most recent first.
  return items
    .map((l, i) => ({ l, i }))
    .sort((a, b) => {
      const r = rank(a.l) - rank(b.l);
      if (r !== 0) return r;
      if (rank(a.l) === 2)
        return (b.l.resolution?.at ?? "").localeCompare(a.l.resolution?.at ?? "");
      return a.i - b.i;
    })
    .map((x) => x.l);
}

export function LinkReview({
  workspaceId,
  batchId,
  batchHash,
  statusError,
  onRetryStatus,
}: {
  workspaceId: string;
  batchId: string;
  batchHash: string | null;
  statusError?: unknown;
  onRetryStatus: () => void;
}) {
  const t = useT();
  const me = useSession();
  const visible = useVisible();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const links = useQuery({
    queryKey: ["links", workspaceId, batchId],
    queryFn: () => api.links(workspaceId, batchId),
    retry: false,
    refetchInterval: (q) => {
      if (!visible) return false;
      if (q.state.status === "error") return 30_000;
      return q.state.data?.run?.status === "queued" ? 3_000 : q.state.data?.run ? 5_000 : false;
    },
  });
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  useEffect(() => {
    document.title = t("links.page.documentTitle", { hash: batchHash ?? "" });
  }, [t, batchHash]);

  const run = links.data?.run ?? null;
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-2">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-headline font-semibold text-fg focus:outline-none"
        >
          {t("links.page.title")}
        </h1>
        <p className="text-body text-fg">
          {run?.status === "done"
            ? t("links.header.scopeAfter", {
                masterBatchName:
                  run.masterBatchName ??
                  t("links.start.optionUnnamed", { hash: run.masterBatchId.slice(0, 8) }),
              })
            : t("links.header.scopeBefore")}
        </p>
        <p className="max-w-prose text-dense text-fg-muted">{t("links.header.rule")}</p>
      </header>
      {statusError ? (
        <ErrorState problem={problemOf(statusError)} onRetry={onRetryStatus} headingLevel={2} />
      ) : null}
      {links.isPending ? (
        <LoadingState />
      ) : links.isError && !links.data ? (
        <ErrorState
          problem={problemOf(links.error)}
          onRetry={() => void links.refetch()}
          retrying={links.isFetching}
          headingLevel={2}
        />
      ) : !run ? (
        <StartPanel
          workspaceId={workspaceId}
          batchId={batchId}
          onStarted={() => void links.refetch()}
        />
      ) : run.status === "queued" ? (
        <RunProgress run={run} updatedAt={links.dataUpdatedAt} />
      ) : (
        <Results
          workspaceId={workspaceId}
          batchId={batchId}
          data={links.data as Links}
          meId={me.user.id}
          refetch={async () => {
            await links.refetch();
          }}
          stale={links.isError ? links.dataUpdatedAt : null}
        />
      )}
    </div>
  );
}

function LoadingState() {
  const t = useT();
  return (
    <section
      aria-busy="true"
      aria-label={t("links.loading.parties")}
      className="flex flex-col gap-4"
    >
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} variant="block" className="h-11" />
        ))}
      </div>
      <p className="text-dense text-fg-muted">{t("links.loading.parties")}</p>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="flex flex-col gap-2 lg:col-span-5">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <Skeleton key={i} variant="row" />
          ))}
        </div>
        <p className="hidden rounded-panel border border-line bg-panel p-4 text-dense text-fg-muted md:block lg:col-span-7">
          {t("links.pane.none")}
        </p>
      </div>
    </section>
  );
}

function StartPanel({
  workspaceId,
  batchId,
  onStarted,
}: {
  workspaceId: string;
  batchId: string;
  onStarted: () => void;
}) {
  const t = useT();
  const titleId = useId();
  const lists = useQuery({
    queryKey: ["batches", workspaceId],
    queryFn: () => api.batches(workspaceId),
    retry: false,
  });
  const masters = (lists.data?.batches ?? []).filter(
    (b) =>
      (b.format === "csv" || b.format === "xlsx") &&
      !["uploaded", "parsing", "failed", "purged"].includes(b.status),
  );
  const [choice, setChoice] = useState<string | undefined>(undefined);
  const start = useMutation({
    mutationFn: (masterBatchId: string) => api.startLinks(workspaceId, batchId, masterBatchId),
    onSuccess: () => onStarted(),
  });
  const err = start.error instanceof ApiError ? start.error : undefined;
  const membership = useMembership(workspaceId);
  const roleWord = useRoleWord();
  const selected = choice ?? masters[0]?.id;
  return (
    <div className="flex flex-col gap-4">
      {lists.isSuccess && masters.length === 0 ? null : (
        <EmptyState
          title={t("links.empty.noRunTitle")}
          body={t("links.empty.noRunBody")}
          icon={<IconLinkMatched />}
        />
      )}
      <section
        aria-labelledby={titleId}
        className="flex flex-col gap-3 rounded-panel border border-line bg-panel p-4 md:p-5"
      >
        <h2 id={titleId} className="text-lead font-semibold text-fg">
          {t("links.start.title")}
        </h2>
        {lists.isPending ? (
          <p aria-busy="true" className="text-dense text-fg-muted">
            {t("links.start.selectLoading")}
          </p>
        ) : lists.isError ? (
          <ErrorState
            problem={problemOf(lists.error)}
            onRetry={() => void lists.refetch()}
            headingLevel={3}
          />
        ) : masters.length === 0 ? (
          <EmptyState
            headingLevel={3}
            title={t("links.empty.noMasterTitle")}
            body={t("links.empty.noMasterBody")}
            action={
              <a
                href={`/w/${workspaceId}`}
                className="focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
              >
                {t("links.empty.uploadList")}
              </a>
            }
          />
        ) : (
          <form
            className="flex flex-col gap-3 md:max-w-xl"
            onSubmit={(e) => {
              e.preventDefault();
              if (selected) start.mutate(selected);
            }}
          >
            <Select
              label={t("links.start.select")}
              options={masters.map((b) => ({
                value: b.id,
                label:
                  b.fileName ?? t("links.start.optionUnnamed", { hash: b.sha256.slice(0, 12) }),
                description: t("links.start.optionDetail", {
                  records: formatNumber(b.recordCount),
                  date: formatTime(b.createdAt),
                }),
              }))}
              {...(selected === undefined ? {} : { value: selected })}
              onValueChange={setChoice}
              hint={t("links.start.hint")}
              {...(err && err.status === 404 ? { error: t("links.start.masterGone") } : {})}
            />
            {err && err.status !== 404 ? (
              <ErrorState
                problem={err.problem}
                assertive
                headingLevel={3}
                {...(membership ? { memberRole: roleWord(membership.role) } : {})}
              />
            ) : null}
            <div>
              <Button
                type="submit"
                variant="primary"
                loading={start.isPending}
                className="w-full md:w-auto"
              >
                {start.isPending ? t("links.start.submitting") : t("links.start.submit")}
              </Button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

function RunProgress({ run, updatedAt }: { run: NonNullable<Links["run"]>; updatedAt: number }) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, []);
  const since = Math.floor((now - new Date(run.createdAt).getTime()) / 1000);
  const stalled = since > 30 && run.chunksDone === 0;
  return (
    <ProgressPanel
      label={t("links.progress.label", {
        masterBatchName: run.masterBatchName ?? run.masterBatchId.slice(0, 8),
      })}
      step={{
        current: run.chunksDone > 0 ? 2 : 1,
        steps: 2,
        name: run.chunksDone > 0 ? t("links.progress.running") : t("links.progress.queued"),
      }}
      state={stalled ? "stalled" : "running"}
      badgeLabel={run.chunksDone > 0 ? t("links.progress.running") : t("links.progress.queued")}
      stalledSeconds={since}
      updated={formatClock(new Date(updatedAt || Date.now()))}
      headingLevel={2}
    />
  );
}

interface Pending {
  readonly linkId: string;
  readonly choice: string | null;
}

function Results({
  workspaceId,
  batchId,
  data,
  meId,
  refetch,
  stale,
}: {
  workspaceId: string;
  batchId: string;
  data: Links;
  meId: string;
  refetch: () => Promise<void>;
  stale: number | null;
}) {
  const t = useT();
  const toast = useToast();
  const narrow = useNarrow();
  const labels = useLabels(meId);
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { status?: LinkStatus; party?: string };
  const filter: Filter = search.status ?? "all";
  const setSearch = useCallback(
    (next: { status?: LinkStatus | undefined; party?: string | undefined }) => {
      void navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => {
          const merged: Record<string, unknown> = { ...prev, ...next };
          for (const k of Object.keys(merged)) if (merged[k] === undefined) delete merged[k];
          return merged;
        },
        replace: true,
      } as never);
    },
    [navigate],
  );
  const run = data.run as NonNullable<Links["run"]>;
  const masterName =
    run.masterBatchName ?? t("links.start.optionUnnamed", { hash: run.masterBatchId.slice(0, 8) });
  const ordered = useMemo(() => rowOrder(data.items), [data.items]);
  const rows = useMemo(
    () => (filter === "all" ? ordered : ordered.filter((l) => l.status === filter)),
    [ordered, filter],
  );
  const [selectedId, setSelectedId] = useState<string | undefined>(search.party);
  const selected = rows.find((l) => l.id === selectedId) ?? rows[0];
  const [paneOpen, setPaneOpen] = useState(Boolean(search.party));
  const [pending, setPending] = useState<Pending | null>(null);
  const [conflicts, setConflicts] = useState<ReadonlySet<string>>(new Set());
  const [hint, setHint] = useState("");
  const [announce, setAnnounce] = useState("");
  const [shortcuts, setShortcuts] = useState(readShortcuts);
  const [helpOpen, setHelpOpen] = useState(false);
  const [failed, setFailed] = useState<{
    link: PaymentFileLink;
    choice: string | null;
    title: string;
  } | null>(null);
  const keys = useRef(new Map<string, string>());
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const doneRef = useRef<HTMLHeadingElement>(null);
  const paneHeadingRef = useRef<HTMLHeadingElement>(null);
  const listId = useId();
  const paneId = useId();

  const counts = data.counts;
  const total = data.items.length;
  const resolvedCount = data.items.filter((l) => l.resolution !== null).length;

  const focusRow = useCallback((id: string) => {
    const el = rowRefs.current.get(id);
    if (el) {
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "nearest" });
    }
  }, []);

  const select = useCallback(
    (l: PaymentFileLink | undefined, focus: boolean) => {
      if (!l) return;
      setSelectedId(l.id);
      setHint("");
      if (focus) focusRow(l.id);
    },
    [focusRow],
  );

  const move = (delta: number, focus: boolean, from: PaymentFileLink | undefined = selected) => {
    if (rows.length === 0) return;
    const i = Math.max(
      0,
      rows.findIndex((l) => l.id === from?.id),
    );
    select(rows[Math.min(rows.length - 1, Math.max(0, i + delta))], focus);
  };

  const resolve = useMutation({
    mutationFn: (p: Pending & { key: string }) =>
      api.resolveLink(workspaceId, p.linkId, p.choice, p.key),
  });

  const pick = (l: PaymentFileLink | undefined, choice: string | null, n?: number) => {
    if (!l || pending) return;
    if (l.status === "matched") return setHint(t("links.hint.matched"));
    if (l.resolution) {
      if (l.resolution.masterRecordId === choice) return;
      return setHint(
        t("links.hint.alreadyDecided", {
          actor: labels.actor(l.resolution.actorId),
          time: formatTime(l.resolution.at),
        }),
      );
    }
    if (choice !== null && l.status === "none") return setHint(t("links.hint.noneOnly"));
    if (n !== undefined && choice === null && n > 0)
      return setHint(t("links.hint.noCandidate", { n }));
    if (!navigator.onLine) return toast(t("components.errorState.offline"), "error");
    setHint("");
    const slot = `${l.id}:${choice ?? "keep"}`;
    const key = keys.current.get(slot) ?? crypto.randomUUID();
    keys.current.set(slot, key);
    const before = ordered;
    const at = before.findIndex((x) => x.id === l.id);
    setPending({ linkId: l.id, choice });
    resolve.mutate(
      { linkId: l.id, choice, key },
      {
        onSuccess: async () => {
          // The choice is recorded: focus moves to the next open party now, before the list is
          // read again, so a key pressed as soon as the counts change acts on the row it is on.
          setPending(null);
          const left = before.filter((x) => isOpen(x) && x.id !== l.id);
          const party = l.partyName ?? "";
          if (choice === null) {
            setAnnounce(t("links.success.kept", { party, left: left.length }));
          } else {
            setAnnounce(
              t("links.success.linked", {
                party,
                recordName: labels.candidateName(l, choice),
                left: left.length,
              }),
            );
          }
          const next =
            before.slice(at + 1).find((x) => isOpen(x) && x.id !== l.id) ??
            before.slice(0, at).find((x) => isOpen(x));
          if (next && (filter === "all" || next.status === filter)) {
            setSelectedId(next.id);
            if (narrow && paneOpen) window.setTimeout(() => paneHeadingRef.current?.focus(), 0);
            else focusRow(next.id);
          }
          await refetch();
          if (left.length === 0) {
            setAnnounce(t("links.success.allDone"));
            setPaneOpen(false);
            window.setTimeout(() => doneRef.current?.focus(), 0);
          }
        },
        onError: (e) => {
          setPending(null);
          const party = l.partyName ?? "";
          if (e instanceof ApiError && e.status === 409) {
            setFailed(null);
            setConflicts((s) => new Set([...s, l.id]));
            toast(t("links.error.conflict"), "error");
            return;
          }
          const detail =
            e instanceof ApiError
              ? (e.problem.detail ?? e.problem.title ?? t("components.errorState.fallbackDetail"))
              : t("components.errorState.fallbackDetail");
          setFailed({ link: l, choice, title: t("links.error.resolve", { party, detail }) });
        },
      },
    );
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, select, [role='combobox'], [role='tablist']")) return;
    const inListbox = target.closest("[role='listbox']") !== null;
    const single = shortcuts;
    // A key acts on the party whose row holds keyboard focus (what a screen reader just read),
    // falling back to the selected party from the pane.
    const cellId = target.closest<HTMLElement>("[role='gridcell'][data-link-id]")?.dataset.linkId;
    const current = (cellId ? rows.find((l) => l.id === cellId) : undefined) ?? selected;
    if (e.key === "?" && single) {
      e.preventDefault();
      setHelpOpen(true);
      return;
    }
    if ((e.key === "j" && single) || (e.key === "ArrowDown" && !inListbox)) {
      e.preventDefault();
      move(1, target.closest("[role='grid']") !== null, current);
      return;
    }
    if ((e.key === "k" && single) || (e.key === "ArrowUp" && !inListbox)) {
      e.preventDefault();
      move(-1, target.closest("[role='grid']") !== null, current);
      return;
    }
    if ((e.key === "Home" || e.key === "End") && target.closest("[role='grid']")) {
      e.preventDefault();
      select(e.key === "Home" ? rows[0] : rows[rows.length - 1], true);
      return;
    }
    if (single && /^[1-9]$/.test(e.key) && current) {
      e.preventDefault();
      const n = Number(e.key);
      const c = current.status === "ambiguous" ? current.candidates[n - 1] : undefined;
      if (current.status === "ambiguous" && !c && !current.resolution) {
        setHint(t("links.hint.noCandidate", { n }));
        return;
      }
      pick(current, c?.recordId ?? (current.status === "none" ? "" : null), n);
      return;
    }
    if (single && e.key === "n" && current) {
      e.preventDefault();
      pick(current, null);
      return;
    }
    if (e.key === "Enter" && narrow && target.closest("[role='grid']") && current) {
      e.preventDefault();
      setPaneOpen(true);
      setSearch({ party: current.id });
      window.setTimeout(() => paneHeadingRef.current?.focus(), 0);
      return;
    }
    if (e.key === "Escape" && narrow && paneOpen) {
      e.preventDefault();
      closePane();
    }
  };

  const closePane = () => {
    setPaneOpen(false);
    setSearch({ party: undefined });
    const id = selected?.id;
    if (id) window.setTimeout(() => focusRow(id), 0);
  };

  const setShortcutsOn = (on: boolean) => {
    setShortcuts(on);
    try {
      window.localStorage.setItem(SHORTCUTS_KEY, on ? "on" : "off");
    } catch {
      // Per-viewer convenience only.
    }
  };

  const showPaneOnly = narrow && paneOpen && selected !== undefined;

  return (
    <div className="flex flex-col gap-5">
      <Announce message={announce} />
      {showPaneOnly ? null : (
        <>
          <section
            aria-label={t("links.counts.label")}
            className={cn("flex flex-col gap-3", total === 0 && "hidden")}
          >
            <p className="order-first text-headline font-semibold text-fg tabular md:order-last">
              {t("links.counts.open", { count: formatNumber(counts.open) })}
            </p>
            <ul className="grid grid-cols-2 gap-2 md:grid-cols-4">
              <CountLink
                icon={<IconLinkMatched />}
                label={t("links.counts.matched", { count: formatNumber(counts.matched) })}
                onClick={() => setSearch({ status: "matched" })}
              />
              <CountLink
                icon={<IconLinkAmbiguous />}
                label={t("links.counts.ambiguous", { count: formatNumber(counts.ambiguous) })}
                onClick={() => setSearch({ status: "ambiguous" })}
              />
              <CountLink
                icon={<IconLinkNone />}
                label={t("links.counts.none", { count: formatNumber(counts.none) })}
                onClick={() => setSearch({ status: "none" })}
              />
              <CountLink
                icon={<IconReview />}
                label={t("links.counts.notApplied", { count: formatNumber(counts.notApplied) })}
                onClick={() => setSearch({ status: "matched" })}
              />
            </ul>
          </section>
          {total === 0 ? (
            <EmptyState
              icon={<IconInfo />}
              title={t("links.empty.noPartiesTitle")}
              body={t("links.empty.noPartiesBody")}
            />
          ) : counts.open === 0 ? (
            <section className="flex flex-col items-start gap-3 rounded-panel border border-line bg-panel px-5 py-6">
              <span className="text-st-approved">
                <IconApproved />
              </span>
              <h2
                ref={doneRef}
                tabIndex={-1}
                className="text-lead font-semibold text-fg focus:outline-none"
              >
                {t("links.empty.noDecisionTitle")}
              </h2>
              <p className="max-w-prose text-dense text-fg-muted">
                {t("links.empty.noDecisionBody", {
                  matched: counts.matched,
                  resolved: resolvedCount,
                })}
              </p>
              <a
                href={`/w/${workspaceId}/batches/${batchId}`}
                className="focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
              >
                {t("links.empty.backToBatch")}
              </a>
            </section>
          ) : null}
          {total > 0 ? (
            <FilterTabs
              filter={filter}
              counts={{
                all: total,
                ambiguous: counts.ambiguous,
                none: counts.none,
                matched: counts.matched,
              }}
              narrow={narrow}
              onChange={(f) => setSearch({ status: f === "all" ? undefined : f })}
            />
          ) : null}
          {stale !== null ? (
            <p className="text-dense text-fg-muted">
              {t("links.error.stale", { time: formatClock(new Date(stale)) })}{" "}
              <Button size="sm" variant="ghost" onClick={() => void refetch()}>
                {t("components.errorState.retry")}
              </Button>
            </p>
          ) : null}
        </>
      )}
      {total > 0 ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: shortcut scope for the list and the pane (link-review.md "Keyboard map").
        <div onKeyDown={onKeyDown} className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {showPaneOnly ? null : (
            <section aria-labelledby={listId} className="flex min-w-0 flex-col gap-2 lg:col-span-5">
              <h2 id={listId} className="sr-only">
                {t("links.list.label", { total: rows.length })}
              </h2>
              {narrow ? <p className="text-cap text-fg-muted">{t("links.help.line")}</p> : null}
              {rows.length === 0 ? (
                filter === "ambiguous" || filter === "none" ? (
                  <EmptyState headingLevel={3} title={t("links.empty.noDecisionTitle")} />
                ) : (
                  <EmptyState
                    headingLevel={3}
                    icon={<IconInfo />}
                    title={t("links.empty.noMatchTitle")}
                    action={
                      <Button variant="secondary" onClick={() => setSearch({ status: undefined })}>
                        {t("links.empty.showAll")}
                      </Button>
                    }
                  />
                )
              ) : (
                <section
                  aria-label={t("links.list.scrollRegion")}
                  className="md:max-h-[45vh] md:overflow-y-auto lg:max-h-[70vh] rounded-panel border border-line bg-panel"
                >
                  {/* biome-ignore lint/a11y/useSemanticElements: a one-column ARIA grid of cards (link-review.md); a table cannot reflow into cards at 375. */}
                  <div
                    role="grid"
                    aria-label={t("links.list.label", { total: rows.length })}
                    aria-rowcount={rows.length}
                  >
                    {rows.map((l, i) => (
                      <PartyRow
                        key={l.id}
                        link={l}
                        index={i}
                        total={rows.length}
                        selected={l.id === selected?.id}
                        saving={pending?.linkId === l.id}
                        conflict={conflicts.has(l.id)}
                        labels={labels}
                        refCb={(el) => {
                          if (el) rowRefs.current.set(l.id, el);
                          else rowRefs.current.delete(l.id);
                        }}
                        onActivate={() => {
                          select(l, false);
                          if (narrow) {
                            setPaneOpen(true);
                            setSearch({ party: l.id });
                            window.setTimeout(() => paneHeadingRef.current?.focus(), 0);
                          } else {
                            document.getElementById(paneId)?.scrollIntoView({ block: "nearest" });
                          }
                        }}
                        onReload={() => {
                          setConflicts((s) => {
                            const n = new Set(s);
                            n.delete(l.id);
                            return n;
                          });
                          void refetch();
                        }}
                      />
                    ))}
                  </div>
                </section>
              )}
            </section>
          )}
          {selected && (!narrow || showPaneOnly) ? (
            <DecisionPane
              key={selected.id}
              id={paneId}
              link={selected}
              masterName={masterName}
              masterHref={`/w/${workspaceId}/batches/${run.masterBatchId}`}
              pending={pending}
              hint={hint}
              labels={labels}
              headingRef={paneHeadingRef}
              onPick={(choice) => pick(selected, choice)}
              {...(showPaneOnly ? { onBack: closePane } : {})}
              onHelp={() => setHelpOpen(true)}
            />
          ) : !narrow && rows.length > 0 ? (
            <p className="text-dense text-fg-muted lg:col-span-7">{t("links.pane.none")}</p>
          ) : null}
        </div>
      ) : null}
      {failed ? (
        <Toast
          key={`${failed.link.id}:${failed.choice ?? "keep"}`}
          variant="error"
          title={failed.title}
          open
          onOpenChange={(o) => {
            if (!o) setFailed(null);
          }}
          action={{
            label: t("components.errorState.retry"),
            onClick: () => {
              const f = failed;
              setFailed(null);
              // The same choice reuses its Idempotency-Key: a retry never records twice.
              pick(f.link, f.choice);
            },
          }}
        />
      ) : null}
      <ShortcutsDialog
        open={helpOpen}
        onOpenChange={setHelpOpen}
        on={shortcuts}
        onToggle={setShortcutsOn}
      />
    </div>
  );
}

function CountLink({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="focus-ring flex min-h-target w-full items-center gap-2 rounded-control border border-line bg-panel px-3 py-2 text-left text-dense text-fg tabular hover:bg-row-hover lg:min-h-7"
      >
        <span className="text-fg-muted">{icon}</span>
        {label}
      </button>
    </li>
  );
}

function FilterTabs({
  filter,
  counts,
  narrow,
  onChange,
}: {
  filter: Filter;
  counts: Record<Filter, number>;
  narrow: boolean;
  onChange: (f: Filter) => void;
}) {
  const t = useT();
  const refs = useRef(new Map<Filter, HTMLButtonElement>());
  const full: Record<Filter, string> = {
    all: t("links.filter.all"),
    ambiguous: t("links.filter.ambiguous"),
    none: t("links.filter.none"),
    matched: t("links.filter.matched"),
  };
  const short: Record<Filter, string> = {
    all: t("links.filter.all"),
    ambiguous: t("links.filter.ambiguousShort"),
    none: t("links.filter.noneShort"),
    matched: t("links.filter.matched"),
  };
  const go = (f: Filter) => {
    onChange(f);
    refs.current.get(f)?.focus();
  };
  return (
    <div role="tablist" aria-label={t("links.filter.label")} className="flex flex-wrap gap-2">
      {FILTERS.map((f, i) => {
        return (
          <button
            key={f}
            ref={(el) => {
              if (el) refs.current.set(f, el);
            }}
            type="button"
            role="tab"
            aria-selected={filter === f}
            tabIndex={filter === f ? 0 : -1}
            onClick={() => onChange(f)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") {
                e.preventDefault();
                go(FILTERS[(i + 1) % FILTERS.length] as Filter);
              } else if (e.key === "ArrowLeft") {
                e.preventDefault();
                go(FILTERS[(i + FILTERS.length - 1) % FILTERS.length] as Filter);
              }
            }}
            className={cn(
              "focus-ring min-h-target rounded-control border px-3 text-dense lg:min-h-7",
              filter === f
                ? "border-accent bg-row-selected font-semibold text-fg"
                : "border-line bg-panel text-fg hover:bg-row-hover",
            )}
          >
            {narrow ? short[f] : full[f]}{" "}
            <span className="tabular">({formatNumber(counts[f])})</span>
            {narrow && short[f] !== full[f] ? <span className="sr-only"> · {full[f]}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

function PartyRow({
  link,
  index,
  total,
  selected,
  saving,
  conflict,
  labels,
  refCb,
  onActivate,
  onReload,
}: {
  link: PaymentFileLink;
  index: number;
  total: number;
  selected: boolean;
  saving: boolean;
  conflict: boolean;
  labels: ReturnType<typeof useLabels>;
  refCb: (el: HTMLDivElement | null) => void;
  onActivate: () => void;
  onReload: () => void;
}) {
  const t = useT();
  const open = isOpen(link);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of the one-column ARIA grid (link-review.md).
    // biome-ignore lint/a11y/useFocusableInteractive: focus is on its gridcell (roving tabindex).
    <div
      role="row"
      aria-rowindex={index + 1}
      aria-selected={selected}
      className="border-b border-line last:border-b-0"
    >
      {/* biome-ignore lint/a11y/useSemanticElements: the focusable cell of the one-column ARIA grid. */}
      <div
        role="gridcell"
        data-link-id={link.id}
        ref={refCb}
        tabIndex={selected ? 0 : -1}
        onClick={onActivate}
        onKeyDown={(e) => {
          if (e.key === " ") {
            e.preventDefault();
            onActivate();
          }
        }}
        className={cn(
          "focus-ring flex min-h-[88px] cursor-pointer flex-col gap-1 border-l-[3px] px-3 py-2 focus-visible:[outline-offset:-3px] md:min-h-target lg:min-h-row",
          open ? "border-l-st-review-line" : "border-l-transparent",
          selected ? "bg-row-selected" : "hover:bg-row-hover",
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="sr-only">
            {t("links.list.rowPosition", { index: index + 1, total })}
          </span>
          <span className="text-cap text-fg-muted">{labels.role(link.partyRole)}</span>
          <LinkTag link={link} />
        </div>
        <span dir="auto" className="text-dense font-medium text-fg">
          {link.partyName}
        </span>
        <div className="flex flex-wrap items-center gap-2 text-cap text-fg-muted">
          <MaskedAccount masked={link.maskedAccount} />
          {saving ? (
            <span className="inline-flex items-center gap-1 text-fg">
              <IconRunning />
              {t("links.list.saving")}
            </span>
          ) : link.status === "matched" ? (
            link.applied ? (
              <span>
                {t("links.list.exactMatch")} · {t("links.list.readyToApply")}
              </span>
            ) : (
              <>
                <span>{t("links.list.exactMatch")}</span>
                <StatusBadge status="review" size="sm" />
                <span>{t("links.list.notApplied")}</span>
              </>
            )
          ) : open ? (
            <>
              <StatusBadge status="review" size="sm" />
              <span>{t("links.list.open")}</span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-1">
                <IconHuman />
                {labels.resolution(link)}
              </span>
              {link.resolution?.choice === "master_record" && !link.applied ? (
                <>
                  <StatusBadge status="review" size="sm" />
                  <span>{t("links.list.notApplied")}</span>
                </>
              ) : null}
            </>
          )}
        </div>
        {conflict ? (
          <div className="flex flex-wrap items-center gap-2 text-cap text-st-fail">
            <span>{t("links.error.conflict")}</span>
            <Button
              size="sm"
              variant="secondary"
              onClick={(e) => {
                e.stopPropagation();
                onReload();
              }}
            >
              {t("links.error.reload")}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function DecisionPane({
  id,
  link,
  masterName,
  masterHref,
  pending,
  hint,
  labels,
  headingRef,
  onPick,
  onBack,
  onHelp,
}: {
  id: string;
  link: PaymentFileLink;
  masterName: string;
  masterHref: string;
  pending: Pending | null;
  hint: string;
  labels: ReturnType<typeof useLabels>;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  onPick: (choice: string | null) => void;
  onBack?: () => void;
  onHelp: () => void;
}) {
  const t = useT();
  const listboxId = useId();
  const suffix = suffixOf(link.maskedAccount);
  const shown = link.candidates.slice(0, MAX_CANDIDATES);
  const hidden = link.candidates.length - shown.length;
  const readOnly = link.status === "matched" || link.resolution !== null;
  const options: { key: string; choice: string | null; candidate?: LinkCandidate }[] = [
    ...shown.map((c, i) => ({ key: String(i + 1), choice: c.recordId, candidate: c })),
    ...(link.status === "matched" ? [] : [{ key: "n", choice: null }]),
  ];
  const chosen = link.resolution
    ? link.resolution.masterRecordId
    : link.status === "matched"
      ? link.masterRecordId
      : undefined;
  const [active, setActive] = useState(0);
  const optionId = (i: number) => `${listboxId}-o${i}`;
  const rule =
    link.status === "ambiguous"
      ? t("links.pane.ruleAmbiguous", {
          count: link.candidates.length,
          masterBatchName: masterName,
          suffix,
        })
      : link.status === "none"
        ? t("links.pane.ruleNone", { masterBatchName: masterName, suffix })
        : t("links.pane.ruleMatched", { masterBatchName: masterName, suffix });
  return (
    <section
      id={id}
      aria-labelledby={`${id}-h`}
      className="flex min-w-0 flex-col gap-3 rounded-panel border border-line bg-panel p-4 md:p-5 lg:sticky lg:top-4 lg:col-span-7 lg:self-start"
    >
      {onBack ? (
        <div>
          <Button variant="ghost" onClick={onBack}>
            {t("links.pane.back")}
          </Button>
        </div>
      ) : null}
      <h2
        id={`${id}-h`}
        ref={headingRef}
        tabIndex={-1}
        className="text-lead font-semibold text-fg focus:outline-none"
        dir="auto"
      >
        {t("links.pane.title", { party: link.partyName ?? "" })}
      </h2>
      <div className="flex flex-wrap items-center gap-2 text-dense text-fg-muted">
        <span>{labels.role(link.partyRole)}</span>
        <MaskedAccount masked={link.maskedAccount} />
        <LinkTag link={link} />
      </div>
      <p className="text-dense text-fg">{rule}</p>
      <div
        id={listboxId}
        role="listbox"
        tabIndex={0}
        aria-label={t("links.pane.candidatesLabel", { party: link.partyName ?? "" })}
        aria-activedescendant={options.length > 0 ? optionId(active) : undefined}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(options.length - 1, a + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            const o = options[active];
            if (o) onPick(o.choice);
          }
        }}
        className="group focus-ring flex flex-col gap-2 rounded-control"
      >
        {options.map((o, i) => {
          const c = o.candidate;
          const isChosen =
            chosen !== undefined &&
            chosen === o.choice &&
            (link.resolution !== null || link.status === "matched");
          const saving = pending?.linkId === link.id && pending.choice === o.choice;
          const state = c ? recordState(c, t) : undefined;
          return (
            // biome-ignore lint/a11y/useFocusableInteractive: listbox options take focus by aria-activedescendant (link-review.md).
            <div
              key={o.key}
              id={optionId(i)}
              role="option"
              aria-selected={isChosen}
              aria-disabled={readOnly || undefined}
              onClick={() => {
                setActive(i);
                onPick(o.choice);
              }}
              onKeyDown={() => {}}
              className={cn(
                "flex min-h-target gap-3 rounded-control border p-3",
                // The active option's ring shows only while the listbox has focus.
                i === active
                  ? "group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-ring"
                  : "",
                link.status === "matched"
                  ? "cursor-default border-line bg-panel"
                  : isChosen
                    ? "border-accent bg-row-selected"
                    : "cursor-pointer border-line bg-panel hover:bg-row-hover",
                readOnly && !isChosen ? "cursor-default" : "",
              )}
            >
              {link.status === "matched" ? null : (
                <span
                  aria-hidden="true"
                  className="inline-flex h-6 min-w-6 items-center justify-center self-start rounded-chip border border-line-strong bg-panel-raised px-1 font-code text-cap text-fg-muted"
                >
                  {o.key}
                </span>
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                {link.status === "matched" ? null : (
                  <span className="sr-only">{t("links.pane.keycap", { key: o.key })}</span>
                )}
                {c ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <span dir="auto" className="text-dense font-medium text-fg">
                        {c.name}
                      </span>
                      <MaskedAccount masked={c.maskedAccount} />
                    </div>
                    {state ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={state.status} size="sm" />
                        {state.note ? (
                          <span className="text-cap text-fg-muted">{state.note}</span>
                        ) : null}
                      </div>
                    ) : null}
                    <div className="text-cap text-fg-muted">{t("links.pane.proposedAddress")}</div>
                    {c.proposedLines ? (
                      <ul className="text-dense text-fg">
                        {c.proposedLines.map((line, li) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: address lines may repeat; their order is the key.
                          <li key={li} dir="auto">
                            {line}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-dense text-fg-muted">{t("links.pane.noProposal")}</p>
                    )}
                    {!isApplicable(c) ? (
                      <p className="inline-flex items-center gap-1 text-cap text-fg-muted">
                        <IconReview />
                        {t("links.pane.recordNotApproved")}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <>
                    <span className="text-dense font-medium text-fg">
                      {t("links.pane.keepOriginal")}
                    </span>
                    <span className="text-cap text-fg-muted">
                      {link.status === "none"
                        ? t("links.pane.keepOriginalNone")
                        : t("links.pane.keepOriginalAmbiguous")}
                    </span>
                  </>
                )}
                {saving ? (
                  <span className="inline-flex items-center gap-1 text-cap text-fg">
                    <IconRunning />
                    {t("links.list.saving")}
                  </span>
                ) : null}
                {isChosen && link.resolution ? (
                  <span className="inline-flex items-center gap-1 text-cap text-fg">
                    <IconCheck />
                    {t("links.pane.chosenBy", {
                      actor: labels.actor(link.resolution.actorId),
                      time: formatTime(link.resolution.at),
                    })}
                  </span>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
      {link.status === "matched" ? (
        <p className="text-dense text-fg-muted">{t("links.hint.matched")}</p>
      ) : null}
      {shown.some((c) => !isApplicable(c)) ? (
        <p className="text-dense">
          <a
            href={masterHref}
            className="focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
          >
            {t("links.pane.openList")}
          </a>
        </p>
      ) : null}
      {hidden > 0 ? (
        <p className="text-dense text-fg-muted">{t("links.pane.moreHidden", { hidden })}</p>
      ) : null}
      <p role="status" aria-live="polite" className="min-h-5 text-dense text-fg">
        {hint}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-cap text-fg-muted">{t("links.help.line")}</p>
        <Button size="sm" variant="ghost" onClick={onHelp}>
          {t("links.shortcuts.open")}
        </Button>
      </div>
    </section>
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
    ["j / ↓", "links.shortcuts.next"],
    ["k / ↑", "links.shortcuts.previous"],
    ["1–9", "links.shortcuts.pick"],
    ["n", "links.shortcuts.keep"],
    ["Esc", "links.shortcuts.back"],
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t("links.shortcuts.title")}>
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
            checked={on}
            onChange={(e) => onToggle(e.target.checked)}
            className="focus-ring mt-1 h-5 w-5"
          />
          <label htmlFor={toggleId} className="flex flex-col text-dense">
            <span className="text-fg">{t("links.shortcuts.toggle")}</span>
            <span className="text-fg-muted">{t("links.shortcuts.toggleHint")}</span>
          </label>
        </div>
      </DialogContent>
    </Dialog>
  );
}
