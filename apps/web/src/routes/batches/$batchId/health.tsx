// Health report `/w/:workspaceId/batches/:batchId/health` (M2-16, docs/design/screens/health-report.md
// "Full report"; replaces the M1-07 thin report, whose `/report` route redirects here). One request,
// `GET …/batches/{batchId}/health`, polled every 2 s while the batch is working. The screen computes
// nothing but sort order and display. The only claim is "checked against <pack>@<version>"; no Swift
// date and no pack stated date is shown; confidence and auto-approvable are not accuracy.
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Shell } from "../../../app/Shell";
import { useEndOnUnauthorized } from "../../../app/session";
import {
  Announce,
  formatClock,
  formatNumber,
  formatTime,
  PageHeading,
  shortHash,
  useVisible,
  WithCode,
} from "../../../app/ui";
import { EmptyState } from "../../../components/EmptyState";
import { ErrorState } from "../../../components/ErrorState";
import { BeforeAfterBand } from "../../../components/health/BeforeAfterBand";
import { CountryTable } from "../../../components/health/CountryTable";
import { ExportSection } from "../../../components/health/ExportSection";
import { LlmPanel } from "../../../components/health/LlmPanel";
import { TopRules } from "../../../components/health/TopRules";
import { IconFail } from "../../../components/icons";
import { ProgressPanel } from "../../../components/ProgressPanel";
import { Skeleton } from "../../../components/ui/Skeleton";
import { useT } from "../../../i18n";
import { ACTIVE_STATES, ApiError, api, type BatchHealth } from "../../../lib/api";
import { reasonKey } from "../../batch-status";

const DONE = ["ready_for_review", "reviewed", "exported"];
const linkClass =
  "focus-ring inline-flex min-h-target items-center rounded-chip text-accent underline lg:min-h-7";
const primaryLink =
  "focus-ring inline-flex min-h-target w-full items-center justify-center rounded-control bg-accent px-4 font-medium text-on-accent hover:bg-accent-hover md:w-auto";
const secondaryLink =
  "focus-ring inline-flex min-h-target items-center justify-center rounded-control border border-line-strong bg-panel px-4 font-medium hover:bg-row-hover";

export function HealthPage() {
  const { workspaceId, batchId } = useParams({ strict: false }) as {
    workspaceId: string;
    batchId: string;
  };
  const t = useT();
  const visible = useVisible();
  const [updated, setUpdated] = useState<Date | undefined>();
  const health = useQuery({
    queryKey: ["health", workspaceId, batchId],
    queryFn: async () => {
      const h = await api.health(workspaceId, batchId);
      setUpdated(new Date());
      return h;
    },
    retry: false,
    refetchInterval: (q) =>
      visible && q.state.data && ACTIVE_STATES.includes(q.state.data.batch.status) ? 2000 : false,
  });
  useEndOnUnauthorized(health.error);
  const data = health.data;
  const batch = data?.batch;
  const notFound =
    health.error instanceof ApiError &&
    (health.error.status === 404 || health.error.status === 403);

  return (
    <Shell
      workspaceId={workspaceId}
      crumbs={[
        { label: t("appShell.breadcrumb.batches"), to: `/w/${workspaceId}` },
        {
          label: batch ? (
            <>
              {t("appShell.breadcrumb.batch", { hash: "" })}
              <code className="font-code">{shortHash(batch.sha256)}</code>
            </>
          ) : (
            t("batchStatus.page.title")
          ),
          to: `/w/${workspaceId}/batches/${batchId}`,
        },
        { label: t("appShell.breadcrumb.report") },
      ]}
    >
      {notFound ? (
        <div>
          <PageHeading>{t("batchStatus.notFound.title")}</PageHeading>
          <a href={`/w/${workspaceId}`} className={`${linkClass} mt-4`}>
            {t("batchStatus.notFound.back")}
          </a>
        </div>
      ) : (
        <div>
          <Header data={data} />
          {health.isPending ? (
            <Loading />
          ) : !data ? (
            <div data-testid="health-state-error" className="mt-6">
              <ErrorState
                problem={health.error instanceof ApiError ? health.error.problem : {}}
                onRetry={() => void health.refetch()}
                retrying={health.isFetching}
              />
            </div>
          ) : (
            <Body
              data={data}
              workspaceId={workspaceId}
              batchId={batchId}
              updated={updated}
              offline={health.isError}
            />
          )}
        </div>
      )}
    </Shell>
  );
}

