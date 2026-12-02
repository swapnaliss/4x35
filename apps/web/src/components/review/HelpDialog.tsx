// The keyboard shortcuts dialog of the review queue (M2-18, review-queue.md "Keyboard map"; `?` or
// the toolbar button), with the provenance legend. The map follows the ticket: j/k move, Enter
// expands, a approves, u marks unknown, e opens the record, x selects, Shift+A selects every
// auto-approvable record in the view, Shift+Enter bulk-approves.
import { type MessageKey, useT } from "../../i18n";
import { PROVENANCE_KINDS } from "../ProvenanceChip";
import { Button } from "../ui/Button";
import { Dialog, DialogClose, DialogContent } from "../ui/Dialog";
import { ProvenanceBadge } from "./ProvenanceBadge";

type K = MessageKey;
/** Each row: groups of keys (a group joined with "+", groups separated by "/"), and the action. */
export const SHORTCUTS: readonly { keys: readonly (readonly K[])[]; action: K }[] = [
  {
    keys: [
      ["reviewQueue.keys.j"],
      ["reviewQueue.keys.k"],
      ["reviewQueue.keys.down"],
      ["reviewQueue.keys.up"],
    ],
    action: "reviewQueue.help.move",
  },
  {
    keys: [
      ["reviewQueue.keys.home"],
      ["reviewQueue.keys.end"],
      ["reviewQueue.keys.pageDown"],
      ["reviewQueue.keys.pageUp"],
    ],
    action: "reviewQueue.help.jump",
  },
  { keys: [["reviewQueue.keys.enter"]], action: "reviewQueue.help.expand" },
  { keys: [["reviewQueue.keys.a"]], action: "reviewQueue.help.approve" },
  { keys: [["reviewQueue.keys.u"]], action: "reviewQueue.help.unknown" },
  { keys: [["reviewQueue.keys.e"]], action: "reviewQueue.help.open" },
  { keys: [["reviewQueue.keys.x"]], action: "reviewQueue.help.select" },
  {
    keys: [["reviewQueue.keys.shift", "reviewQueue.keys.upperA"]],
    action: "reviewQueue.help.selectAuto",
  },
  { keys: [["reviewQueue.keys.shift", "reviewQueue.keys.enter"]], action: "reviewQueue.help.bulk" },
  { keys: [["reviewQueue.keys.esc"]], action: "reviewQueue.help.escape" },
  { keys: [["reviewQueue.keys.question"]], action: "reviewQueue.help.help" },
  { keys: [["reviewQueue.keys.tab"]], action: "reviewQueue.help.tab" },
];

export function HelpDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t("reviewQueue.help.title")}
        description={t("reviewQueue.help.intro")}
        className="max-w-2xl"
        footer={
          <DialogClose asChild>
            <Button>{t("components.dialog.close")}</Button>
          </DialogClose>
        }
      >
        <div data-testid="review-help-dialog" className="flex flex-col gap-4">
          <table className="w-full border-collapse text-body">
            <caption className="sr-only">{t("reviewQueue.help.caption")}</caption>
            <thead>
              <tr className="text-left text-dense text-fg-muted">
                <th scope="col" className="pb-1 font-medium">
                  {t("reviewQueue.help.key")}
                </th>
                <th scope="col" className="pb-1 font-medium">
                  {t("reviewQueue.help.action")}
                </th>
              </tr>
            </thead>
            <tbody>
              {SHORTCUTS.map((s) => (
                <tr key={s.action} className="border-t border-line">
                  <td className="py-1.5 pr-4 align-top">
                    <span className="flex flex-wrap items-center gap-1">
                      {s.keys.map((group, gi) => (
                        <span
                          key={group.join("+")}
                          className="inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          {group.map((k, ki) => (
                            <span key={k} className="inline-flex items-center gap-1">
                              {ki > 0 ? <span className="text-fg-muted">+</span> : null}
                              <kbd className="rounded-chip border border-line-strong bg-panel-raised px-1.5 py-0.5 font-code text-dense">
                                {t(k)}
                              </kbd>
                            </span>
                          ))}
                          {gi < s.keys.length - 1 ? <span className="text-fg-muted">/</span> : null}
                        </span>
                      ))}
                    </span>
                  </td>
                  <td className="py-1.5 align-top">{t(s.action)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <section aria-labelledby="review-help-legend">
            <h3 id="review-help-legend" className="text-dense font-semibold">
              {t("reviewQueue.help.legend")}
            </h3>
            <ul className="mt-2 flex flex-wrap gap-2">
              {PROVENANCE_KINDS.map((k) => (
                <li key={k}>
                  <ProvenanceBadge kind={k} />
                </li>
              ))}
            </ul>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
