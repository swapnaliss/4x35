// Pre-flight (M2-21, docs/design/screens/preflight.md with its "M2-21 additions"): pick a rule pack,
// run pre-flight (POST, a new immutable run each time), follow the chunked job, then read each
// transaction as uploaded (Before) and with the approved master-list addresses applied (After).
// Every result is "checked against <pack>@<version>"; nothing here states what a bank will do.
// Keyboard: j/k and the arrows move between transactions, Enter opens the details, Esc closes them,
// o opens the linked record, 1–4 filter, p focuses the pack, r runs, l opens the links screen, ?
// lists the shortcuts (single keys can be turned off, WCAG 2.1.4).
import { useMutation, useQuery } from "@tanstack/react-query";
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
import { Announce, formatClock, formatNumber, formatTime, useVisible } from "../../app/ui";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Arrow, Group, Row } from "../../components/health/BeforeAfterBand";
import {
  IconExternal,
  IconInfo,
  IconLinkMatched,
  IconPass,
  IconWarning,
} from "../../components/icons";
import { ProgressPanel } from "../../components/ProgressPanel";
import { langOf } from "../../components/review/model";
import { STATUS_ICON, StatusBadge } from "../../components/StatusBadge";
import { Button } from "../../components/ui/Button";
import { Dialog, DialogContent } from "../../components/ui/Dialog";
import { Select } from "../../components/ui/Select";
import { Skeleton } from "../../components/ui/Skeleton";
import { Tooltip } from "../../components/ui/Tooltip";
import { i18n, type MessageKey, useT } from "../../i18n";
import {
  ApiError,
  api,
  type Links,
  type PreflightFinding,
  type PreflightJob,
  type PreflightLinkState,
  type PreflightOverview,
  type PreflightPack,
  type PreflightRun,
  type PreflightTransaction,
} from "../../lib/api";
import { cn } from "../../lib/cn";
import {
  BADGE,
  changedLines,
  FILTERS,
  type Filter,
  LINK_TONE,
  linkCell,
  matches,
  needsReview,
  primaryParty,
  sortTransactions,
  xmlLines,
} from "./model";

const SHORTCUTS_KEY = "4x35.preflight.shortcuts";
const STALL_SECONDS = 30;
const XSD_SHOWN = 50;
const V12 = "pain.001.001.12";

const linkClass =
  "focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7";

