// BeforeAfterBand (M2-16, docs/design/screens/health-report.md "Full report"): the before → after
// headline of the health report, shared with pre-flight (M2-21). It renders counts the API computed
// (every group sums to the record total, property H1) and links each non-zero count to the review
// queue. Confidence and auto-approvable are not accuracy: no percentage is shown.
import type { ReactNode } from "react";
import { formatNumber, WithCode } from "../../app/ui";
import { type MessageKey, useT } from "../../i18n";
import type { HealthCounts, ReviewBucket } from "../../lib/api";
import { cn } from "../../lib/cn";
import { StatusBadge } from "../StatusBadge";

export interface BeforeAfterBandProps {
  counts: HealthCounts;
  /** `<pack>@<version>`, printed in mono inside the sentences. */
  pack: string;
  /** Records still being structured: the band shows counts so far. */
  inProgress?: boolean;
  /** The review queue URL for a filter; omitted = counts are plain text. */
  linkFor?: (filter: Record<string, string>) => string;
  /** Section heading level (2 on the health report). */
  headingId?: string;
}

const REVIEW_ROWS: { bucket: ReviewBucket; label: MessageKey }[] = [
  { bucket: "auto_approvable", label: "healthReport.band.autoApprovable" },
  { bucket: "needs_review", label: "status.review.label" },
  { bucket: "already_valid", label: "healthReport.band.alreadyValid" },
  { bucket: "reviewed", label: "healthReport.band.reviewed" },
  { bucket: "pending", label: "healthReport.band.pending" },
];

function Sentence({ text, fail }: { text: string; fail: number }) {
  // The fail number sits inside the sentence in the large tabular style.
  const n = formatNumber(fail);
  const at = text.indexOf(n);
  if (at < 0) return <WithCode text={text} />;
  return (
    <>
      <WithCode text={text.slice(0, at)} />
      <span className="tabular text-headline font-semibold">{n}</span>
      <WithCode text={text.slice(at + n.length)} />
    </>
  );
}

export function BeforeAfterBand({
  counts,
  pack,
  inProgress,
  linkFor,
  headingId = "health-band-title",
}: BeforeAfterBandProps) {
  const t = useT();
  const total = counts.records;
  const pending = counts.after.pending;
  const beforeText =
    counts.before.fail === 0
      ? t("healthReport.band.beforeNone", { pack })
      : t("healthReport.band.beforeSentence", {
          fail: formatNumber(counts.before.fail),
          total: formatNumber(total),
          pack,
        });
  const afterText =
    counts.after.fail === 0 && pending === 0
      ? t("healthReport.band.afterNone", { pack })
      : t("healthReport.band.afterSentence", {
          fail: formatNumber(counts.after.fail),
          total: formatNumber(total),
          pack,
        });

  const count = (
    testId: string,
    n: number,
    group: string,
    label: string,
    status: string,
  ): ReactNode => {
    const text = formatNumber(n);
    if (n === 0 || !linkFor) {
      return (
        <span data-testid={testId} className="tabular">
          {text}
        </span>
      );
    }
    return (
      <a
        data-testid={testId}
        href={linkFor({ status })}
        aria-label={t("healthReport.band.countLink", { group, label, count: text })}
        className="focus-ring tabular inline-flex min-h-target items-center justify-end rounded-chip px-1 text-accent underline lg:min-h-6"
      >
        {text}
      </a>
    );
  };

  const beforeTitle = t("healthReport.band.beforeTitle");
  const afterTitle = t("healthReport.band.afterTitle");
  const reviewTitle = t("healthReport.band.reviewTitle");

  return (
    <section aria-labelledby={headingId} className="mt-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={headingId} className="text-title font-semibold">
          {t("healthReport.band.title")}
        </h2>
        {inProgress ? (
          <span data-testid="health-so-far">
            <StatusBadge status="running" label={t("healthReport.band.soFar")} />
          </span>
        ) : null}
      </div>
      <p data-testid="health-before-sentence" className="mt-3 max-w-4xl text-body">
        <Sentence text={beforeText} fail={counts.before.fail} />
      </p>
      <p data-testid="health-after-sentence" className="mt-2 max-w-4xl text-body">
        <Sentence text={afterText} fail={counts.after.fail} />
        {pending > 0 ? (
          <>
            {" "}
            {t("healthReport.band.afterPending", {
              pending: formatNumber(pending),
              total: formatNumber(total),
            })}
          </>
        ) : null}
      </p>
      {inProgress ? (
        <p className="mt-1 text-dense text-fg-muted">{t("healthReport.progress.countsChanging")}</p>
      ) : null}

      <div className="mt-4 grid gap-4 md:grid-cols-[5fr_auto_5fr] lg:grid-cols-[3fr_auto_4fr_auto_4fr]">
        <Group
          title={beforeTitle}
          caption={t("healthReport.band.beforeCaption")}
          total={total}
          totalTestId="health-total"
          bar={[counts.before.pass, counts.before.fail, 0]}
        >
          <Row badge={<StatusBadge status="pass" />}>
            {count(
              "health-before-pass",
              counts.before.pass,
              beforeTitle,
              t("status.pass.label"),
              "before_pass",
            )}
          </Row>
          <Row badge={<StatusBadge status="fail" />}>
            {count(
              "health-before-fail",
              counts.before.fail,
              beforeTitle,
              t("status.fail.label"),
              "before_fail",
            )}
          </Row>
        </Group>
        <Arrow />
        <Group
          title={afterTitle}
          caption={t("healthReport.band.afterCaption")}
          total={total}
          bar={[counts.after.pass, counts.after.fail, pending]}
        >
          <Row badge={<StatusBadge status="pass" />}>
            {count(
              "health-after-pass",
              counts.after.pass,
              afterTitle,
              t("status.pass.label"),
              "after_pass",
            )}
          </Row>
          <Row badge={<StatusBadge status="fail" />}>
            {count(
              "health-after-fail",
              counts.after.fail,
              afterTitle,
              t("status.fail.label"),
              "after_fail",
            )}
          </Row>
          <Row
            badge={<StatusBadge status="running" label={t("healthReport.band.stillStructuring")} />}
          >
            {count(
              "health-after-pending",
              pending,
              afterTitle,
              t("healthReport.band.stillStructuring"),
              "pending",
            )}
          </Row>
        </Group>
        <div aria-hidden="true" className="hidden border-l border-line lg:block" />
        <Group
          title={reviewTitle}
          caption={t("healthReport.band.reviewCaption")}
          total={total}
          className="md:col-span-3 lg:col-span-1"
        >
          {REVIEW_ROWS.map(({ bucket, label }) => (
            <Row
              key={bucket}
              badge={
                bucket === "needs_review" ? (
                  <StatusBadge status="review" />
                ) : (
                  <span className="text-dense">{t(label)}</span>
                )
              }
            >
              {count(
                `health-review-${bucket}`,
                counts.review[bucket],
                reviewTitle,
                t(label),
                bucket,
              )}
            </Row>
          ))}
        </Group>
      </div>

      <div className="mt-4 flex max-w-4xl flex-col gap-1 text-dense text-fg-muted">
        <p>
          <WithCode text={t("healthReport.band.failDefinition", { pack })} />
        </p>
        <p>{t("healthReport.band.reviewNote")}</p>
        <details className="mt-1">
          <summary className="focus-ring min-h-target cursor-pointer rounded-chip py-2 text-fg underline lg:min-h-6 lg:py-0">
            {t("healthReport.band.definitions")}
          </summary>
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-5">
            <li>{t("healthReport.band.defAutoApprovable")}</li>
            <li>{t("healthReport.band.defNeedsReview")}</li>
            <li>
              <WithCode text={t("healthReport.band.defAlreadyValid", { pack })} />
            </li>
            <li>{t("healthReport.band.defReviewed")}</li>
            <li>{t("healthReport.band.defPending")}</li>
          </ul>
        </details>
      </div>
    </section>
  );
}

