// Batch status `/w/:workspaceId/batches/:batchId` (M1-07, docs/design/screens/batch-status.md):
// polls `GET .../status` every 2 s while the batch is active, pauses while the tab is hidden, backs
// off to 10 s after five failed polls in a row, and stops on ready or failed.
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Shell } from "../app/Shell";
import { useEndOnUnauthorized } from "../app/session";
import {
  Announce,
  formatClock,
  formatTime,
  HashWithCopy,
  PageHeading,
  shortHash,
  useVisible,
  WithCode,
} from "../app/ui";
import { ErrorState } from "../components/ErrorState";
import { IconFail, IconWarning } from "../components/icons";
import { ProgressPanel, type ProgressState } from "../components/ProgressPanel";
import { StatusBadge } from "../components/StatusBadge";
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
import { ACTIVE_STATES, ApiError, api, type Batch, type BatchProgress } from "../lib/api";
import { reasonCopy } from "../lib/reasons";
import { badgeOf, PACK_REF } from "./workspace";

const RECORD_LABELS: Record<string, MessageKey> = {
  pending: "batchStatus.records.pending",
  proposed: "batchStatus.records.proposed",
  auto_approvable: "batchStatus.records.autoApprovable",
  needs_review: "batchStatus.records.needsReview",
  already_valid: "batchStatus.records.alreadyValid",
  approved: "batchStatus.records.approved",
  edited: "batchStatus.records.edited",
  unknown: "batchStatus.records.unknown",
};

/** Stored failure codes → copy (docs/design/screens/batch-status.md). */
export function reasonKey(code: string | null): { key: MessageKey; step: number | undefined } {
  const key = reasonCopy(code);
  return key ? { key, step: 1 } : { key: "batchStatus.reason.unknown", step: undefined };
}

export function BatchStatusPage() {
  const { workspaceId, batchId } = useParams({ strict: false }) as {
    workspaceId: string;
    batchId: string;
  };
  const t = useT();
  const [hash, setHash] = useState<string | undefined>();
  return (
    <Shell
      workspaceId={workspaceId}
      narrow
      crumbs={[
        { label: t("appShell.breadcrumb.batches"), to: `/w/${workspaceId}` },
        {
          label: hash ? (
            <>
              {t("appShell.breadcrumb.batch", { hash: "" })}
              <code className="font-code">{hash}</code>
            </>
          ) : (
            t("batchStatus.page.title")
          ),
        },
      ]}
    >
      <BatchStatus workspaceId={workspaceId} batchId={batchId} onHash={setHash} />
    </Shell>
  );
}

function BatchStatus({
  workspaceId,
  batchId,
  onHash,
}: {
  workspaceId: string;
  batchId: string;
  onHash: (h: string) => void;
}) {
  const t = useT();
  const visible = useVisible();
  const failures = useRef(0);
  const [slow, setSlow] = useState(false);
  const [lastChange, setLastChange] = useState(() => Date.now());
  const [updated, setUpdated] = useState<Date | undefined>();
  const [now, setNow] = useState(() => Date.now());
  const fingerprint = useRef("");

  const q = useQuery({
    queryKey: ["status", workspaceId, batchId],
    queryFn: async () => {
      try {
        const r = await api.status(workspaceId, batchId);
        failures.current = 0;
        return r;
      } catch (err) {
        failures.current += 1;
        throw err;
      }
    },
    retry: false,
    refetchInterval: (query) => {
      const s = query.state.data?.batch.status;
      if (!visible) return false;
      // M2-05: a list waiting for its column map does not move until the mapping screen confirms it.
      if (query.state.data?.batch.mapping === "pending") return false;
      if (s && !ACTIVE_STATES.includes(s)) return false;
      if (query.state.error instanceof ApiError && query.state.error.status === 404) return false;
      return failures.current >= 5 ? 10_000 : 2_000;
    },
    refetchOnWindowFocus: true,
  });
  useEndOnUnauthorized(q.error);

  const data = q.data;
  useEffect(() => {
    if (!data) return;
    onHash(shortHash(data.batch.sha256));
    setUpdated(new Date());
    const fp = JSON.stringify([data.batch.status, data.progress]);
    if (fp !== fingerprint.current) {
      fingerprint.current = fp;
      setLastChange(Date.now());
    }
  }, [data, onHash]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (data) return;
    const id = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(id);
  }, [data]);

  const heading = <PageHeading>{t("batchStatus.page.title")}</PageHeading>;

  if (!data && q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 403)) {
    return (
      <div>
        <PageHeading>{t("batchStatus.notFound.title")}</PageHeading>
        <a
          href={`/w/${workspaceId}`}
          className="focus-ring mt-4 inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
        >
          {t("batchStatus.notFound.back")}
        </a>
      </div>
    );
  }
  if (!data && q.isError) {
    return (
      <div>
        {heading}
        <div className="mt-4">
          <ErrorState
            problem={q.error instanceof ApiError ? q.error.problem : {}}
            onRetry={() => void q.refetch()}
            retrying={q.isFetching}
          />
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div>
        {heading}
        <div className="mt-4" aria-busy="true">
          <p className="text-dense text-fg-muted">
            {slow ? t("batchStatus.loading.slow") : t("batchStatus.loading.status")}
          </p>
          <Skeleton variant="text" className="mt-2" />
          <Skeleton variant="text" className="mt-2" />
        </div>
      </div>
    );
  }

  const { batch, progress } = data;
  const pollFailing = q.isError && !!data;
  if (batch.status === "uploaded" && batch.mapping === "pending") {
    return (
      <div>
        {heading}
        <Meta batch={batch} />
        <p className="mt-4 flex items-start gap-2 text-body">
          <IconWarning aria-hidden="true" className="mt-1 shrink-0 text-st-warning" />
          <span>{t("batchStatus.mapping.pending")}</span>
        </p>
        <a
          href={`/w/${workspaceId}/batches/${batch.id}/mapping`}
          className="focus-ring mt-4 inline-flex min-h-target items-center justify-center rounded-control bg-accent px-4 font-medium text-on-accent hover:bg-accent-hover lg:min-h-9"
        >
          {t("appShell.table.nextMapping")}
        </a>
      </div>
    );
  }
  return (
    <div>
      {heading}
      <Meta batch={batch} />
      <div className="mt-4">
        <Progress
          batch={batch}
          progress={progress}
          updated={updated}
          stalledFor={now - lastChange}
        />
        {pollFailing ? (
          <p className="mt-2 text-dense text-fg-muted">
            {t("batchStatus.poll.offline", { seconds: failures.current >= 5 ? 10 : 2 })}
          </p>
        ) : null}
      </div>
      <Next batch={batch} workspaceId={workspaceId} />
      <div className="mt-6 grid gap-6 md:grid-cols-5">
        <div className="md:col-span-3">
          {batch.status === "failed" ? null : <RecordsTable batch={batch} progress={progress} />}
        </div>
        <div className="md:col-span-2">
          <Jobs batch={batch} progress={progress} />
        </div>
      </div>
    </div>
  );
}