function useWide(): boolean {
  // The docked drawer needs the room of a desktop window (1280px and up).
  const query = "(min-width: 1280px)";
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

function readShortcuts(): boolean {
  try {
    return window.localStorage.getItem(SHORTCUTS_KEY) !== "off";
  } catch {
    return true;
  }
}

const problemOf = (e: unknown): unknown => (e instanceof ApiError ? e.problem : e);

/** Puts `node` where `slot` stands in an already translated sentence. */
function withSlots(text: string, slots: Record<string, ReactNode>): ReactNode {
  const keys = Object.keys(slots);
  if (keys.length === 0) return text;
  const parts = text.split(new RegExp(`(${keys.map((k) => k.replace(/\W/g, "\\$&")).join("|")})`));
  return parts.map((p, i) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: parts are positional
    keys.includes(p) ? <span key={i}>{slots[p]}</span> : p,
  );
}

const Mono = ({ children }: { children: ReactNode }) => (
  <code className="font-code whitespace-nowrap">{children}</code>
);

function localDate(iso: string): { text: string; full: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { text: iso, full: iso };
  return {
    text: new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(d),
    full: new Intl.DateTimeFormat(i18n.language, {
      dateStyle: "full",
      timeStyle: "long",
    }).format(d),
  };
}

function formatAmount(amount: string | null, currency: string | null): string {
  if (amount === null) return "";
  const n = Number(amount);
  const decimals = amount.includes(".") ? (amount.split(".")[1]?.length ?? 0) : 0;
  const text = Number.isFinite(n)
    ? new Intl.NumberFormat(i18n.language, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(n)
    : amount;
  return currency ? `${text} ${currency}` : text;
}

const ROLE_KEY: Record<string, MessageKey> = {
  debtor: "links.list.roleDebtor",
  creditor: "links.list.roleCreditor",
  ultimate_debtor: "links.list.roleUltimateDebtor",
  ultimate_creditor: "links.list.roleUltimateCreditor",
  debtor_agent: "preflight.role.debtorAgent",
  creditor_agent: "preflight.role.creditorAgent",
};

const LINK_KEY: Record<PreflightLinkState, MessageKey> = {
  applied: "preflight.linkState.applied",
  not_approved: "preflight.linkState.notApproved",
  not_applied: "preflight.linkState.notApplied",
  ambiguous: "preflight.linkState.ambiguous",
  none: "preflight.linkState.none",
  kept_original: "preflight.linkState.keptOriginal",
  unlinked: "preflight.linkState.unlinked",
};
const LINK_DETAIL_KEY: Record<PreflightLinkState, MessageKey> = {
  applied: "preflight.linkState.appliedDetail",
  not_approved: "preflight.linkState.notApprovedDetail",
  not_applied: "preflight.linkState.notAppliedDetail",
  ambiguous: "preflight.linkState.ambiguousDetail",
  none: "preflight.linkState.noneDetail",
  kept_original: "preflight.linkState.keptOriginalDetail",
  unlinked: "preflight.linkState.unlinkedDetail",
};
const SEVERITY_KEY: Record<PreflightFinding["severity"], MessageKey> = {
  reject: "preflight.severity.reject",
  strip: "preflight.severity.strip",
  warn: "preflight.severity.warn",
};
const FILTER_KEY: Record<Filter, MessageKey> = {
  failing: "preflight.filter.stillFailing",
  fixed: "preflight.filter.fixed",
  review: "preflight.filter.review",
  all: "preflight.filter.all",
};

function useWords() {
  const t = useT();
  return useMemo(() => {
    const role = (r: string) => (ROLE_KEY[r] ? t(ROLE_KEY[r]) : r);
    const status = (s: PreflightTransaction["status"]) => t(`status.${BADGE[s]}.label`);
    const finding = (f: PreflightFinding): string => {
      const values = { ...f.params, element: f.element ?? f.params.element ?? "" };
      return i18n.exists(f.messageKey)
        ? t(f.messageKey as MessageKey, values)
        : t("preflight.finding.fallback", { ruleId: f.ruleId, element: f.element ?? "" });
    };
    return { role, status, finding };
  }, [t]);
}

export interface PreflightProps {
  workspaceId: string;
  batchId: string;
  statusError?: unknown;
  onRetryStatus: () => void;
}

export function Preflight({ workspaceId, batchId, statusError, onRetryStatus }: PreflightProps) {
  const t = useT();
  const visible = useVisible();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const selectId = useId();
  const overview = useQuery({
    queryKey: ["preflight", workspaceId, batchId],
    queryFn: () => api.preflightOverview(workspaceId, batchId),
    retry: false,
    refetchInterval: (q) => {
      if (!visible) return false;
      if (q.state.status === "error") return 30_000;
      return q.state.data?.job?.status === "queued" ? 2_000 : false;
    },
  });
  const data = overview.data;
  const payment = data?.batch.format === "pain001";
  const links = useQuery({
    queryKey: ["links", workspaceId, batchId],
    queryFn: () => api.links(workspaceId, batchId),
    retry: false,
    enabled: payment,
  });
  const job = data?.job ?? null;
  const runId =
    job?.status === "queued" || job?.status === "failed"
      ? null
      : (job?.runId ?? data?.runs[0]?.id ?? null);
  const run = useQuery({
    queryKey: ["preflight-run", workspaceId, runId],
    queryFn: () => api.preflightRun(workspaceId, runId as string),
    enabled: runId !== null,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY, // runs are immutable
  });

  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  useEffect(() => {
    document.title = t("preflight.header.title");
  }, [t]);

  // The polite summary once, when a run this page watched finishes.
  const [announce, setAnnounce] = useState("");
  const watched = useRef<string | null>(null);
  useEffect(() => {
    if (job?.status === "queued") watched.current = job.id;
  }, [job]);
  const shown = run.data?.run ?? null;
  useEffect(() => {
    if (shown && watched.current !== null && shown.summary.jobId === watched.current) {
      watched.current = null;
      setAnnounce(
        t("preflight.success.announce", {
          fixed: formatNumber(shown.summary.fixed),
          remaining: formatNumber(shown.summary.remaining),
        }),
      );
    }
  }, [shown, t]);

  const [packRef, setPackRef] = useState<string | undefined>(undefined);
  const packs = data?.packs ?? [];
  const chosen =
    packs.find((p) => p.ref === packRef) ??
    (packRef === undefined
      ? (packs.find((p) => p.ref === (shown?.pack.ref ?? job?.pack.ref)) ??
        (packs.length === 1 ? packs[0] : undefined))
      : undefined);
  const [note, setNote] = useState("");
  const start = useMutation({
    mutationFn: (p: PreflightPack) =>
      api.startPreflight(workspaceId, batchId, { id: p.id, version: p.version }),
    onSuccess: async (res) => {
      const already = res.job.id === job?.id && job?.status === "queued";
      setNote(already ? t("preflight.actions.alreadyRunning") : "");
      await overview.refetch();
    },
  });
  const focusSelect = useCallback(() => {
    document.getElementById(selectId)?.focus();
  }, [selectId]);
  const runNow = useCallback(() => {
    if (!chosen) {
      focusSelect();
      return;
    }
    if (start.isPending) return;
    start.mutate(chosen);
  }, [chosen, focusSelect, start]);

  const version = data?.batch.messageVersion ?? null;
  const v12 = version === V12;
  const running = job?.status === "queued";
  const linksHref = `/w/${workspaceId}/batches/${batchId}/links`;
  const linkData = links.data;
  const showLinksAction = !!linkData && (linkData.run === null || linkData.counts.open > 0);

  // Page shortcuts (not in inputs): p, r, l, x and ?. The grid adds its own.
  const [shortcuts, setShortcuts] = useState(readShortcuts);
  const [helpOpen, setHelpOpen] = useState(false);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, select, [role='combobox'], [role='listbox'], [role='dialog']",
        )
      )
        return;
      if (!shortcuts || !payment) return;
      if (e.key === "?") {
        e.preventDefault();
        setHelpOpen(true);
      } else if (e.key === "p") {
        e.preventDefault();
        focusSelect();
      } else if (e.key === "r") {
        e.preventDefault();
        runNow();
      } else if (e.key === "l" && showLinksAction) {
        e.preventDefault();
        window.location.assign(linksHref);
      }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, [shortcuts, payment, focusSelect, runNow, showLinksAction, linksHref]);

  const setShortcutsOn = (on: boolean) => {
    setShortcuts(on);
    try {
      window.localStorage.setItem(SHORTCUTS_KEY, on ? "on" : "off");
    } catch {
      // Per-viewer convenience only.
    }
  };

  const heading = (
    <h1
      ref={headingRef}
      tabIndex={-1}
      className="text-headline font-semibold text-fg focus:outline-none"
    >
      {t("preflight.header.title")}
    </h1>
  );

  if (data && !payment) {
    const mt101 = data.batch.format === "mt101";
    return (
      <div className="flex flex-col gap-5">
        <header>{heading}</header>
        {mt101 ? (
          <EmptyState
            icon={<IconInfo />}
            title={t("preflight.empty.mt101Title")}
            body={t("preflight.empty.mt101Body")}
            action={
              <a href={linksHref} className={linkClass}>
                {t("preflight.link.linkAction")}
              </a>
            }
          />
        ) : (
          <EmptyState
            icon={<IconInfo />}
            title={t("preflight.empty.masterListTitle")}
            body={t("preflight.empty.masterListBody")}
            action={
              <a href={`/w/${workspaceId}`} className={linkClass}>
                {t("preflight.empty.uploadPayment")}
              </a>
            }
          />
        )}
      </div>
    );
  }

  const runPack = shown?.pack.ref;
  const runPackSource = packs.find((p) => p.ref === runPack)?.sources[0];
  return (
    <div className="flex flex-col gap-5">
      <Announce message={announce} />
      <header className="flex flex-col gap-2">
        {heading}
        {data ? (
          <p className="text-dense text-fg-muted">
            {withSlots(
              t("preflight.file.facts", {
                file: "§file§",
                version: "§version§",
                count: formatNumber(data.batch.transactions),
              }),
              {
                "§file§": (
                  <span dir="auto" className="break-all">
                    {data.batch.fileName ?? data.batch.id.slice(0, 8)}
                  </span>
                ),
                "§version§": <Mono>{version ?? "—"}</Mono>,
              },
            )}
          </p>
        ) : null}
        {data ? (
          <p className="text-body text-fg">
            {running && job ? (
              withSlots(t("preflight.header.scopeRunning", { packRef: "§pack§" }), {
                "§pack§": <Mono>{job.pack.ref}</Mono>,
              })
            ) : shown ? (
              <>
                {withSlots(
                  t("preflight.header.scope", {
                    pack: "§pack§",
                    date: "§date§",
                  }),
                  {
                    "§pack§": <Mono>{shown.pack.ref}</Mono>,
                    "§date§": runPackSource ? (
                      <time
                        dateTime={runPackSource.retrieved}
                        title={localDate(runPackSource.retrieved).full}
                      >
                        {localDate(runPackSource.retrieved).text}
                      </time>
                    ) : (
                      "—"
                    ),
                  },
                )}{" "}
                <span className="text-fg-muted">
                  {t("preflight.summary.lastRun", { time: formatTime(shown.at) })}
                </span>
              </>
            ) : (
              t("preflight.header.scopeIdle")
            )}
          </p>
        ) : null}
        {v12 ? (
          <p className="inline-flex max-w-prose items-start gap-2 text-dense text-fg-muted">
            <IconInfo className="mt-0.5 shrink-0" aria-hidden="true" />
            {t("preflight.v12.note")}
          </p>
        ) : null}
      </header>
      {statusError ? (
        <ErrorState problem={problemOf(statusError)} onRetry={onRetryStatus} headingLevel={2} />
      ) : null}
      {overview.isPending ? (
        <LoadingRows caption="loading" />
      ) : overview.isError && !data ? (
        <ErrorState
          problem={problemOf(overview.error)}
          onRetry={() => void overview.refetch()}
          retrying={overview.isFetching}
          headingLevel={2}
        />
      ) : data ? (
        <>
          <RunPanel
            selectId={selectId}
            data={data}
            chosen={chosen}
            hasRun={shown !== null || job !== null}
            starting={start.isPending}
            error={start.error}
            note={note}
            onChoose={(ref) => {
              setPackRef(ref);
              setNote("");
            }}
            onRun={runNow}
          />
          {data.batch.signed ? <SignatureNotice /> : null}
          {data.batch.transactions === 0 ? (
            <EmptyState
              icon={<IconInfo />}
              title={t("preflight.empty.noAddressesTitle")}
              body={t("preflight.empty.noAddressesBody")}
            />
          ) : running && job ? (
            <>
              <JobProgress
                job={job}
                file={data.batch.fileName ?? ""}
                updatedAt={overview.dataUpdatedAt}
              />
              <LinkPanel workspaceId={workspaceId} linksHref={linksHref} links={links} />
              <LoadingRows />
            </>
          ) : job?.status === "failed" ? (
            <FailedRun
              job={job}
              version={version ?? ""}
              workspaceId={workspaceId}
              onRun={runNow}
              onFocusPack={focusSelect}
            />
          ) : runId === null ? (
            <>
              <EmptyState
                icon={<IconLinkMatched />}
                title={t("preflight.idle.title")}
                {...(packs.length > 0 ? { body: t("preflight.idle.body") } : {})}
              />
              <LinkPanel workspaceId={workspaceId} linksHref={linksHref} links={links} />
            </>
          ) : run.isPending ? (
            <LoadingRows />
          ) : run.isError || !shown ? (
            <ErrorState
              problem={problemOf(run.error)}
              onRetry={() => void run.refetch()}
              retrying={run.isFetching}
              headingLevel={2}
            />
          ) : (
            <Results
              workspaceId={workspaceId}
              run={shown}
              version={version ?? ""}
              linksHref={linksHref}
              links={links}
              shortcuts={shortcuts}
              onHelp={() => setHelpOpen(true)}
            />
          )}
        </>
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

function LoadingRows({ caption = "checking" }: { caption?: "checking" | "loading" }) {
  const t = useT();
  const label =
    caption === "loading" ? t("preflight.progress.loading") : t("preflight.progress.checking");
  // A skeleton always carries a visible label (design README; M3-10).
  return (
    <section aria-busy="true" aria-label={label} className="flex flex-col gap-2">
      <p className="text-dense text-fg-muted">{label}</p>
      {Array.from({ length: 10 }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders
        <Skeleton key={i} variant="row" />
      ))}
    </section>
  );
}

function RunPanel({
  selectId,
  data,
  chosen,
  hasRun,
  starting,
  error,
  note,
  onChoose,
  onRun,
}: {
  selectId: string;
  data: PreflightOverview;
  chosen: PreflightPack | undefined;
  hasRun: boolean;
  starting: boolean;
  error: unknown;
  note: string;
  onChoose: (ref: string) => void;
  onRun: () => void;
}) {
  const t = useT();
  const version = data.batch.messageVersion ?? "";
  const none = data.packs.length === 0;
  const source = chosen?.sources[0];
  const date = source ? localDate(source.retrieved) : undefined;
  const label = starting
    ? t("preflight.actions.starting")
    : hasRun
      ? t("preflight.actions.runAgain")
      : t("preflight.actions.run");
  const blocked = none
    ? t("preflight.pack.none", { version })
    : chosen
      ? undefined
      : t("preflight.actions.runNeedsPack");
  const button = (
    <Button
      variant={hasRun ? "secondary" : "primary"}
      loading={starting}
      aria-disabled={blocked !== undefined || starting || undefined}
      onClick={onRun}
      className={cn("w-full md:w-auto", blocked !== undefined && "opacity-60")}
    >
      {label}
    </Button>
  );
  return (
    <section
      aria-label={t("preflight.pack.label")}
      className="flex flex-col gap-3 rounded-panel border border-line bg-panel p-4"
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:gap-4">
        <div className="flex min-w-0 flex-col gap-2 md:flex-1 xl:max-w-[360px] xl:flex-none">
          <Select
            id={selectId}
            label={t("preflight.pack.label")}
            placeholder={t("preflight.pack.placeholder")}
            hint={
              none ? t("preflight.pack.none", { version }) : t("preflight.pack.hint", { version })
            }
            disabled={none}
            options={data.packs.map((p) => {
              const s = p.sources[0];
              return {
                value: p.ref,
                label: t("preflight.pack.option", { title: p.title }),
                description: t("preflight.pack.optionDetail", {
                  packRef: p.ref,
                  sourceTitle: s?.title ?? "",
                  date: s ? localDate(s.retrieved).text : "",
                }),
              };
            })}
            {...(chosen ? { value: chosen.ref } : {})}
            onValueChange={onChoose}
          />
          {source && date ? (
            <p className="text-dense text-fg-muted">
              {withSlots(t("preflight.pack.source", { sourceTitle: "§src§", date: "§date§" }), {
                "§src§": (
                  <a
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="focus-ring rounded-control text-accent underline"
                  >
                    {source.title}
                    <IconExternal aria-hidden="true" className="ml-1 inline align-text-bottom" />
                    <span className="sr-only">{t("preflight.pack.newTab")}</span>
                  </a>
                ),
                "§date§": (
                  <time dateTime={source.retrieved} title={date.full}>
                    {date.text}
                  </time>
                ),
              })}
            </p>
          ) : null}
        </div>
        <div className="md:pt-6">
          {blocked !== undefined ? <Tooltip content={blocked}>{button}</Tooltip> : button}
        </div>
      </div>
      {note ? (
        <p role="status" className="text-dense text-fg">
          {note}
        </p>
      ) : (
        <span role="status" className="sr-only" />
      )}
      {error ? <ErrorState problem={problemOf(error)} assertive headingLevel={3} /> : null}
    </section>
  );
}

function SignatureNotice() {
  const t = useT();
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex items-start gap-2 rounded-panel border border-st-warning-line bg-st-warning-bg p-4 text-dense text-fg"
    >
      <IconWarning aria-hidden="true" className="mt-0.5 shrink-0 text-st-warning" />
      <p>
        <strong id={id} className="font-semibold">
          {t("preflight.signature.title")}
        </strong>{" "}
        {t("preflight.signature.body")}
      </p>
    </section>
  );
}

function JobProgress({
  job,
  file,
  updatedAt,
}: {
  job: PreflightJob;
  file: string;
  updatedAt: number;
}) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, []);
  // Stalled: no change in the done count for 30 s.
  const last = useRef({ done: job.transactionsDone, at: Date.now() });
  if (last.current.done !== job.transactionsDone) {
    last.current = { done: job.transactionsDone, at: Date.now() };
  }
  const quiet = Math.floor(
    (now - Math.max(last.current.at, new Date(job.createdAt).getTime())) / 1000,
  );
  const stalled = quiet >= STALL_SECONDS;
  const stepName =
    job.transactionsDone === 0 ? t("preflight.progress.queued") : t("preflight.progress.running");
  return (
    <div className="flex flex-col gap-1">
      <ProgressPanel
        label={t("preflight.progress.title", { file, pack: job.pack.ref })}
        step={{ current: 1, steps: 1, name: stepName }}
        unnumbered
        counter={t("preflight.progress.count", {
          done: formatNumber(job.transactionsDone),
          total: formatNumber(job.transactions),
        })}
        done={job.transactionsDone}
        total={job.transactions}
        state={stalled ? "stalled" : "running"}
        stalledSeconds={quiet}
        updated={formatClock(new Date(updatedAt || Date.now()))}
        headingLevel={2}
      />
    </div>
  );
}