function Header({ data }: { data: BatchHealth | undefined }) {
  const t = useT();
  const batch = data?.batch;
  const scope = data?.checkedAgainst;
  const [before, after] = t("healthReport.header.batch", {
    hash: "\u0000",
    time: batch ? formatTime(batch.createdAt) : "",
  }).split("\u0000");
  return (
    <header>
      <PageHeading>{t("healthReport.header.title")}</PageHeading>
      {batch && scope ? (
        <div className="mt-2 flex flex-col gap-1 text-dense text-fg-muted">
          {batch.fileName ? (
            <p dir="auto" className="break-words text-body text-fg">
              {batch.fileName}
            </p>
          ) : null}
          <p>
            {before}
            <code className="font-code">{shortHash(batch.sha256)}</code>
            {after}
          </p>
          <p data-testid="health-scope">
            <WithCode
              text={t("healthReport.header.scopeThin", {
                pack: scope.ref,
                form:
                  batch.form === "hybrid"
                    ? t("healthReport.header.formHybrid")
                    : t("healthReport.header.formStructured"),
              })}
            />
          </p>
          <dl className="flex flex-col gap-1 md:flex-row md:flex-wrap md:gap-x-4">
            {scope.sourceUrl && scope.sourceTitle ? (
              <>
                <div className="flex flex-wrap gap-1">
                  <dt>{t("healthReport.pack.source")}:</dt>
                  <dd>
                    <a
                      data-testid="health-source-link"
                      href={scope.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="focus-ring rounded-chip text-accent underline"
                    >
                      {scope.sourceTitle}
                      <span className="sr-only"> {t("healthReport.pack.opensNewTab")}</span>
                    </a>
                  </dd>
                </div>
                {scope.retrievedDate ? (
                  <div>
                    <dt className="sr-only">{t("healthReport.pack.source")}</dt>
                    <dd data-testid="health-retrieved">
                      {t("healthReport.pack.retrieved", { date: scope.retrievedDate })}
                    </dd>
                  </div>
                ) : null}
              </>
            ) : (
              <div>
                <dt className="sr-only">{t("healthReport.pack.source")}</dt>
                <dd>{t("healthReport.pack.coreMinimalNote")}</dd>
              </div>
            )}
            <div>
              <dt className="sr-only">{t("healthReport.pack.effectiveNotSet")}</dt>
              <dd data-testid="health-effective-from">
                {scope.effectiveFrom
                  ? t("healthReport.pack.effectiveFrom", { date: scope.effectiveFrom })
                  : t("healthReport.pack.effectiveNotSet")}
              </dd>
            </div>
          </dl>
          {scope.sources.length > 1 ? (
            <details>
              <summary className="focus-ring min-h-target cursor-pointer rounded-chip py-2 text-fg underline lg:min-h-6 lg:py-0">
                {t("healthReport.pack.moreSources", { count: scope.sources.length - 1 })}
              </summary>
              <ul className="mt-1 flex flex-col gap-1 pl-4">
                {scope.sources.slice(1).map((s) => (
                  <li key={s.url}>
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="focus-ring rounded-chip text-accent underline"
                    >
                      {s.title}
                      <span className="sr-only"> {t("healthReport.pack.opensNewTab")}</span>
                    </a>{" "}
                    · {t("healthReport.pack.retrieved", { date: s.retrieved })}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
    </header>
  );
}

function Loading() {
  const t = useT();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(id);
  }, []);
  return (
    <div data-testid="health-state-loading" aria-busy="true" className="mt-4">
      <p className="text-dense text-fg-muted">{t("healthReport.loading.report")}</p>
      {slow ? <p className="text-dense text-fg-muted">{t("batchStatus.loading.slow")}</p> : null}
      <div className="mt-3 flex flex-col gap-2">
        <Skeleton variant="text" className="max-w-xs" />
        <Skeleton variant="text" className="max-w-md" />
        <Skeleton variant="text" className="max-w-lg" />
      </div>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-2 rounded-panel border border-line p-4">
            <Skeleton variant="badge" />
            <Skeleton variant="text" />
            <Skeleton variant="text" />
          </div>
        ))}
      </div>
      <div className="mt-8 grid gap-8 lg:grid-cols-12">
        <div className="flex flex-col gap-2 lg:col-span-7">
          <Skeleton variant="text" className="max-w-48" />
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} variant="row" />
          ))}
        </div>
        <div className="flex flex-col gap-2 lg:col-span-5">
          <Skeleton variant="text" className="max-w-48" />
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} variant="row" />
          ))}
          <Skeleton variant="block" className="mt-6 h-10" />
        </div>
      </div>
    </div>
  );
}

