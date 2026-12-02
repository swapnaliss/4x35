// Link review `/w/:workspaceId/batches/:batchId/links` (M2-20, docs/design/screens/link-review.md):
// the frame, the breadcrumb and the batch checks; the screen itself is `features/links/LinkReview`.
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { Shell } from "../../../app/Shell";
import { useEndOnUnauthorized } from "../../../app/session";
import { PageHeading, shortHash } from "../../../app/ui";
import { EmptyState } from "../../../components/EmptyState";
import { IconInfo } from "../../../components/icons";
import { LinkReview } from "../../../features/links/LinkReview";
import { useT } from "../../../i18n";
import { ApiError, api } from "../../../lib/api";

export function LinksPage() {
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
  const gone =
    status.error instanceof ApiError &&
    (status.error.status === 404 || status.error.status === 403 || status.error.status === 410);
  const back = (
    <a
      href={`/w/${workspaceId}`}
      className="focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
    >
      {t("links.empty.backToBatches")}
    </a>
  );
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
        { label: t("links.breadcrumb.current") },
      ]}
    >
      {gone ? (
        <div className="flex flex-col gap-4">
          <PageHeading>{t("links.page.title")}</PageHeading>
          <EmptyState icon={<IconInfo />} title={t("links.error.gone")} action={back} />
        </div>
      ) : batch && (batch.format === "csv" || batch.format === "xlsx") ? (
        <div className="flex flex-col gap-4">
          <PageHeading>{t("links.page.title")}</PageHeading>
          <EmptyState
            icon={<IconInfo />}
            title={t("links.empty.notPaymentTitle")}
            body={t("links.empty.notPaymentBody")}
            action={back}
          />
        </div>
      ) : (
        <LinkReview
          workspaceId={workspaceId}
          batchId={batchId}
          batchHash={batch ? shortHash(batch.sha256) : null}
          statusError={status.isError && !gone ? status.error : undefined}
          onRetryStatus={() => void status.refetch()}
        />
      )}
    </Shell>
  );
}
