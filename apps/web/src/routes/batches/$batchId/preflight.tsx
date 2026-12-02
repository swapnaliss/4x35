// Pre-flight `/w/:workspaceId/batches/:batchId/preflight` (M2-21, docs/design/screens/preflight.md):
// the frame, the breadcrumb and the batch checks; the screen itself is `features/preflight/Preflight`.
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { Shell } from "../../../app/Shell";
import { useEndOnUnauthorized } from "../../../app/session";
import { PageHeading, shortHash } from "../../../app/ui";
import { EmptyState } from "../../../components/EmptyState";
import { IconInfo } from "../../../components/icons";
import { Preflight } from "../../../features/preflight/Preflight";
import { useT } from "../../../i18n";
import { ApiError, api } from "../../../lib/api";

export function PreflightPage() {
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
        { label: t("preflight.header.title") },
      ]}
    >
      {gone ? (
        <div className="flex flex-col gap-4">
          <PageHeading>{t("preflight.header.title")}</PageHeading>
          <EmptyState
            icon={<IconInfo />}
            title={t("links.error.gone")}
            action={
              <a
                href={`/w/${workspaceId}`}
                className="focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-7"
              >
                {t("links.empty.backToBatches")}
              </a>
            }
          />
        </div>
      ) : (
        <Preflight
          workspaceId={workspaceId}
          batchId={batchId}
          statusError={status.isError && !gone ? status.error : undefined}
          onRetryStatus={() => void status.refetch()}
        />
      )}
    </Shell>
  );
}