function Body({
  data,
  workspaceId,
  batchId,
  updated,
  offline,
}: {
  data: BatchHealth;
  workspaceId: string;
  batchId: string;
  updated: Date | undefined;
  offline: boolean;
}) {
  const t = useT();
  const { batch, totals, checkedAgainst } = data;
  const pack = checkedAgainst.ref;
  const queue = `/w/${workspaceId}/batches/${batchId}/review`;
  const linkFor = (filter: Record<string, string>) => `${queue}?${new URLSearchParams(filter)}`;
  const active = ACTIVE_STATES.includes(batch.status);
  const done = DONE.includes(batch.status);
  const [announce, setAnnounce] = useState("");
  const announced = useRef(false);
  useEffect(() => {
    if (done && !announced.current) {
      announced.current = true;
      setAnnounce(
        totals.before.fail === 0
          ? t("healthReport.band.beforeNone", { pack })
          : t("healthReport.band.beforeSentence", {
              fail: formatNumber(totals.before.fail),
              total: formatNumber(totals.records),
              pack,
            }),
      );
    }
  }, [done, totals, pack, t]);

  if (batch.status === "failed") {
    return (
      <div
        data-testid="health-state-failed"
        role="alert"
        className="mt-6 rounded-panel border border-st-fail-line bg-st-fail-bg p-4"
      >
        <h2 className="flex items-center gap-2 text-lead font-semibold">
          <IconFail aria-hidden="true" className="text-st-fail" />
          {t("healthReport.thin.failedTitle")}
        </h2>
        <p className="mt-2 text-body">
          {t(reasonKey(batch.failureReason).key, { batchId: batch.id })}
        </p>
        <p className="mt-1 text-body">{t("batchStatus.failed.unchanged")}</p>
        <div className="mt-3 flex flex-wrap gap-4">
          <a href={`/w/${workspaceId}/batches/${batchId}`} className={linkClass}>
            {t("healthReport.thin.viewStatus")}
          </a>
          <a href={`/w/${workspaceId}#upload`} className={linkClass}>
            {t("batchStatus.failed.uploadAnother")}
          </a>
        </div>
      </div>
    );
  }
  if (batch.status === "purged") {
    return (
      <div data-testid="health-state-purged" className="mt-6">
        <EmptyState
          align="start"
          headingLevel={2}
          title={t("healthReport.purged.title")}
          action={
            <a href={`/w/${workspaceId}#upload`} className={secondaryLink}>
              {t("batchStatus.failed.uploadAnother")}
            </a>
          }
        />
      </div>
    );
  }

  const llm = (
    <LlmPanel workspaceId={workspaceId} optIn={data.llm.optIn} canChange={data.llm.canChange} />
  );
  const exportSection = done ? <ExportSection workspaceId={workspaceId} batch={batch} /> : null;

  if (done && totals.records === 0) {
    return (
      <div>
        <div data-testid="health-state-empty" className="mt-6">
          <EmptyState
            align="start"
            headingLevel={2}
            title={t("healthReport.empty.title")}
            body={
              batch.format === "csv" || batch.format === "xlsx"
                ? t("healthReport.empty.bodyCsv")
                : t("healthReport.empty.body")
            }
            action={
              <a href={`/w/${workspaceId}#upload`} className={secondaryLink}>
                {t("healthReport.empty.action")}
              </a>
            }
          />
        </div>
        <div className="mt-6 max-w-2xl">{llm}</div>
        {exportSection}
      </div>
    );
  }

  const counted = batch.status === "parsed" || batch.status === "structuring";
  const toReview = totals.review.auto_approvable + totals.review.needs_review;
  return (
    <div>
      {active ? (
        <div data-testid="health-progress" className="mt-4">
          <ProgressPanel
            headingLevel={2}
            label={t("batchStatus.progress.label")}
            step={{
              current: counted ? 2 : 1,
              steps: 2,
              name:
                batch.status === "uploaded"
                  ? t("batchStatus.step.queued")
                  : batch.status === "parsing"
                    ? t("batchStatus.step.parsing")
                    : t("healthReport.progress.stepStructuring"),
            }}
            state="running"
            badge="running"
            updated={updated ? formatClock(updated) : ""}
            {...(counted && data.progress.total > 0
              ? { done: data.progress.structured, total: data.progress.total }
              : {})}
          />
          {offline ? (
            <p className="mt-2 text-dense text-st-fail">{t("batchStatus.poll.offline")}</p>
          ) : null}
        </div>
      ) : null}
      {active && !counted ? (
        <div aria-busy="true" className="mt-6">
          <p className="text-dense text-fg-muted">{t("batchStatus.records.notCounted")}</p>
          <Skeleton variant="block" className="mt-2 h-24" />
        </div>
      ) : (
        <>
          <BeforeAfterBand counts={totals} pack={pack} inProgress={active} linkFor={linkFor} />
          <div className="mt-8 grid gap-8 lg:grid-cols-12">
            <div className="min-w-0 lg:col-span-7">
              <CountryTable rows={data.byCountry} totals={totals} linkFor={linkFor} />
            </div>
            <div className="flex min-w-0 flex-col gap-8 lg:col-span-5">
              <TopRules rules={data.topRules} pack={pack} linkFor={linkFor} />
              {llm}
            </div>
          </div>
          <section
            aria-labelledby="health-next-title"
            className="mt-8 rounded-panel border border-line bg-panel p-4"
          >
            <h2 id="health-next-title" className="text-title font-semibold">
              {t("healthReport.next.title")}
            </h2>
            {toReview === 0 && !active ? (
              <>
                <p className="mt-2 text-body">
                  <WithCode text={t("healthReport.next.nothingToReview", { pack })} />
                </p>
                <a href="#export" className={`${secondaryLink} mt-3`}>
                  {t("healthReport.next.export")}
                </a>
              </>
            ) : (
              <>
                <p className="mt-2 text-body">
                  {t("healthReport.next.body", { count: formatNumber(toReview) })}
                </p>
                <a
                  data-testid="health-start-review"
                  href={`${queue}?sort=risk`}
                  className={`${primaryLink} mt-3`}
                >
                  {t("healthReport.next.startReview")}
                </a>
              </>
            )}
          </section>
        </>
      )}
      {exportSection}
      <Announce message={announce} />
    </div>
  );
}
