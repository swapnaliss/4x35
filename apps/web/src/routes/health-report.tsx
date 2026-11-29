// Health report `/w/:workspaceId/batches/:batchId/report` with its export section (M1-07,
// docs/design/screens/health-report.md and export.md, "Thin slice"). Every count is this batch's,
// and the only claim is "checked against core-minimal@0.1.0".
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { Shell } from "../app/Shell";
import { useEndOnUnauthorized } from "../app/session";
import {
  Announce,
  formatBytes,
  formatTime,
  HashWithCopy,
  PageHeading,
  shortHash,
  useToast,
  WithCode,
} from "../app/ui";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { IconEmpty, IconFail, IconPass, IconReview } from "../components/icons";
import { StatusBadge } from "../components/StatusBadge";
import { Button } from "../components/ui/Button";
import { Skeleton } from "../components/ui/Skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/ui/Table";
import { i18n, useT } from "../i18n";
import {
  ACTIVE_STATES,
  ApiError,
  api,
  type Batch,
  type ExportArtefact,
  type HealthReport,
  sha256Hex,
} from "../lib/api";
import { reasonKey } from "./batch-status";
import { PACK_REF } from "./workspace";

export function HealthReportPage() {
  const { workspaceId, batchId } = useParams({ strict: false }) as {
    workspaceId: string;
    batchId: string;
  };
  const t = useT();
  const status = useQuery({
    queryKey: ["status", workspaceId, batchId],
    queryFn: () => api.status(workspaceId, batchId),
    retry: false,
  });
  useEndOnUnauthorized(status.error);
  const batch = status.data?.batch;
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
      {status.error instanceof ApiError &&
      (status.error.status === 404 || status.error.status === 403) ? (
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
        <Report
          workspaceId={workspaceId}
          batchId={batchId}
          batch={batch}
          statusError={status.isError ? status.error : undefined}
          onRetryStatus={() => void status.refetch()}
        />
      )}
    </Shell>
  );
}

function Header({ batch }: { batch: Batch | undefined }) {
  const t = useT();
  return (
    <header>
      <PageHeading>{t("healthReport.header.title")}</PageHeading>
      {batch ? (
        <div className="mt-2 flex flex-col gap-1 text-dense text-fg-muted">
          <p>
            <BatchLine batch={batch} />
          </p>
          <p>
            <ScopeLine form={batch.form} />
          </p>
          <p>{t("healthReport.pack.coreMinimalNote")}</p>
        </div>
      ) : null}
    </header>
  );
}

function BatchLine({ batch }: { batch: Batch }) {
  const t = useT();
  // "Batch {{hash}} · uploaded {{time}}" with the hash in mono.
  const [before, after] = t("healthReport.header.batch", {
    hash: "\u0000",
    time: formatTime(batch.createdAt),
  }).split("\u0000");
  return (
    <>
      {before}
      <code className="font-code">{shortHash(batch.sha256)}</code>
      {after}
    </>
  );
}

function ScopeLine({ form }: { form: Batch["form"] }) {
  const t = useT();
  const [before, after] = t("healthReport.header.scopeThin", {
    pack: "\u0000",
    form:
      form === "hybrid"
        ? t("healthReport.header.formHybrid")
        : t("healthReport.header.formStructured"),
  }).split("\u0000");
  return (
    <>
      {before}
      <code className="font-code">{PACK_REF}</code>
      {after}
    </>
  );
}