function Meta({ batch }: { batch: Batch }) {
  const t = useT();
  return (
    <ul className="mt-2 flex flex-col gap-1 text-dense text-fg-muted md:flex-row md:flex-wrap md:items-center md:gap-x-4">
      <li>
        <time dateTime={batch.createdAt} title={batch.createdAt}>
          {t("batchStatus.meta.uploaded", { time: formatTime(batch.createdAt) })}
        </time>
      </li>
      <li className="flex items-center gap-1">
        <span>{t("upload.detect.sha256")}</span>
        <HashWithCopy
          sha256={batch.sha256}
          label={t("batchStatus.meta.hashLabel", { hash: shortHash(batch.sha256) })}
          copyLabel={t("batchStatus.meta.copyHash")}
          copiedMessage={t("batchStatus.meta.hashCopied")}
        />
      </li>
      <li>
        {batch.form === "hybrid"
          ? t("batchStatus.meta.formHybrid")
          : t("batchStatus.meta.formStructured")}
      </li>
      <li>
        <WithCode text={t("batchStatus.meta.pack", { pack: PACK_REF })} />
      </li>
    </ul>
  );
}

function Progress({
  batch,
  progress,
  updated,
  stalledFor,
}: {
  batch: Batch;
  progress: BatchProgress;
  updated: Date | undefined;
  stalledFor: number;
}) {
  const t = useT();
  const total = Object.values(progress.records).reduce((n, v) => n + v, 0);
  const done = total - (progress.records.pending ?? 0);
  const s = batch.status;
  const reason = reasonKey(batch.failureReason);
  // The batch-status.md state table: step, badge and done / total per batch state.
  const stepTwo = s === "parsed" || s === "structuring" || s === "ready_for_review";
  const failedAt = s === "failed" ? (reason.step ?? 1) : undefined;
  const step = {
    current: failedAt ?? (stepTwo ? 2 : 1),
    steps: 2,
    name:
      s === "ready_for_review"
        ? t("batchStatus.step.done")
        : s === "uploaded"
          ? t("batchStatus.step.queued")
          : s === "parsing" || failedAt === 1
            ? t("batchStatus.step.parsing")
            : t("batchStatus.step.structuring"),
  };
  // Counts once the parse step has counted rows (never for a batch that stopped while reading).
  const counted = stepTwo && total > 0;
  const stalled = ACTIVE_STATES.includes(s) && stalledFor >= 30_000;
  const state: ProgressState =
    s === "failed"
      ? "failed"
      : s === "ready_for_review"
        ? "completed"
        : stalled
          ? "stalled"
          : "running";
  return (
    <ProgressPanel
      headingLevel={2}
      label={t("batchStatus.progress.label")}
      step={step}
      state={state}
      badge={badgeOf(s)}
      updated={updated ? formatClock(updated) : ""}
      {...(counted ? { done, total } : {})}
      {...(stalled ? { stalledSeconds: Math.round(stalledFor / 1000) } : {})}
      {...(s === "failed" ? { failureReason: t(reason.key, { batchId: batch.id }) } : {})}
    />
  );
}

