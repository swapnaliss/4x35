// The 409 panels of record detail (M2-19, record-detail.md "Error"): a version conflict shows the
// person's edit and the latest version side by side for each changed field, with "Load the latest
// version" and "Keep my edit"; an action not possible in the record's current state offers a reload.
// Each panel takes focus on its heading when it appears.
import { useEffect, useRef } from "react";
import { useT } from "../../i18n";
import { IconWarning } from "../icons";
import { Button } from "../ui/Button";

export interface ConflictRow {
  key: string;
  label: string;
  element: string;
  mine: string;
  latest: string;
}

function Heading({ id, children }: { id: string; children: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <h2
      ref={ref}
      id={id}
      tabIndex={-1}
      className="flex items-center gap-2 text-lead font-semibold outline-none"
    >
      <IconWarning className="text-st-warning" />
      {children}
    </h2>
  );
}

export function ConflictPanel({
  rows,
  who,
  now,
  canKeep,
  onLoadLatest,
  onKeep,
}: {
  rows: readonly ConflictRow[];
  /** "This record was changed by … at …", or null when no decision explains the change. */
  who: string | null;
  now: string;
  canKeep: boolean;
  onLoadLatest: () => void;
  onKeep: () => void;
}) {
  const t = useT();
  const empty = t("recordDetail.fields.leftEmpty");
  return (
    <section
      aria-labelledby="rd-conflict-title"
      data-testid="record-conflict"
      className="flex flex-col gap-3 rounded-panel border border-st-warning-line bg-st-warning-bg p-4 text-fg"
    >
      <Heading id="rd-conflict-title">{t("recordDetail.conflict.title")}</Heading>
      <p className="text-dense">
        {who && <>{who} </>}
        {now}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-dense">
          <caption className="mb-1 text-left text-fg-muted">
            {t("recordDetail.conflict.caption")}
          </caption>
          <thead>
            <tr className="border-b border-st-warning-line text-left">
              <th scope="col" className="px-2 py-1">
                {t("recordDetail.fields.field")}
              </th>
              <th scope="col" className="px-2 py-1">
                {t("recordDetail.conflict.yours")}
              </th>
              <th scope="col" className="px-2 py-1">
                {t("recordDetail.conflict.latest")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.key}
                data-testid={`conflict-row-${r.key}`}
                className="border-b border-st-warning-line"
              >
                <th scope="row" className="px-2 py-1 text-left font-medium">
                  {r.label} <span className="font-code text-cap">{r.element}</span>
                </th>
                <td dir="auto" data-testid="conflict-mine" className="px-2 py-1 break-all">
                  {r.mine === "" ? empty : r.mine}
                </td>
                <td dir="auto" data-testid="conflict-latest" className="px-2 py-1 break-all">
                  {r.latest === "" ? empty : r.latest}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canKeep && <p className="text-dense">{t("recordDetail.conflict.keepNote")}</p>}
      <div className="flex flex-col-reverse gap-2 md:flex-row">
        <Button variant="secondary" data-testid="conflict-load-latest" onClick={onLoadLatest}>
          {t("recordDetail.error.loadLatest")}
        </Button>
        {canKeep && (
          <Button data-testid="conflict-keep" onClick={onKeep}>
            {t("recordDetail.error.keepEdit")}
          </Button>
        )}
      </div>
    </section>
  );
}

export function StatePanel({ body, onLoadLatest }: { body: string; onLoadLatest: () => void }) {
  const t = useT();
  return (
    <section
      aria-labelledby="rd-state-title"
      data-testid="record-state-conflict"
      className="flex flex-col gap-3 rounded-panel border border-st-warning-line bg-st-warning-bg p-4 text-fg"
    >
      <Heading id="rd-state-title">{t("recordDetail.conflict.stateTitle")}</Heading>
      <p className="text-dense">{body}</p>
      <Button variant="secondary" className="w-fit" onClick={onLoadLatest}>
        {t("recordDetail.error.loadLatest")}
      </Button>
    </section>
  );
}