function Report({
  workspaceId,
  batchId,
  batch,
  statusError,
  onRetryStatus,
}: {
  workspaceId: string;
  batchId: string;
  batch: Batch | undefined;
  statusError: unknown;
  onRetryStatus: () => void;
}) {
  const t = useT();
  const ready = batch?.status === "ready_for_review";
  const report = useQuery({
    queryKey: ["report", workspaceId, batchId],
    queryFn: () => api.report(workspaceId, batchId),
    enabled: ready,
    retry: false,
  });
  useEndOnUnauthorized(report.error);

  if (statusError) {
    return (
      <div>
        <Header batch={undefined} />
        <div className="mt-4">
          <ErrorState
            problem={statusError instanceof ApiError ? statusError.problem : {}}
            onRetry={onRetryStatus}
          />
        </div>
      </div>
    );
  }
  if (!batch) {
    return (
      <div aria-busy="true">
        <Header batch={undefined} />
        <p className="mt-4 text-dense text-fg-muted">{t("healthReport.loading.report")}</p>
        <Skeleton variant="block" className="mt-2" />
      </div>
    );
  }
  if (ACTIVE_STATES.includes(batch.status)) {
    return (
      <div>
        <Header batch={batch} />
        <div className="mt-6">
          <EmptyState
            align="start"
            headingLevel={2}
            icon={<StatusBadge status="running" size="sm" />}
            title={t("healthReport.thin.notReadyTitle")}
            body={t("healthReport.thin.notReadyBody")}
            action={
              <a
                href={`/w/${workspaceId}/batches/${batchId}`}
                className="focus-ring inline-flex min-h-target items-center justify-center rounded-control bg-accent px-4 font-medium text-on-accent hover:bg-accent-hover"
              >
                {t("healthReport.thin.viewProgress")}
              </a>
            }
          />
        </div>
      </div>
    );
  }
  if (batch.status === "failed") {
    return (
      <div>
        <Header batch={batch} />
        <div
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
          <a
            href={`/w/${workspaceId}/batches/${batchId}`}
            className="focus-ring mt-3 inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
          >
            {t("healthReport.thin.viewStatus")}
          </a>
        </div>
      </div>
    );
  }

  return (
    <div>
      <Header batch={batch} />
      {report.isPending ? (
        <div aria-busy="true" className="mt-6">
          <p className="text-dense text-fg-muted">{t("healthReport.loading.report")}</p>
          <Skeleton variant="text" className="mt-2" />
          <Skeleton variant="block" className="mt-4" />
        </div>
      ) : report.isError ? (
        <div className="mt-6">
          <ErrorState
            problem={report.error instanceof ApiError ? report.error.problem : {}}
            onRetry={() => void report.refetch()}
            retrying={report.isFetching}
          />
        </div>
      ) : report.data.totals.records === 0 ? (
        <div className="mt-6">
          <EmptyState
            align="start"
            headingLevel={2}
            title={t("healthReport.empty.title")}
            body={t("healthReport.empty.bodyCsv")}
            action={
              <a
                href={`/w/${workspaceId}#upload`}
                className="focus-ring inline-flex min-h-target items-center justify-center rounded-control border border-line-strong bg-panel px-4 font-medium hover:bg-row-hover"
              >
                {t("healthReport.empty.action")}
              </a>
            }
          />
        </div>
      ) : (
        <ReportBody report={report.data} />
      )}
      {ready ? <ExportSection workspaceId={workspaceId} batch={batch} /> : null}
    </div>
  );
}

