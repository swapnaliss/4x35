// Bulk approve (M2-18, docs/design/screens/review-queue.md "Bulk approve"): a confirmation that
// states the count and the pack ("Checked against <pack>@<version>"), lists selected rows that are
// not auto-approvable as excluded, then sends `POST …/bulk-approve` in chunks of at most 1,000 and
// shows the per-item results; conflicts are listed by name with a Refresh action.
import { useState } from "react";
import { formatNumber, WithCode } from "../../app/ui";
import { useT } from "../../i18n";
import { ApiError, api, type BulkAnswer, type BulkResult, type RecordStatus } from "../../lib/api";
import { Button } from "../ui/Button";
import { Dialog, DialogContent } from "../ui/Dialog";

export const BULK_CHUNK = 1000;

export interface Selected {
  id: string;
  version: number;
  status: RecordStatus;
  name: string | null;
}

export interface BulkOutcome {
  results: BulkAnswer["results"];
  batchStatus: string | null;
}

/** Sends the items in chunks of at most 1,000; stops at the first failed request. */
export async function bulkApprove(
  workspaceId: string,
  batchId: string,
  items: { id: string; proposalVersion: number }[],
): Promise<BulkOutcome> {
  const results: BulkAnswer["results"] = [];
  let batchStatus: string | null = null;
  for (let i = 0; i < items.length; i += BULK_CHUNK) {
    const answer = await api.bulkApprove(workspaceId, batchId, items.slice(i, i + BULK_CHUNK));
    results.push(...answer.results);
    batchStatus = answer.batch.status;
  }
  return { results, batchStatus };
}

export function BulkDialog({
  open,
  onOpenChange,
  workspaceId,
  batchId,
  pack,
  selected,
  onDone,
  onRefresh,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  batchId: string;
  pack: string;
  selected: Selected[];
  onDone: (outcome: BulkOutcome) => void;
  onRefresh: (ids: string[]) => Promise<void>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<BulkOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const eligible = selected.filter((s) => s.status === "auto_approvable");
  const excluded = selected.length - eligible.length;

  const close = (next: boolean) => {
    if (!next) {
      setOutcome(null);
      setError(null);
    }
    onOpenChange(next);
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const o = await bulkApprove(
        workspaceId,
        batchId,
        eligible.map((s) => ({ id: s.id, proposalVersion: s.version })),
      );
      setOutcome(o);
      onDone(o);
    } catch (e) {
      setError(
        e instanceof ApiError && e.problem.detail
          ? e.problem.detail
          : t("reviewQueue.bulk.failed"),
      );
    } finally {
      setBusy(false);
    }
  };

  const count = (r: BulkResult) => outcome?.results.filter((x) => x.result === r).length ?? 0;
  const conflicts = outcome
    ? outcome.results
        .filter((x) => x.result === "conflict")
        .map((x) => selected.find((s) => s.id === x.id))
        .filter((s): s is Selected => s !== undefined)
    : [];

  if (outcome) {
    return (
      <Dialog open={open} onOpenChange={close}>
        <DialogContent
          title={t("reviewQueue.bulk.resultsTitle")}
          footer={
            <>
              {conflicts.length > 0 ? (
                <Button
                  variant="secondary"
                  loading={refreshing}
                  data-testid="bulk-refresh"
                  onClick={async () => {
                    setRefreshing(true);
                    try {
                      await onRefresh(conflicts.map((c) => c.id));
                    } finally {
                      setRefreshing(false);
                    }
                    close(false);
                  }}
                >
                  {t("reviewQueue.bulk.refresh")}
                </Button>
              ) : null}
              <Button data-testid="bulk-close" onClick={() => close(false)}>
                {t("reviewQueue.bulk.close")}
              </Button>
            </>
          }
        >
          <p className="text-body">
            <WithCode text={t("reviewQueue.bulk.scope", { pack })} />
          </p>
          <dl data-testid="bulk-results" className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-body">
            <dt>{t("reviewQueue.bulk.resultOk")}</dt>
            <dd data-testid="bulk-result-ok" className="text-right tabular">
              {formatNumber(count("ok"))}
            </dd>
            <dt>{t("reviewQueue.bulk.resultConflict")}</dt>
            <dd data-testid="bulk-result-conflict" className="text-right tabular">
              {formatNumber(count("conflict"))}
            </dd>
            <dt>{t("reviewQueue.bulk.resultForbidden")}</dt>
            <dd data-testid="bulk-result-forbidden" className="text-right tabular">
              {formatNumber(count("forbidden"))}
            </dd>
            <dt>{t("reviewQueue.bulk.resultNotAuto")}</dt>
            <dd data-testid="bulk-result-not_auto_approvable" className="text-right tabular">
              {formatNumber(count("not_auto_approvable"))}
            </dd>
          </dl>
          {conflicts.length > 0 ? (
            <section aria-labelledby="bulk-conflicts-title">
              <h3 id="bulk-conflicts-title" className="text-dense font-semibold">
                {t("reviewQueue.bulk.conflictsTitle")}
              </h3>
              <ul data-testid="bulk-conflicts" className="mt-1 flex max-h-48 list-disc flex-col gap-1 overflow-y-auto pl-5">
                {conflicts.map((c) => (
                  <li key={c.id} dir="auto">
                    {c.name ?? t("reviewQueue.grid.noName")}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title={t("reviewQueue.bulk.title", { count: formatNumber(eligible.length) })}
        busy={busy}
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => close(false)}>
              {t("reviewQueue.bulk.cancel")}
            </Button>
            {eligible.length > 0 ? (
              <Button data-testid="bulk-confirm" loading={busy} onClick={() => void confirm()}>
                {t("reviewQueue.bulk.confirm", { count: formatNumber(eligible.length) })}
              </Button>
            ) : null}
          </>
        }
      >
        {eligible.length > 0 ? (
          <p className="text-body">
            {t("reviewQueue.bulk.eligible", { count: formatNumber(eligible.length) })}
          </p>
        ) : (
          <p className="text-body">{t("reviewQueue.bulk.nothingEligible")}</p>
        )}
        {excluded > 0 ? (
          <p data-testid="bulk-excluded" className="text-body">
            {t("reviewQueue.bulk.excludedNotAuto", { count: formatNumber(excluded) })}
          </p>
        ) : null}
        <p data-testid="bulk-scope" className="text-body">
          <WithCode text={t("reviewQueue.bulk.scope", { pack })} />
        </p>
        {eligible.length > BULK_CHUNK ? (
          <p className="text-dense text-fg-muted">
            {t("reviewQueue.bulk.chunks", { size: formatNumber(BULK_CHUNK) })}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-body text-st-fail">
            {error}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
