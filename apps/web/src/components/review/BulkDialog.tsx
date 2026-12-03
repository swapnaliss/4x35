// Bulk approve (M2-18, docs/design/screens/review-queue.md "Bulk approve"): a confirmation with the
// count, the selected rows that are not auto-approvable (excluded, not sent) and "Checked against
// <pack>@<version>"; then `POST …/bulk-approve` in chunks of at most 1,000, one request at a time,
// with progress; then the API's per-item results in the same dialog. Conflicts are listed by name
// with "Refresh these records". A chunk that fails as a whole stops the run; the rest can be retried.
import { useRef, useState } from "react";
import { formatNumber, WithCode } from "../../app/ui";
import { useT } from "../../i18n";
import {
  ApiError,
  api,
  type BulkAnswer,
  type BulkResult,
  patient,
  type RecordStatus,
} from "../../lib/api";
import { StatusBadge } from "../StatusBadge";
import { Button } from "../ui/Button";
import { Dialog, DialogContent } from "../ui/Dialog";
import { badgeOf } from "./model";

export const BULK_CHUNK = 1000;

/** A scrolling region must be keyboard reachable (axe `scrollable-region-focusable`). */
const SCROLL_FOCUS = { tabIndex: 0 } as const;

export interface Selected {
  id: string;
  version: number;
  status: RecordStatus;
  name: string | null;
}

export type BulkItemResult = BulkAnswer["results"][number];

interface Run {
  results: BulkItemResult[];
  /** Index of the first chunk not yet answered; equal to the chunk count when done. */
  next: number;
  /** Idempotency key per chunk, kept so a retry of a failed chunk reuses it. */
  keys: string[];
  error: string | null;
}

