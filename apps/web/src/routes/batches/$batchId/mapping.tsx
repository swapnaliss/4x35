// Column mapping `/w/:workspaceId/batches/:batchId/mapping` (M2-05,
// docs/design/screens/upload-and-mapping.md "Column mapping"): the frame and the breadcrumb; the
// screen itself is `features/mapping/MappingScreen`.
import { useParams } from "@tanstack/react-router";
import { Shell } from "../../../app/Shell";
import { MappingScreen } from "../../../features/mapping/MappingScreen";
import { useT } from "../../../i18n";

export function MappingPage() {
  const { workspaceId, batchId } = useParams({ strict: false }) as {
    workspaceId: string;
    batchId: string;
  };
  const t = useT();
  return (
    <Shell
      workspaceId={workspaceId}
      crumbs={[
        { label: t("appShell.breadcrumb.batches"), to: `/w/${workspaceId}` },
        { label: t("mapping.page.title") },
      ]}
    >
      <MappingScreen workspaceId={workspaceId} batchId={batchId} />
    </Shell>
  );
}