function FailedRun({
  job,
  version,
  workspaceId,
  onRun,
  onFocusPack,
}: {
  job: PreflightJob;
  version: string;
  workspaceId: string;
  onRun: () => void;
  onFocusPack: () => void;
}) {
  const t = useT();
  const when = t("preflight.summary.lastRun", {
    time: formatTime(job.finishedAt ?? job.createdAt),
  });
  if (job.failureReason === "preflight.file_unreadable") {
    return (
      <div className="flex flex-col gap-3">
        <ErrorState
          problem={{
            title: t("preflight.error.unreadableTitle"),
            detail: t("preflight.error.unreadableBody"),
            instance: job.id,
          }}
          lead={when}
          headingLevel={2}
        />
        <div className="flex flex-wrap gap-3">
          <a href={`/w/${workspaceId}`} className={linkClass}>
            {t("preflight.empty.uploadPayment")}
          </a>
          <Button variant="secondary" onClick={onRun}>
            {t("preflight.actions.runAgain")}
          </Button>
        </div>
      </div>
    );
  }
  if (job.failureReason === "preflight.version_not_in_pack") {
    return (
      <div className="flex flex-col gap-3">
        <ErrorState
          problem={{
            title: t("preflight.error.versionTitle"),
            detail: t("preflight.error.versionBody", { packRef: job.pack.ref, version }),
            instance: job.id,
          }}
          lead={when}
          headingLevel={2}
        />
        <div>
          <Button variant="secondary" onClick={onFocusPack}>
            {t("preflight.pack.placeholder")}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <ErrorState
      problem={{
        title: t("preflight.error.otherTitle"),
        detail: t("preflight.error.otherBody", { reason: job.failureReason ?? "" }),
        instance: job.id,
      }}
      lead={when}
      onRetry={onRun}
      headingLevel={2}
    />
  );
}

function LinkPanel({
  workspaceId,
  linksHref,
  links,
  run,
}: {
  workspaceId: string;
  linksHref: string;
  links: { data?: Links | undefined; isPending: boolean; isError: boolean };
  run?: PreflightRun;
}) {
  const t = useT();
  const id = useId();
  const data = links.data;
  const masterBatchId = data?.run?.masterBatchId ?? run?.summary.links.masterBatchId ?? null;
  const notApproved = run
    ? new Set(
        run.results.transactions.flatMap((tx) =>
          tx.parties.filter((p) => p.link === "not_approved").map((p) => p.partyId),
        ),
      ).size
    : (data?.counts.notApplied ?? 0);
  const toResolve = data ? data.counts.open : 0;
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-2 rounded-panel border border-line bg-panel p-4"
    >
      <h2 id={id} className="text-body font-semibold text-fg">
        {t("preflight.link.title")}
      </h2>
      {links.isPending ? (
        <Skeleton variant="row" />
      ) : !data || data.run === null ? (
        <>
          <p className="text-dense font-medium text-fg">{t("preflight.link.noRunTitle")}</p>
          <p className="max-w-prose text-dense text-fg-muted">{t("preflight.link.noRunBody")}</p>
          <div>
            <a
              href={linksHref}
              className="focus-ring inline-flex min-h-target items-center rounded-control border border-line-strong bg-panel px-4 text-body font-medium text-fg hover:bg-row-hover lg:min-h-9"
            >
              {t("preflight.link.linkAction")}
            </a>
          </div>
        </>
      ) : (
        <>
          <p className="text-dense text-fg tabular">
            {t("preflight.link.summary", {
              matched: formatNumber(data.counts.matched),
              ambiguous: formatNumber(data.counts.ambiguous),
              none: formatNumber(data.counts.none),
            })}
          </p>
          <p className="text-dense text-fg-muted">{t("preflight.link.onlyApproved")}</p>
          {toResolve > 0 || notApproved > 0 ? (
            <ul className="flex flex-col gap-1">
              {toResolve > 0 ? (
                <li>
                  <a href={linksHref} className={linkClass}>
                    {t("preflight.link.resolveLinks", { count: formatNumber(toResolve) })}
                  </a>
                </li>
              ) : null}
              {notApproved > 0 && masterBatchId ? (
                <li>
                  <a
                    href={`/w/${workspaceId}/batches/${masterBatchId}/review`}
                    className={linkClass}
                  >
                    {t("preflight.link.reviewRecords", { count: formatNumber(notApproved) })}
                  </a>
                </li>
              ) : null}
            </ul>
          ) : null}
          {toResolve > 0 || notApproved > 0 ? (
            <p className="text-dense text-fg-muted">{t("preflight.link.rerunHint")}</p>
          ) : null}
        </>
      )}
    </section>
  );
}