export function BulkDialog({
  open,
  onOpenChange,
  workspaceId,
  batchId,
  pack,
  selected,
  fourEyesNote,
  onResults,
  onRefresh,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  batchId: string;
  pack: string;
  selected: Selected[];
  fourEyesNote: string;
  /** Called after each answered chunk with that chunk's results and the batch status. */
  onResults: (results: BulkItemResult[], batchStatus: string) => void;
  onRefresh: (ids: string[]) => Promise<void>;
}) {
  const t = useT();
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshed, setRefreshed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // The eligible list is frozen when the dialog opens on a run, so later selection changes
  // (approved rows leave the selection) do not shift the chunks.
  const frozen = useRef<Selected[]>([]);
  const eligibleNow = selected.filter((s) => s.status === "auto_approvable");
  const excluded = selected.filter((s) => s.status !== "auto_approvable");
  const eligible = run ? frozen.current : eligibleNow;
  const chunks = Math.ceil(eligible.length / BULK_CHUNK);

  const close = (next: boolean) => {
    if (busy) return;
    if (!next) {
      setRun(null);
      setRefreshed(false);
    }
    onOpenChange(next);
  };

  const send = async (start: Run) => {
    setBusy(true);
    let state = start;
    setRun(state);
    for (let c = state.next; c < chunks; c++) {
      const items = frozen.current
        .slice(c * BULK_CHUNK, (c + 1) * BULK_CHUNK)
        .map((s) => ({ id: s.id, proposalVersion: s.version }));
      try {
        const answer = await patient(() =>
          api.bulkApprove(workspaceId, batchId, items, state.keys[c]),
        );
        state = {
          ...state,
          results: [...state.results, ...answer.results],
          next: c + 1,
          error: null,
        };
        setRun(state);
        onResults(answer.results, answer.batch.status);
      } catch (e) {
        const detail =
          e instanceof ApiError && e.problem.detail
            ? e.problem.detail
            : t("components.errorState.fallbackDetail");
        state = { ...state, error: detail };
        setRun(state);
        break;
      }
    }
    setBusy(false);
  };

  const start = () => {
    frozen.current = eligibleNow;
    const n = Math.ceil(eligibleNow.length / BULK_CHUNK);
    void send({
      results: [],
      next: 0,
      keys: Array.from({ length: n }, () => crypto.randomUUID()),
      error: null,
    });
  };

  const count = (r: BulkResult) => run?.results.filter((x) => x.result === r).length ?? 0;
  const done = run !== null && !busy && (run.next >= chunks || run.error !== null);
  const conflicts = (run?.results ?? [])
    .filter((x) => x.result === "conflict")
    .map((x) => frozen.current.find((s) => s.id === x.id))
    .filter((s): s is Selected => s !== undefined);
  const sent = Math.min(eligible.length, (run?.next ?? 0) * BULK_CHUNK);

  const excludedList =
    excluded.length > 0 ? (
      <section>
        <p className="text-body">
          {t("reviewQueue.bulk.excludedList", { count: formatNumber(excluded.length) })}
        </p>
        <ul
          {...SCROLL_FOCUS}
          aria-label={t("reviewQueue.bulk.excludedList", { count: formatNumber(excluded.length) })}
          className="focus-ring mt-1 flex max-h-72 flex-col gap-1 overflow-y-auto rounded-control border border-line p-2"
        >
          {excluded.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2">
              <StatusBadge
                status={badgeOf(s.status).status}
                label={t(badgeOf(s.status).key)}
                size="sm"
              />
              <span dir="auto">{s.name ?? ""}</span>
            </li>
          ))}
        </ul>
      </section>
    ) : null;

  if (done && run) {
    const lines: { r: BulkResult; key: Parameters<typeof t>[0]; id: string }[] = [
      { r: "ok", key: "reviewQueue.bulk.resultApproved", id: "ok" },
      { r: "conflict", key: "reviewQueue.bulk.resultConflict", id: "conflict" },
      { r: "forbidden", key: "reviewQueue.bulk.resultForbidden", id: "forbidden" },
      { r: "not_auto_approvable", key: "reviewQueue.bulk.resultNotAuto", id: "not-auto" },
    ];
    return (
      <Dialog open={open} onOpenChange={close}>
        <DialogContent
          title={t("reviewQueue.bulk.resultsTitle")}
          footer={
            <>
              {run.error ? (
                <Button variant="secondary" onClick={() => void send({ ...run, error: null })}>
                  {t("reviewQueue.bulk.retryRest")}
                </Button>
              ) : null}
              <Button data-testid="review-bulk-close" onClick={() => close(false)}>
                {t("components.dialog.close")}
              </Button>
            </>
          }
        >
          <div data-testid="review-bulk-dialog" className="flex flex-col gap-3">
            <p className="text-body">
              <WithCode text={t("reviewQueue.bulk.scope", { pack })} />
            </p>
            <div className="flex flex-col gap-3 text-body">
              {lines
                .filter((l) => count(l.r) > 0)
                .map((l) => {
                  const [before, after] = t(l.key, { count: "\u0000" }).split("\u0000");
                  return (
                    <section key={l.r} className="flex flex-col items-start gap-2">
                      <p>
                        {before}
                        <span
                          data-testid={`review-bulk-result-${l.id}`}
                          className="font-semibold tabular"
                        >
                          {count(l.r)}
                        </span>
                        {after}
                      </p>
                      {l.r === "conflict" && conflicts.length > 0 ? (
                        <>
                          <ul className="flex max-h-48 w-full list-disc flex-col gap-1 overflow-y-auto pl-5">
                            {conflicts.map((c) => (
                              <li key={c.id} dir="auto">
                                {c.name ?? ""}
                              </li>
                            ))}
                          </ul>
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={refreshing}
                            disabled={refreshed}
                            data-testid="review-bulk-refresh"
                            onClick={async () => {
                              setRefreshing(true);
                              try {
                                await onRefresh(conflicts.map((c) => c.id));
                                setRefreshed(true);
                              } finally {
                                setRefreshing(false);
                              }
                            }}
                          >
                            {refreshed
                              ? t("reviewQueue.bulk.refreshed")
                              : t("reviewQueue.bulk.refresh")}
                          </Button>
                        </>
                      ) : null}
                      {l.r === "forbidden" ? (
                        <p className="text-dense text-fg-muted">{fourEyesNote}</p>
                      ) : null}
                    </section>
                  );
                })}
            </div>
            {run.error ? (
              <p role="alert" className="text-body text-st-fail">
                {t("reviewQueue.bulk.chunkFailed", {
                  count: formatNumber(eligible.length - sent),
                  detail: run.error,
                })}
              </p>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title={
          eligible.length > 0
            ? t("reviewQueue.bulk.title", { count: formatNumber(eligible.length) })
            : t("reviewQueue.bulk.nothingTitle")
        }
        busy={busy}
        footer={
          eligible.length > 0 ? (
            <>
              <Button variant="secondary" disabled={busy} onClick={() => close(false)}>
                {t("reviewQueue.actions.cancel")}
              </Button>
              <Button data-testid="review-bulk-confirm" loading={busy} onClick={start}>
                {busy
                  ? t("reviewQueue.bulk.approving")
                  : t("reviewQueue.bulk.confirm", { count: formatNumber(eligible.length) })}
              </Button>
            </>
          ) : (
            <Button onClick={() => close(false)}>{t("components.dialog.close")}</Button>
          )
        }
      >
        <div data-testid="review-bulk-dialog" className="flex flex-col gap-3">
          {eligible.length > 0 ? (
            <p className="text-body">
              {t("reviewQueue.bulk.eligible", { count: formatNumber(eligible.length) })}
            </p>
          ) : (
            <p className="text-body">{t("reviewQueue.bulk.nothingEligible")}</p>
          )}
          {excludedList}
          <p className="text-body">
            <WithCode
              text={
                eligible.length > 0
                  ? t("reviewQueue.bulk.scope", { pack })
                  : t("reviewQueue.expand.scope", { pack })
              }
            />
          </p>
          {busy ? (
            <div className="flex flex-col gap-1">
              <progress
                max={eligible.length}
                value={sent}
                aria-label={t("reviewQueue.bulk.progress", {
                  done: formatNumber(sent),
                  count: formatNumber(eligible.length),
                })}
                className="h-2 w-full appearance-none overflow-hidden rounded-chip bg-line [&::-moz-progress-bar]:rounded-chip [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:rounded-chip [&::-webkit-progress-value]:bg-accent"
              />
              <span className="text-dense text-fg-muted">
                {t("reviewQueue.bulk.progress", {
                  done: formatNumber(sent),
                  count: formatNumber(eligible.length),
                })}
              </span>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