function Next({ batch, workspaceId }: { batch: Batch; workspaceId: string }) {
  const t = useT();
  const [announce, setAnnounce] = useState("");
  const wasActive = useRef(ACTIVE_STATES.includes(batch.status));
  useEffect(() => {
    if (wasActive.current && batch.status === "ready_for_review") {
      setAnnounce(t("batchStatus.done.announce"));
    }
    wasActive.current = ACTIVE_STATES.includes(batch.status);
  }, [batch.status, t]);
  const button =
    "focus-ring inline-flex min-h-target items-center justify-center rounded-control px-4 font-medium lg:min-h-9";
  return (
    <div className="mt-4">
      <Announce message={announce} />
      {batch.status === "ready_for_review" ? (
        <a
          href={`/w/${workspaceId}/batches/${batch.id}/health`}
          className={`${button} bg-accent text-on-accent hover:bg-accent-hover`}
        >
          {t("batchStatus.done.openReport")}
        </a>
      ) : null}
      {(batch.format === "pain001" || batch.format === "mt101") &&
      !ACTIVE_STATES.includes(batch.status) &&
      batch.status !== "failed" &&
      batch.status !== "purged" ? (
        // BL-01 7340218808: a payment file's next steps, linking (M2-20) and pre-flight (M2-21).
        <div className="mt-3 flex flex-wrap gap-3">
          <a
            href={`/w/${workspaceId}/batches/${batch.id}/links`}
            className={`${button} border border-line-strong bg-panel hover:bg-row-hover`}
          >
            {t("preflight.link.linkAction")}
          </a>
          {batch.format === "pain001" ? (
            <a
              href={`/w/${workspaceId}/batches/${batch.id}/preflight`}
              className={`${button} border border-line-strong bg-panel hover:bg-row-hover`}
            >
              {t("preflight.header.title")}
            </a>
          ) : null}
        </div>
      ) : null}
      {batch.status === "failed" ? (
        <div className="flex flex-col gap-3">
          <p className="text-body">{t("batchStatus.failed.unchanged")}</p>
          <a
            href={`/w/${workspaceId}#upload`}
            className={`${button} border border-line-strong bg-panel hover:bg-row-hover`}
          >
            {t("batchStatus.failed.uploadAnother")}
          </a>
        </div>
      ) : null}
    </div>
  );
}

function RecordsTable({ batch, progress }: { batch: Batch; progress: BatchProgress }) {
  const t = useT();
  const rows = Object.entries(progress.records).filter(([, n]) => n > 0);
  if (rows.length === 0) {
    return (
      <div>
        <h2 className="text-lead font-semibold">{t("batchStatus.records.title")}</h2>
        <p className="mt-2 text-dense text-fg-muted">
          {batch.status === "uploaded" || batch.status === "parsing" || batch.status === "failed"
            ? t("batchStatus.records.notCounted")
            : t("healthReport.empty.bodyCsv")}
        </p>
      </div>
    );
  }
  return (
    <div>
      <h2 className="text-lead font-semibold">{t("batchStatus.records.title")}</h2>
      <Table caption={t("batchStatus.records.caption")} className="mt-2">
        <TableHeader>
          <TableRow>
            <TableHead scope="col">{t("batchStatus.records.status")}</TableHead>
            <TableHead scope="col" numeric>
              {t("batchStatus.records.count")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(([status, n]) => (
            <TableRow key={status}>
              <TableCell>{RECORD_LABELS[status] ? t(RECORD_LABELS[status]) : status}</TableCell>
              <TableCell numeric>{n}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function Jobs({ batch, progress }: { batch: Batch; progress: BatchProgress }) {
  const t = useT();
  const j = progress.jobs;
  const active = ACTIVE_STATES.includes(batch.status);
  return (
    <div className="flex flex-col gap-2">
      {active ? (
        <p className="text-dense text-fg-muted">{t("batchStatus.jobs.summary", { ...j })}</p>
      ) : null}
      {active && j.failed > 0 ? (
        <p className="flex items-start gap-2 text-dense">
          <IconWarning aria-hidden="true" className="mt-0.5 shrink-0 text-st-warning" />
          {t("batchStatus.jobs.retrying", { count: j.failed })}
        </p>
      ) : null}
      {active && j.dead > 0 ? (
        <p className="flex items-start gap-2 text-dense">
          <IconFail aria-hidden="true" className="mt-0.5 shrink-0 text-st-fail" />
          <span>{t("batchStatus.jobs.dead", { count: j.dead, batchId: batch.id })}</span>
        </p>
      ) : null}
    </div>
  );
}