function Summary({ run, version }: { run: PreflightRun; version: string }) {
  const t = useT();
  const s = run.summary;
  const review = run.results.transactions.filter(needsReview).length;
  const total = s.transactions;
  const pack = run.pack.ref;
  const allPass = s.after.red === 0;
  const xsdFindings = run.results.xsd.findings.filter((f) => f.code !== "xsd.unavailable");
  const xsd: { status: "pass" | "fail" | "empty"; text: string } = !s.afterBuilt
    ? { status: "empty", text: t("preflight.xsd.notRun") }
    : !s.xsd.checked
      ? { status: "empty", text: t("preflight.xsd.unavailable") }
      : s.xsd.valid
        ? { status: "pass", text: t("preflight.xsd.passed", { version }) }
        : {
            status: "fail",
            text: t("preflight.xsd.failed", { count: formatNumber(xsdFindings.length) }),
          };
  const id = useId();
  const [open, setOpen] = useState(false);
  const totalLabel = t("preflight.progress.count", {
    done: formatNumber(total),
    total: formatNumber(total),
  });
  const amber = t("preflight.summary.amberHelp");
  const counts = (c: { red: number; amber: number; green: number }) => (
    <>
      <Row badge={<StatusBadge status="pass" />}>
        <span className="tabular">{formatNumber(c.green)}</span>
      </Row>
      <Row badge={<StatusBadge status="warning" />}>
        <span className="tabular">{formatNumber(c.amber)}</span>
      </Row>
      <Row badge={<StatusBadge status="fail" />}>
        <span className="tabular">{formatNumber(c.red)}</span>
      </Row>
    </>
  );
  const colours: [string, string, string] = [
    "bg-st-pass-line",
    "bg-st-fail-line",
    "bg-st-warning-line",
  ];
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3">
      <h2 id={id} className="text-title font-semibold text-fg" data-testid="preflight-change">
        {allPass
          ? withSlots(
              t("preflight.summary.allPass", { total: formatNumber(total), pack: "§pack§" }),
              { "§pack§": <Mono>{pack}</Mono> },
            )
          : t("preflight.summary.change", { fixed: formatNumber(s.fixed) })}
      </h2>
      {allPass ? null : (
        <p className="text-body text-fg" data-testid="preflight-remaining">
          {t("preflight.summary.remaining", { remaining: formatNumber(s.remaining) })}
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-[1fr_auto_1fr]">
        <Group
          title={t("preflight.summary.before")}
          caption={withSlots(t("rules.checked_against", { pack: "§p§", version: "§v§" }), {
            "§p§": <Mono>{run.pack.id}</Mono>,
            "§v§": <Mono>{run.pack.version}</Mono>,
          })}
          total={total}
          totalLabel={totalLabel}
          bar={[s.before.green, s.before.red, s.before.amber]}
          barColours={colours}
        >
          {counts(s.before)}
        </Group>
        <Arrow />
        <Group
          title={t("preflight.summary.after")}
          caption={t("preflight.link.onlyApproved")}
          total={total}
          totalLabel={totalLabel}
          bar={[s.after.green, s.after.red, s.after.amber]}
          barColours={colours}
          footer={
            <div className="flex flex-col gap-2" data-testid="preflight-xsd">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={xsd.status} size="sm" />
                <span className="text-dense text-fg">{xsd.text}</span>
              </div>
              {xsd.status === "fail" && xsdFindings.length > 0 ? (
                <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
                  <summary className="focus-ring block min-h-target cursor-pointer rounded-chip py-3 text-dense text-fg underline lg:min-h-6 lg:py-0">
                    {open ? t("preflight.xsd.hide") : t("preflight.xsd.show")}
                  </summary>
                  <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5">
                    {xsdFindings.slice(0, XSD_SHOWN).map((f, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: messages may repeat; order is the key
                      <li key={i} dir="ltr" className="font-code text-cap break-words text-fg">
                        {f.detail ?? f.code}
                      </li>
                    ))}
                  </ol>
                  {xsdFindings.length > XSD_SHOWN ? (
                    <p className="mt-1 text-dense text-fg-muted">
                      {t("preflight.xsd.more", {
                        count: formatNumber(xsdFindings.length - XSD_SHOWN),
                      })}
                    </p>
                  ) : null}
                </details>
              ) : null}
            </div>
          }
        >
          {counts(s.after)}
          <Row badge={<StatusBadge status="review" />}>
            <span className="tabular">{formatNumber(review)}</span>
          </Row>
        </Group>
      </div>
      <p className="text-dense text-fg-muted">{amber}</p>
    </section>
  );
}

function Results({
  workspaceId,
  run,
  version,
  linksHref,
  links,
  shortcuts,
  onHelp,
}: {
  workspaceId: string;
  run: PreflightRun;
  version: string;
  linksHref: string;
  links: { data?: Links | undefined; isPending: boolean; isError: boolean };
  shortcuts: boolean;
  onHelp: () => void;
}) {
  const t = useT();
  const wide = useWide();
  const words = useWords();
  const [filter, setFilter] = useState<Filter>("all");
  const ordered = useMemo(
    () => sortTransactions(run.results.transactions),
    [run.results.transactions],
  );
  const rows = useMemo(() => ordered.filter((tx) => matches(tx, filter)), [ordered, filter]);
  const counts = useMemo(
    () =>
      Object.fromEntries(
        FILTERS.map((f) => [f, ordered.filter((tx) => matches(tx, f)).length]),
      ) as Record<Filter, number>,
    [ordered],
  );
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const selected = rows.find((tx) => tx.txId === selectedId) ?? rows[0];
  const [sheetOpen, setSheetOpen] = useState(false);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const drawerRef = useRef<HTMLHeadingElement>(null);
  const gridId = useId();
  const masterBatchId = links.data?.run?.masterBatchId ?? run.summary.links.masterBatchId;
  const recordHref = (recordId: string | null) =>
    recordId && masterBatchId
      ? `/w/${workspaceId}/batches/${masterBatchId}/records/${recordId}`
      : null;

  const focusRow = useCallback((id: string) => {
    const el = rowRefs.current.get(id);
    if (el) {
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "nearest" });
    }
  }, []);
  const select = (tx: PreflightTransaction | undefined) => {
    if (!tx) return;
    setSelectedId(tx.txId);
    focusRow(tx.txId);
  };
  const move = (delta: number) => {
    if (rows.length === 0) return;
    const i = Math.max(
      0,
      rows.findIndex((tx) => tx.txId === selected?.txId),
    );
    select(rows[Math.min(rows.length - 1, Math.max(0, i + delta))]);
  };
  const openDetails = () => {
    if (!selected) return;
    if (wide) window.setTimeout(() => drawerRef.current?.focus(), 0);
    else setSheetOpen(true);
  };
  const openRecord = () => {
    const p = selected?.parties.find((x) => x.masterRecordId !== null);
    const href = recordHref(p?.masterRecordId ?? null);
    if (href) window.location.assign(href);
  };
  const changeFilter = (f: Filter) => {
    setFilter(f);
    setSelectedId(undefined);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, select, [role='combobox'], [role='tablist']")) return;
    const inGrid = target.closest("[role='grid']") !== null;
    if ((e.key === "j" && shortcuts) || (e.key === "ArrowDown" && inGrid)) {
      e.preventDefault();
      move(1);
    } else if ((e.key === "k" && shortcuts) || (e.key === "ArrowUp" && inGrid)) {
      e.preventDefault();
      move(-1);
    } else if ((e.key === "Home" || e.key === "End") && inGrid) {
      e.preventDefault();
      select(e.key === "Home" ? rows[0] : rows[rows.length - 1]);
    } else if (e.key === "Enter" && inGrid) {
      e.preventDefault();
      openDetails();
    } else if (e.key === "Escape" && !inGrid && selected) {
      e.preventDefault();
      focusRow(selected.txId);
    } else if (e.key === "o" && shortcuts) {
      e.preventDefault();
      openRecord();
    } else if (shortcuts && /^[1-4]$/.test(e.key)) {
      e.preventDefault();
      changeFilter(FILTERS[Number(e.key) - 1] as Filter);
    }
  };

  // The batch's export screen, a sibling of its links screen (M2-22).
  const exportHref = linksHref.replace(/\/links$/, "/export");

  return (
    <div className="flex flex-col gap-5">
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Summary run={run} version={version} />
        <LinkPanel workspaceId={workspaceId} linksHref={linksHref} links={links} run={run} />
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: shortcut scope for the grid and the drawer (preflight.md "Keyboard map"). */}
      <div onKeyDown={onKeyDown} className="flex flex-col gap-3">
        <FilterTabs filter={filter} counts={counts} onChange={changeFilter} />
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_440px]">
          <section aria-labelledby={gridId} className="flex min-w-0 flex-col gap-2">
            <h2 id={gridId} className="sr-only">
              {t("preflight.grid.label", { total: formatNumber(rows.length) })}
            </h2>
            {rows.length === 0 ? (
              <EmptyState
                headingLevel={3}
                icon={<IconPass />}
                title={t("components.emptyState.defaultTitle")}
                action={
                  <Button variant="secondary" onClick={() => changeFilter("all")}>
                    {t("preflight.filter.all")}
                  </Button>
                }
              />
            ) : (
              <div className="rounded-panel border border-line bg-panel">
                <div
                  aria-hidden="true"
                  className="hidden border-b border-line px-3 py-2 text-cap font-semibold text-fg-muted md:grid md:grid-cols-[6.5rem_9.5rem_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.2fr)] md:gap-3"
                >
                  <span>{t("preflight.grid.before")}</span>
                  <span>{t("preflight.grid.after")}</span>
                  <span>{t("preflight.grid.endToEndId")}</span>
                  <span>{t("preflight.grid.party")}</span>
                  <span>{t("preflight.grid.findings")}</span>
                </div>
                {/* biome-ignore lint/a11y/useSemanticElements: a one-column ARIA grid of rows that reflow into cards at 375 (preflight.md "Accessibility"). */}
                <div
                  role="grid"
                  aria-label={t("preflight.grid.label", { total: formatNumber(rows.length) })}
                  aria-rowcount={rows.length}
                  className="md:max-h-[70vh] md:overflow-y-auto"
                >
                  {rows.map((tx, i) => (
                    <TxRow
                      key={tx.txId}
                      tx={tx}
                      run={run}
                      index={i}
                      total={rows.length}
                      selected={tx.txId === selected?.txId}
                      words={words}
                      refCb={(el) => {
                        if (el) rowRefs.current.set(tx.txId, el);
                        else rowRefs.current.delete(tx.txId);
                      }}
                      onActivate={() => {
                        setSelectedId(tx.txId);
                        if (!wide) setSheetOpen(true);
                      }}
                    />
                  ))}
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-cap text-fg-muted">{t("preflight.help.line")}</p>
              <Button size="sm" variant="ghost" onClick={onHelp}>
                {t("preflight.shortcuts.open")}
              </Button>
            </div>
          </section>
          {wide && selected ? (
            <aside
              aria-label={t("preflight.drawer.title", { endToEndId: selected.endToEndId ?? "" })}
              className="flex min-w-0 flex-col gap-3 self-start rounded-panel border border-line bg-panel p-4 xl:sticky xl:top-4"
            >
              <TxDetail
                tx={selected}
                run={run}
                words={words}
                headingRef={drawerRef}
                linksHref={linksHref}
                reviewHref={
                  masterBatchId ? `/w/${workspaceId}/batches/${masterBatchId}/review` : null
                }
                recordHref={recordHref}
                heading
              />
            </aside>
          ) : null}
        </div>
      </div>
      {!wide && selected ? (
        <Dialog
          open={sheetOpen}
          onOpenChange={(o) => {
            setSheetOpen(o);
            if (!o) window.setTimeout(() => focusRow(selected.txId), 0);
          }}
        >
          <DialogContent
            title={t("preflight.drawer.title", { endToEndId: selected.endToEndId ?? "" })}
          >
            <TxDetail
              tx={selected}
              run={run}
              words={words}
              linksHref={linksHref}
              reviewHref={
                masterBatchId ? `/w/${workspaceId}/batches/${masterBatchId}/review` : null
              }
              recordHref={recordHref}
            />
          </DialogContent>
        </Dialog>
      ) : null}
      <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
        {/* M2-22: the export screen exists; it explains a read-only .12 file itself. */}
        <a
          href={exportHref}
          className="focus-ring inline-flex min-h-target w-full items-center justify-center rounded-control bg-accent px-4 font-semibold text-on-accent hover:bg-accent-hover md:w-auto"
          data-testid="preflight-export"
        >
          {t("preflight.actions.export")}
        </a>
      </div>
    </div>
  );
}

