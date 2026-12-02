// The M1-07 export section (docs/design/screens/export.md "Thin slice"), moved unchanged from the
// thin report route when M2-16 replaced that route with the full health report. The findings CSV is
// built over the batch's pack (M2-16) until the export ticket (M2-22) replaces this section.
import { useEffect, useId, useRef, useState } from "react";
import { formatBytes, HashWithCopy, shortHash, useToast, WithCode } from "../../app/ui";
import { useT } from "../../i18n";
import { ApiError, api, type Batch, type ExportArtefact, sha256Hex } from "../../lib/api";
import { ErrorState } from "../ErrorState";
import { IconFail, IconPass } from "../icons";
import { StatusBadge } from "../StatusBadge";
import { Button } from "../ui/Button";

export function ExportSection({ workspaceId, batch }: { workspaceId: string; batch: Batch }) {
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
      // M2-22 builds more artefacts per export; this section shows its two (the screen shows all).
      setArtefacts(r.exports.filter((e) => e.kind === "original" || e.kind === "findings-csv"));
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
      <p className="mt-2 max-w-3xl text-body">{t("healthReport.exportIntro")}</p>
      <p className="mt-1 text-dense text-fg-muted">
        <ScopeLine form={batch.form} pack={`${batch.pack.id}@${batch.pack.version}`} />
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
          <WithCode
            text={t("export.artefact.findingsContents", {
              pack: `${batch.pack.id}@${batch.pack.version}`,
            })}
          />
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

function ScopeLine({ form, pack }: { form: Batch["form"]; pack: string }) {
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
      <code className="font-code">{pack}</code>
      {after}
    </>
  );
}