export function Group({
  title,
  caption,
  total,
  totalTestId,
  bar,
  barColours,
  totalLabel,
  footer,
  className,
  children,
}: {
  title: string;
  /** M2-21: a node, so pre-flight can set `<pack>@<version>` in mono. */
  caption: ReactNode;
  total: number;
  totalTestId?: string;
  bar?: [number, number, number];
  /** M2-21: the bar's three segment colours (default pass, fail, running). */
  barColours?: [string, string, string];
  /** M2-21: the total line, already translated (default "{{total}} records"). */
  totalLabel?: string;
  /** M2-21: a line under the total (pre-flight's schema check of the corrected file). */
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <section className={cn("rounded-panel border border-line bg-panel p-4", className)}>
      <h3 className="text-body font-semibold">{title}</h3>
      <p className="text-dense text-fg-muted">{caption}</p>
      {bar ? <Bar parts={bar} {...(barColours ? { colours: barColours } : {})} /> : null}
      <dl className="mt-3 flex flex-col gap-1">{children}</dl>
      <p className="mt-2 border-t border-line pt-2 text-dense text-fg-muted">
        <span data-testid={totalTestId}>
          {totalLabel ?? t("healthReport.band.total", { total: formatNumber(total) })}
        </span>
      </p>
      {footer ? <div className="mt-2 border-t border-line pt-2">{footer}</div> : null}
    </section>
  );
}

export function Row({ badge, children }: { badge: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-target items-center justify-between gap-3 lg:min-h-7">
      <dt>{badge}</dt>
      <dd className="text-body">{children}</dd>
    </div>
  );
}

/** Decorative stacked bar: pass, fail, running. The numbers beside it are the data. */
export function Bar({
  parts,
  colours = ["bg-st-pass-line", "bg-st-fail-line", "bg-st-running-line"],
}: {
  parts: [number, number, number];
  colours?: [string, string, string];
}) {
  const sum = parts.reduce((a, b) => a + b, 0);
  if (sum === 0) return null;
  return (
    <div aria-hidden="true" className="mt-3 flex h-2 w-full gap-0.5 overflow-hidden rounded-chip">
      {parts.map((n, i) =>
        n === 0 ? null : (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed positional segments
            key={i}
            className={colours[i]}
            style={{ flexGrow: n, flexBasis: 0 }}
          />
        ),
      )}
    </div>
  );
}

export function Arrow() {
  return (
    <div aria-hidden="true" className="flex items-center justify-center text-fg-muted">
      <svg
        aria-hidden="true"
        width="16"
        height="16"
        viewBox="0 0 16 16"
        className="rotate-90 md:rotate-0"
        fill="none"
      >
        <path d="M2 8h11M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </div>
  );
}