function FilterTabs({
  filter,
  counts,
  onChange,
}: {
  filter: Filter;
  counts: Record<Filter, number>;
  onChange: (f: Filter) => void;
}) {
  const t = useT();
  const refs = useRef(new Map<Filter, HTMLButtonElement>());
  const go = (f: Filter) => {
    onChange(f);
    refs.current.get(f)?.focus();
  };
  return (
    <div role="tablist" aria-label={t("preflight.filter.label")} className="flex flex-wrap gap-2">
      {FILTERS.map((f, i) => (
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
          {t(FILTER_KEY[f])} <span className="tabular">({formatNumber(counts[f])})</span>
        </button>
      ))}
    </div>
  );
}

function LinkTag({ state, more }: { state: PreflightLinkState; more: number }) {
  const t = useT();
  const Icon = STATUS_ICON[LINK_TONE[state]];
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-dense text-fg">
      <Icon aria-hidden="true" className="text-fg-muted" />
      {t(LINK_KEY[state])}
      {more > 0 ? (
        <span className="text-fg-muted">{t("preflight.linkState.more", { count: more })}</span>
      ) : null}
    </span>
  );
}

function TxRow({
  tx,
  run,
  index,
  total,
  selected,
  words,
  refCb,
  onActivate,
}: {
  tx: PreflightTransaction;
  run: PreflightRun;
  index: number;
  total: number;
  selected: boolean;
  words: ReturnType<typeof useWords>;
  refCb: (el: HTMLDivElement | null) => void;
  onActivate: () => void;
}) {
  const t = useT();
  const partyId = primaryParty(tx);
  const party = partyId ? run.results.parties[partyId] : undefined;
  const { state, more } = linkCell(tx);
  const review = needsReview(tx);
  const amount = formatAmount(tx.amount, tx.currency);
  const top = tx.after.find((f) => f.severity === "reject") ?? tx.after[0];
  const keptBecauseNotApproved =
    tx.status === tx.beforeStatus && tx.parties.some((p) => p.link === "not_approved");
  const linkText = tx.parties
    .map((p) =>
      t("preflight.linkState.partyLabel", { role: words.role(p.role), state: t(LINK_KEY[p.link]) }),
    )
    .join(", ");
  const label = t("preflight.grid.rowLabel", {
    index: index + 1,
    total,
    endToEndId: tx.endToEndId ?? "",
    before: words.status(tx.beforeStatus),
    after: review
      ? `${words.status(tx.status)}, ${t("status.review.label")}`
      : words.status(tx.status),
    party: party?.name ?? "",
    amount,
    link: linkText,
  });
  const after = (
    <span className="inline-flex flex-wrap items-center gap-1">
      <StatusBadge status={BADGE[tx.status]} size="sm" />
      {review ? <StatusBadge status="review" size="sm" /> : null}
    </span>
  );
  const findings = (
    <span className="flex min-w-0 flex-col text-dense">
      <span className="tabular text-fg">{formatNumber(tx.after.length)}</span>
      {top ? <span className="truncate text-cap text-fg-muted">{words.finding(top)}</span> : null}
    </span>
  );
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of the one-column ARIA grid (preflight.md).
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
        ref={refCb}
        tabIndex={selected ? 0 : -1}
        data-testid="tx-row"
        data-status-before={BADGE[tx.beforeStatus]}
        data-status-after={BADGE[tx.status]}
        onClick={onActivate}
        onKeyDown={(e) => {
          if (e.key === " ") {
            e.preventDefault();
            onActivate();
          }
        }}
        className={cn(
          "focus-ring flex cursor-pointer flex-col gap-1 border-l-[3px] px-3 py-2 focus-visible:[outline-offset:-3px] md:min-h-target lg:min-h-row",
          tx.status === "red" ? "border-l-st-fail-line" : "border-l-transparent",
          selected ? "bg-row-selected" : "hover:bg-row-hover",
        )}
      >
        {/* The row's name is one sentence (preflight.grid.rowLabel); the visual layouts below are
            hidden from assistive technology so the name and the visible text never disagree. */}
        <span className="sr-only">{label}</span>
        {/* 375: a card. */}
        <div aria-hidden="true" className="flex flex-col gap-1 md:hidden">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-code text-dense text-fg">{tx.endToEndId}</span>
            <span
              dir="auto"
              lang={langOf(party?.country ?? null, party?.name ?? "")}
              className="text-dense font-medium [overflow-wrap:anywhere] text-fg"
            >
              {party?.name}
            </span>
          </div>
          <span className="tabular text-dense text-fg">{amount}</span>
          <div className="flex flex-wrap items-center gap-1">
            <StatusBadge status={BADGE[tx.beforeStatus]} size="sm" />
            <span aria-hidden="true" className="text-fg-muted">
              →
            </span>
            {after}
          </div>
          <LinkTag state={state} more={more} />
          {keptBecauseNotApproved ? (
            <span className="text-cap text-fg-muted">{t("preflight.grid.notApprovedYet")}</span>
          ) : null}
        </div>
        {/* 768 and up: Before, After, end-to-end id, party, findings; then amount, country, link. */}
        <div
          aria-hidden="true"
          className="hidden md:grid md:grid-cols-[6.5rem_9.5rem_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.2fr)] md:items-start md:gap-3"
        >
          <span className="justify-self-start">
            <StatusBadge status={BADGE[tx.beforeStatus]} size="sm" />
          </span>
          <span className="flex flex-col gap-1">
            {after}
            {keptBecauseNotApproved ? (
              <span className="text-cap text-fg-muted">{t("preflight.grid.notApprovedYet")}</span>
            ) : null}
          </span>
          <span className="min-w-0 font-code text-dense [overflow-wrap:anywhere] text-fg">
            {tx.endToEndId}
          </span>
          <span
            dir="auto"
            lang={langOf(party?.country ?? null, party?.name ?? "")}
            className="min-w-0 text-dense font-medium [overflow-wrap:anywhere] text-fg"
          >
            {party?.name}
          </span>
          {findings}
        </div>
        <div
          aria-hidden="true"
          className="hidden flex-wrap items-center gap-x-4 gap-y-1 text-dense text-fg-muted md:flex md:pl-[calc(16rem+1.5rem)]"
        >
          <span className="tabular text-fg">{amount}</span>
          {party?.country ? <span className="font-code">{party.country}</span> : null}
          <LinkTag state={state} more={more} />
        </div>
      </div>
    </div>
  );
}