function countryName(code: string): string {
  try {
    return new Intl.DisplayNames([i18n.language], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

function ReportBody({ report }: { report: HealthReport }) {
  const t = useT();
  const { totals } = report;
  const headline =
    totals.fail === 0
      ? t("healthReport.headline.allPass", { total: totals.records, pack: PACK_REF })
      : t("healthReport.headline.failing", {
          failCount: "\u0000",
          total: totals.records,
          pack: PACK_REF,
        });
  const [before, after] = headline.split("\u0000");
  const countries = [
    ...report.byCountry
      .filter((c) => c.country !== null)
      .sort(
        (a, b) =>
          b.fail - a.fail ||
          countryName(a.country ?? "").localeCompare(countryName(b.country ?? "")),
      ),
    ...report.byCountry.filter((c) => c.country === null),
  ];
  const rules: Record<string, { name: string; hint: string }> = {
    "ctry.missing": {
      name: t("healthReport.rule.ctryMissing"),
      hint: t("healthReport.rule.ctryMissingHint"),
    },
    "twnnm.missing": {
      name: t("healthReport.rule.twnnmMissing"),
      hint: t("healthReport.rule.twnnmMissingHint", {
        form:
          report.form === "hybrid"
            ? t("healthReport.header.formHybrid")
            : t("healthReport.header.formStructured"),
      }),
    },
  };
  return (
    <>
      <Announce message={headline.replace("\u0000", String(totals.fail))} />
      <p className="mt-6 text-lead" data-testid="headline">
        {totals.fail === 0 ? (
          <WithCode text={headline} />
        ) : (
          <>
            <WithCode text={before ?? ""} />
            <strong className="tabular text-headline">{totals.fail}</strong>
            <WithCode text={after ?? ""} />
          </>
        )}
      </p>
      <dl
        aria-label={t("healthReport.totals.label")}
        className="mt-4 flex flex-col gap-2 md:flex-row md:items-center md:gap-6"
      >
        <div className="flex items-center gap-2">
          <dt className="text-dense text-fg-muted">{t("healthReport.totals.records")}</dt>
          <dd className="tabular font-semibold" data-testid="total-records">
            {totals.records}
          </dd>
        </div>
        <div className="flex items-center gap-2">
          <dt className="sr-only">{t("status.pass.label")}</dt>
          <dd>
            <StatusBadge status="pass" count={totals.pass} />
          </dd>
        </div>
        <div className="flex items-center gap-2">
          <dt className="sr-only">{t("status.fail.label")}</dt>
          <dd>
            <StatusBadge status="fail" count={totals.fail} />
          </dd>
        </div>
      </dl>
      <ul className="mt-4 flex max-w-3xl flex-col gap-2 text-dense text-fg-muted">
        <li className="flex items-start gap-2">
          <IconEmpty aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>
            <WithCode text={t("healthReport.thin.townNote")} />
          </span>
        </li>
        <li className="flex items-start gap-2">
          <IconEmpty aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{t("healthReport.thin.countryNote")}</span>
        </li>
        <li className="flex items-start gap-2">
          <IconReview aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{t("healthReport.thin.noReview")}</span>
        </li>
      </ul>
      <div className="mt-8 grid gap-8 lg:grid-cols-12">
        <section className="lg:col-span-7" aria-labelledby="by-country">
          <h2 id="by-country" className="text-title font-semibold">
            {t("healthReport.country.title")}
          </h2>
          <Table caption={t("healthReport.country.captionThin")} className="mt-2">
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t("healthReport.country.proposedCountry")}</TableHead>
                <TableHead scope="col" numeric>
                  {t("healthReport.country.records")}
                </TableHead>
                <TableHead scope="col" numeric>
                  {t("healthReport.country.pass")}
                </TableHead>
                <TableHead scope="col" numeric>
                  {t("healthReport.country.fail")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {countries.map((c) => (
                <TableRow key={c.country ?? "none"} data-testid="country-row">
                  <TableCell>
                    {c.country === null ? (
                      t("healthReport.country.none")
                    ) : (
                      <CountryCell code={c.country} />
                    )}
                  </TableCell>
                  <TableCell numeric>{c.records}</TableCell>
                  <TableCell numeric>{c.pass}</TableCell>
                  <TableCell numeric>{c.fail}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
        <section className="lg:col-span-5" aria-labelledby="by-rule">
          <h2 id="by-rule" className="text-title font-semibold">
            {t("healthReport.rule.title")}
          </h2>
          <Table caption={t("healthReport.rule.caption", { pack: PACK_REF })} className="mt-2">
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t("healthReport.rule.rule")}</TableHead>
                <TableHead scope="col">{t("healthReport.rule.severity")}</TableHead>
                <TableHead scope="col" numeric>
                  {t("healthReport.rule.recordsFailing")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.byCheck.map((r) => (
                <TableRow key={r.ruleId}>
                  <TableCell>
                    <span className="block font-medium">{rules[r.ruleId]?.name ?? r.ruleId}</span>
                    <code className="block font-code text-cap">{r.ruleId}</code>
                    <span className="block text-cap text-fg-muted">
                      <WithCode text={rules[r.ruleId]?.hint ?? ""} />
                    </span>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status="fail" size="sm" />
                  </TableCell>
                  <TableCell numeric>{r.records}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      </div>
    </>
  );
}

function CountryCell({ code }: { code: string }) {
  const t = useT();
  const [before, after] = t("healthReport.country.nameWithCode", {
    name: countryName(code),
    code: "\u0000",
  }).split("\u0000");
  return (
    <>
      {before}
      <code className="font-code">{code}</code>
      {after}
    </>
  );
}

// ---- Export ------------------------------------------------------------------------------------

function ExportSection({ workspaceId, batch }: { workspaceId: string; batch: Batch }) {
  const t = useT();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<unknown>(undefined);
  const [artefacts, setArtefacts] = useState<ExportArtefact[] | undefined>();
  const firstTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (artefacts) firstTitle.current?.focus();
  }, [artefacts]);

  async function create() {
    setBusy(true);
    setProblem(undefined);
    try {
      const r = await api.createExports(workspaceId, batch.id);
      setArtefacts(r.exports);
      toast(t("export.thin.created"));
    } catch (err) {
      setProblem(err instanceof ApiError ? err.problem : {});
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      id="export"
      aria-labelledby="export-title"
      aria-busy={busy || undefined}
      className="mt-10 border-t border-line pt-6"
    >
      <h2 id="export-title" className="text-title font-semibold">
        {t("export.header.title")}
      </h2>
      <p className="mt-2 max-w-3xl text-body">{t("export.thin.intro")}</p>
      <p className="mt-1 text-dense text-fg-muted">
        <ScopeLine form={batch.form} />
      </p>
      {problem !== undefined ? (
        <div className="mt-3">
          <ErrorState
            problem={problem}
            assertive
            headingLevel={3}
            onRetry={() => void create()}
            retrying={busy}
          />
        </div>
      ) : null}
      {artefacts ? (
        <ol className="mt-4 grid gap-4 lg:grid-cols-2">
          {artefacts.map((a, i) => (
            <ArtefactCard
              key={a.id}
              artefact={a}
              batch={batch}
              workspaceId={workspaceId}
              titleRef={i === 0 ? firstTitle : undefined}
            />
          ))}
        </ol>
      ) : null}
      <div className="mt-4 flex flex-col gap-2">
        <Button
          variant={artefacts ? "secondary" : "primary"}
          loading={busy}
          onClick={() => void create()}
          className="w-full md:w-auto md:self-start"
        >
          {busy
            ? t("export.thin.creating")
            : artefacts
              ? t("export.thin.createAgain")
              : t("export.thin.create")}
        </Button>
        {artefacts ? (
          <p className="text-dense text-fg-muted">{t("export.thin.newEachTime")}</p>
        ) : null}
        <p role="status" className="sr-only">
          {busy ? t("export.thin.creating") : ""}
        </p>
      </div>
      <p className="mt-4 text-dense text-fg-muted">{t("export.thin.retention")}</p>
    </section>
  );
}

function ArtefactCard({
  artefact,
  batch,
  workspaceId,
  titleRef,
}: {
  artefact: ExportArtefact;
  batch: Batch;
  workspaceId: string;
  titleRef: React.RefObject<HTMLHeadingElement | null> | undefined;
}) {
  const t = useT();
  const toast = useToast();
  const titleId = useId();
  const original = artefact.kind === "original";
  const matches = !original || artefact.sha256 === batch.sha256;
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const [gone, setGone] = useState(false);

  async function download() {
    setDownloading(true);
    setError(undefined);
    setGone(false);
    try {
      const { blob, name } = await api.download(workspaceId, batch.id, artefact.id);
      // The bytes received must hash to what the server stored (and, for the original, the upload).
      const got = await sha256Hex(blob);
      if (got !== artefact.sha256) throw new ApiError(0, {});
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
      if (err instanceof ApiError && (err.status === 404 || err.status === 410)) setGone(true);
      else setError(err instanceof ApiError ? err.problem : {});
    } finally {
      setDownloading(false);
    }
  }

  return (
    <li
      aria-labelledby={titleId}
      className="flex flex-col gap-2 rounded-panel border border-line bg-panel p-4"
      data-testid={`artefact-${artefact.kind}`}
    >
      <h3
        id={titleId}
        ref={titleRef}
        tabIndex={-1}
        className="text-lead font-semibold outline-none"
      >
        {original ? t("export.artefact.original") : t("export.artefact.findings")}
      </h3>
      <StatusBadge
        status="pass"
        size="sm"
        label={t("export.artefact.ready")}
        className="self-start"
      />
      <p className="text-dense text-fg-muted">
        {original ? t("export.artefact.originalFormat") : t("export.artefact.findingsFormat")}
      </p>
      <p className="text-dense">
        {original ? (
          t("export.artefact.originalContents")
        ) : (
          <WithCode text={t("export.artefact.findingsContents", { pack: PACK_REF })} />
        )}
      </p>
      {original ? (
        <p className="flex items-start gap-2 text-dense">
          {matches ? (
            <>
              <IconPass aria-hidden="true" className="mt-0.5 shrink-0 text-st-pass" />
              <span data-testid="hash-matches">{t("export.artefact.hashMatches")}</span>
            </>
          ) : (
            <>
              <IconFail aria-hidden="true" className="mt-0.5 shrink-0 text-st-fail" />
              <span>{t("export.artefact.hashDiffers", { batchId: batch.id })}</span>
            </>
          )}
        </p>
      ) : null}
      <p className="text-dense">
        {t("export.artefact.size", { size: formatBytes(artefact.size) })}
      </p>
      <p className="flex flex-wrap items-center gap-1 text-dense">
        <span>{t("export.artefact.sha256")}</span>
        <HashWithCopy
          sha256={artefact.sha256}
          label={t("export.artefact.hashLabel", { hash: shortHash(artefact.sha256) })}
          copyLabel={t("export.artefact.copyHash")}
          copiedMessage={t("export.artefact.hashCopied")}
        />
      </p>
      {gone ? (
        <p role="alert" className="text-dense text-st-fail">
          {t("export.thin.gone")}
        </p>
      ) : null}
      {error !== undefined ? <ErrorState problem={error} assertive headingLevel={4} /> : null}
      {matches ? (
        <Button
          variant={original ? "primary" : "secondary"}
          loading={downloading}
          onClick={() => void download()}
          className="mt-auto w-full md:w-auto md:self-start lg:w-full"
        >
          {downloading
            ? t("export.artefact.downloading")
            : original
              ? t("export.artefact.downloadOriginal")
              : t("export.artefact.downloadFindings")}
        </Button>
      ) : null}
    </li>
  );
}