function XmlBlock({
  lines,
  changed,
  label,
}: {
  lines: string[];
  changed: boolean[];
  label: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <h4 className="text-cap font-semibold text-fg-muted">{label}</h4>
      <pre
        dir="ltr"
        className="overflow-x-auto whitespace-pre-wrap break-all rounded-control border border-line bg-panel-raised p-2 font-code text-cap text-fg"
      >
        {lines.map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: XML lines may repeat; order is the key
          <span key={i} className="block">
            {changed[i] ? (
              <span className="bg-span-highlight underline decoration-2 underline-offset-2">
                {l}
              </span>
            ) : (
              l
            )}
          </span>
        ))}
      </pre>
    </div>
  );
}

function FindingList({
  title,
  findings,
  words,
}: {
  title: string;
  findings: PreflightFinding[];
  words: ReturnType<typeof useWords>;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-dense font-semibold text-fg">{title}</h4>
      {findings.length === 0 ? (
        <p className="text-dense text-fg-muted">{t("preflight.drawer.noFindings")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {findings.map((f, i) => {
            const status = f.severity === "reject" ? "fail" : "warning";
            const Icon = STATUS_ICON[status];
            const message = words.finding(f);
            const severity = t(SEVERITY_KEY[f.severity]);
            return (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: a rule can fire twice on one party
                key={i}
                aria-label={t("preflight.finding.label", {
                  severity,
                  ruleId: f.ruleId,
                  element: f.element ?? "",
                  message,
                })}
                className="flex flex-col gap-0.5 text-dense"
              >
                <span className="flex flex-wrap items-center gap-1">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 font-medium",
                      status === "fail" ? "text-st-fail" : "text-st-warning",
                    )}
                  >
                    <Icon aria-hidden="true" />
                    {severity}
                  </span>
                  <span className="text-fg-muted">·</span>
                  <code className="font-code text-cap text-fg">{f.ruleId}</code>
                  {f.element ? (
                    <>
                      <span className="text-fg-muted">·</span>
                      <code className="font-code text-cap text-fg">{f.element}</code>
                    </>
                  ) : null}
                </span>
                {f.source === "placement" ? (
                  <span className="text-cap text-fg-muted">
                    {t("preflight.finding.notApplied")}
                  </span>
                ) : null}
                <span className="text-fg">{message}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function TxDetail({
  tx,
  run,
  words,
  headingRef,
  linksHref,
  reviewHref,
  recordHref,
  heading,
}: {
  tx: PreflightTransaction;
  run: PreflightRun;
  words: ReturnType<typeof useWords>;
  headingRef?: React.RefObject<HTMLHeadingElement | null>;
  linksHref: string;
  reviewHref: string | null;
  recordHref: (id: string | null) => string | null;
  heading?: boolean;
}) {
  const t = useT();
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {heading ? (
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-lead font-semibold text-fg focus:outline-none"
        >
          {t("preflight.drawer.title", { endToEndId: tx.endToEndId ?? "" })}
        </h2>
      ) : null}
      <div className="flex flex-wrap items-center gap-1">
        <StatusBadge status={BADGE[tx.beforeStatus]} size="sm" />
        <span aria-hidden="true" className="text-fg-muted">
          →
        </span>
        <StatusBadge status={BADGE[tx.status]} size="sm" />
        {needsReview(tx) ? <StatusBadge status="review" size="sm" /> : null}
      </div>
      {tx.parties.map((p) => {
        const party = run.results.parties[p.partyId];
        const before = xmlLines(party?.beforeXml ?? "");
        const after = party?.afterXml ? xmlLines(party.afterXml) : null;
        const marks = after ? changedLines(before, after) : null;
        const href = recordHref(p.masterRecordId);
        const action =
          p.link === "applied" || p.link === "not_applied"
            ? href
              ? { href, label: t("preflight.drawer.openRecord") }
              : null
            : p.link === "not_approved"
              ? reviewHref
                ? { href: reviewHref, label: t("preflight.link.resolve") }
                : null
              : p.link === "ambiguous" || p.link === "none"
                ? { href: linksHref, label: t("preflight.linkState.resolveLinks") }
                : null;
        const mine = (fs: PreflightFinding[]) => fs.filter((f) => f.partyId === p.partyId);
        return (
          <section key={p.partyId} className="flex flex-col gap-2 border-t border-line pt-3">
            <h3 className="text-body font-semibold text-fg">
              {words.role(p.role)}
              {party?.name ? (
                <>
                  {": "}
                  <span dir="auto">{party.name}</span>
                </>
              ) : null}
            </h3>
            <LinkTag state={p.link} more={0} />
            <p className="text-dense text-fg">{t(LINK_DETAIL_KEY[p.link])}</p>
            {action ? (
              <div>
                <a href={action.href} className={linkClass}>
                  {action.label}
                </a>
              </div>
            ) : null}
            <div className="grid grid-cols-1 gap-2">
              <XmlBlock
                lines={before}
                changed={marks ? marks.before : before.map(() => false)}
                label={t("preflight.drawer.before")}
              />
              {after && marks ? (
                <>
                  <XmlBlock
                    lines={after}
                    changed={marks.after}
                    label={t("preflight.drawer.after")}
                  />
                  <p className="text-cap text-fg-muted">{t("preflight.drawer.onlyRange")}</p>
                </>
              ) : null}
            </div>
            <h4 className="sr-only">
              {withSlots(t("preflight.drawer.findings", { pack: "§pack§" }), {
                "§pack§": run.pack.ref,
              })}
            </h4>
            <FindingList
              title={t("preflight.drawer.findingsBefore")}
              findings={mine(tx.before)}
              words={words}
            />
            <FindingList
              title={t("preflight.drawer.findingsAfter")}
              findings={mine(tx.after)}
              words={words}
            />
          </section>
        );
      })}
    </div>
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
    ["j / ↓", "preflight.shortcuts.next"],
    ["k / ↑", "preflight.shortcuts.previous"],
    ["Home / End", "preflight.shortcuts.firstLast"],
    ["Enter", "preflight.shortcuts.enter"],
    ["Esc", "preflight.shortcuts.close"],
    ["o", "preflight.shortcuts.record"],
    ["1–4", "preflight.shortcuts.filters"],
    ["p", "preflight.shortcuts.pack"],
    ["r", "preflight.shortcuts.run"],
    ["l", "preflight.shortcuts.links"],
    ["?", "preflight.shortcuts.open"],
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t("appShell.shortcuts.title")}>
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
