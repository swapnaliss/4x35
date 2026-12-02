// Accuracy (M3-07, docs/design/screens/accuracy.md). Public: no session. Publishes the committed
// evaluation report served by `GET /api/v1/accuracy`: the deterministic pipeline on the hand-labelled
// set first (per country, with n), then the synthetic set, then the AI-assisted results as a separate
// block that is never combined with the figures above. The hand-labelled reference label lives in one
// key (`accuracy.reference.handLabelled`) and is interpolated everywhere else.
import { useQuery } from "@tanstack/react-query";
import { Fragment, type ReactNode, useEffect, useId, useRef } from "react";
import {
  DateText,
  legalProblem,
  OnThisPage,
  PublicFrame,
  Section,
  useRetryWhenOnline,
  useSlow,
} from "../app/public";
import { PageHeading } from "../app/ui";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { IconInfo } from "../components/icons";
import { Skeleton } from "../components/ui/Skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/ui/Table";
import {
  byCountryName,
  COMMIT_URL,
  commitParts,
  countryName,
  formatCount,
  formatPct,
  isSupported,
  splitDuration,
} from "../features/accuracy/format";
import { i18n, type MessageKey, type MessageValues, useT } from "../i18n";
import {
  type Accuracy,
  type AccuracyCountryRow,
  type AccuracyFormResult,
  type AccuracyMetrics,
  type AccuracyRate,
  type AccuracyReport,
  type AccuracySetReport,
  request,
} from "../lib/api";
import { cn } from "../lib/cn";

export const ACCURACY_KEY = ["accuracy"] as const;
const TIMEOUT_MS = 15_000;

function useAccuracy() {
  return useQuery({
    queryKey: ACCURACY_KEY,
    queryFn: async () => {
      const res = await request("/api/v1/accuracy", { signal: AbortSignal.timeout(TIMEOUT_MS) });
      return (await res.json()) as Accuracy;
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
}

type T = ReturnType<typeof useT>;

const CODE = "font-code text-[0.95em]";
const MUTED = "text-dense text-fg-muted";
const LINK =
  "focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-6";

function Code({ children }: { children: ReactNode }) {
  return (
    <code translate="no" className={CODE}>
      {children}
    </code>
  );
}

/**
 * A translated string with React nodes in place of some values, and `<code>` in the copy rendered as
 * a `code` element. No string is concatenated: the message decides where each piece goes.
 */
function Rich({
  k,
  values = {},
  nodes = {},
}: {
  k: MessageKey;
  values?: MessageValues;
  nodes?: Record<string, ReactNode>;
}) {
  const t = useT();
  const names = Object.keys(nodes);
  const slots = Object.fromEntries(names.map((n, i) => [n, `\uE000${i}\uE000`]));
  const text = t(k, { ...values, ...slots });
  const parts = text.split(/(<code>[\s\S]*?<\/code>|\uE000\d+\uE000)/);
  return (
    <>
      {parts.map((part, i) => {
        const key = `${i}`;
        if (part.startsWith("<code>"))
          return <Code key={key}>{part.slice("<code>".length, -"</code>".length)}</Code>;
        const slot = /^\uE000(\d+)\uE000$/.exec(part);
        if (slot) return <Fragment key={key}>{nodes[names[Number(slot[1])] ?? ""]}</Fragment>;
        return part ? <Fragment key={key}>{part}</Fragment> : null;
      })}
    </>
  );
}

/** Ids (pack ids, element names) in `code`, joined by the locale's list format. */
function CodeList({ items }: { items: readonly string[] }) {
  const parts = new Intl.ListFormat(i18n.language, { type: "conjunction" }).formatToParts(items);
  // Keyed by character offset: the list is static, and an offset is unique within it.
  let offset = 0;
  const keyed = parts.map((p) => {
    const at = offset;
    offset += p.value.length;
    return { ...p, at };
  });
  return (
    <>
      {keyed.map((p) =>
        p.type === "element" ? (
          <Code key={p.at}>{p.value}</Code>
        ) : (
          <Fragment key={p.at}>{p.value}</Fragment>
        ),
      )}
    </>
  );
}

// --- Data ids to copy -------------------------------------------------------------------------

function referenceLabel(t: T, kind: string): string {
  if (kind === "claude-draft-owner-sample-reviewed") return t("accuracy.reference.handLabelled");
  if (kind === "generator") return t("accuracy.reference.generator");
  return t("accuracy.reference.unknown", { kind });
}

function formName(t: T, form: string): string {
  if (form === "structured") return t("accuracy.form.structured");
  if (form === "hybrid") return t("accuracy.form.hybrid");
  return form;
}

function FormName({ form }: { form: string }) {
  const t = useT();
  return form === "structured" || form === "hybrid" ? formName(t, form) : <Code>{form}</Code>;
}

function setTitle(t: T, set: AccuracySetReport): string {
  return t(set.id === "synthetic" ? "accuracy.synthetic.title" : "accuracy.handLabelled.title");
}

// --- Figures ----------------------------------------------------------------------------------

/** A rate: the percentage, then its count line ("37 of 40 addresses"). */
function RateValue({
  rate,
  unit,
  big,
}: {
  rate: AccuracyRate;
  unit: "fields" | "addresses";
  big?: boolean;
}) {
  const t = useT();
  const counts = { count: formatCount(rate.count), of: formatCount(rate.of) };
  return (
    <>
      <span className={cn("block tabular", big && "text-title font-semibold")}>
        {rate.pct === null ? t("accuracy.rate.noCases") : formatPct(rate.pct)}
      </span>
      <span className={cn("block tabular", MUTED)}>
        {t(unit === "fields" ? "accuracy.rate.ofFields" : "accuracy.rate.ofAddresses", counts)}
      </span>
    </>
  );
}

type RateKey = "fieldExact" | "allMandatoryCorrect" | "autoApprovable" | "autoApprovablePrecision";
const RATES: readonly { key: RateKey; label: MessageKey; unit: "fields" | "addresses" }[] = [
  { key: "fieldExact", label: "accuracy.metric.fieldExact", unit: "fields" },
  { key: "allMandatoryCorrect", label: "accuracy.metric.allMandatory", unit: "addresses" },
  { key: "autoApprovable", label: "accuracy.metric.autoApprovable", unit: "addresses" },
  { key: "autoApprovablePrecision", label: "accuracy.metric.precision", unit: "addresses" },
];

function Summary({ total, label }: { total: AccuracyMetrics; label: string }) {
  const t = useT();
  const item = (term: string, value: ReactNode, key: string) => (
    <div key={key} className="flex flex-col gap-0.5">
      <dt className={MUTED}>{term}</dt>
      <dd>{value}</dd>
    </div>
  );
  return (
    <dl aria-label={label} className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3">
      {item(
        t("accuracy.metric.n"),
        <span className="block text-title font-semibold tabular">{formatCount(total.n)}</span>,
        "n",
      )}
      {RATES.map((r) =>
        item(t(r.label), <RateValue rate={total[r.key]} unit={r.unit} big />, r.key),
      )}
      {item(
        t("accuracy.metric.invented"),
        <span className="block text-title font-semibold tabular">
          {formatCount(total.invented)}
        </span>,
        "invented",
      )}
    </dl>
  );
}

function SmallSampleTag({ min }: { min: number }) {
  const t = useT();
  return (
    <span className="inline-flex items-center gap-1 rounded-chip border border-line-strong px-1.5 py-0.5 text-cap font-medium">
      <IconInfo />
      <span aria-hidden="true">{t("accuracy.country.smallSample")}</span>
      <span className="sr-only">
        {t("accuracy.country.smallSampleName", { min: formatCount(min) })}
      </span>
    </span>
  );
}

function CountryNotes({ notes }: { notes: readonly string[] }) {
  const t = useT();
  return (
    <>
      {notes.map((n) => (
        <span key={n} className={cn("block font-normal", MUTED)}>
          {n === "partial-postcode" ? (
            t("accuracy.note.partialPostcode")
          ) : (
            <Rich k="accuracy.note.unknown" nodes={{ id: <Code>{n}</Code> }} />
          )}
        </span>
      ))}
    </>
  );
}

function CountryLabel({ code }: { code: string }) {
  const name = countryName(code);
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2">
      {name ? <span>{name}</span> : null}
      <span>
        <Code>{code}</Code>
      </span>
    </span>
  );
}

function CountryExtras({ row, min }: { row: AccuracyCountryRow; min: number }) {
  return (
    <>
      {row.smallSample ? (
        <span className="mt-1 block">
          <SmallSampleTag min={min} />
        </span>
      ) : null}
      <CountryNotes notes={row.notes} />
    </>
  );
}

function CountryTable({
  rows,
  caption,
  min,
}: {
  rows: readonly AccuracyCountryRow[];
  caption: string;
  min: number;
}) {
  const t = useT();
  const cardsCaption = useId();
  const sorted = byCountryName(rows);
  return (
    <>
      <div className="hidden sm:block">
        <Table caption={caption}>
          <TableHeader>
            <TableRow>
              <TableHead className="w-40">{t("accuracy.table.country")}</TableHead>
              <TableHead numeric className="w-12">
                {t("accuracy.table.n")}
              </TableHead>
              {RATES.map((r) => (
                <TableHead key={r.key} numeric>
                  {t(r.label)}
                </TableHead>
              ))}
              <TableHead numeric>{t("accuracy.metric.invented")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((row) => (
              <TableRow key={row.country} data-country={row.country}>
                <th scope="row" className="px-3 py-2 text-left align-top font-normal text-fg">
                  <CountryLabel code={row.country} />
                  <CountryExtras row={row} min={min} />
                </th>
                <TableCell numeric>{formatCount(row.n)}</TableCell>
                {RATES.map((r) => (
                  <TableCell key={r.key} numeric>
                    <RateValue rate={row[r.key]} unit={r.unit} />
                  </TableCell>
                ))}
                <TableCell numeric>{formatCount(row.invented)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="sm:hidden">
        <p id={cardsCaption} className={MUTED}>
          {caption}
        </p>
        <ul aria-labelledby={cardsCaption} className="mt-2 flex flex-col divide-y divide-line">
          {sorted.map((row) => (
            <li key={row.country} className="py-3">
              <div className="flex items-baseline justify-between gap-3">
                <CountryLabel code={row.country} />
                <span className="tabular">{t("accuracy.card.n", { n: formatCount(row.n) })}</span>
              </div>
              <CountryExtras row={row} min={min} />
              <dl className="mt-2 flex flex-col gap-2">
                {RATES.map((r) => (
                  <div key={r.key} className="grid grid-cols-2 gap-3">
                    <dt className={MUTED}>{t(r.label)}</dt>
                    <dd className="text-right">
                      <RateValue rate={row[r.key]} unit={r.unit} />
                    </dd>
                  </div>
                ))}
                <div className="grid grid-cols-2 gap-3">
                  <dt className={MUTED}>{t("accuracy.metric.invented")}</dt>
                  <dd className="text-right tabular">{formatCount(row.invented)}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

/** One form's figures: heading, scored fields, summary and the per-country table. */
function FormBlock({
  set,
  form,
  llm,
  min,
  level,
}: {
  set: AccuracySetReport;
  form: AccuracyFormResult;
  llm: boolean;
  min: number;
  level: 3 | 4;
}) {
  const t = useT();
  const Heading = `h${level}` as const;
  const values = {
    set: setTitle(t, set),
    form: formName(t, form.form),
    reference: referenceLabel(t, set.reference.kind),
  };
  return (
    <div className="mt-3 flex flex-col gap-3" data-form={form.form}>
      <Heading className="font-semibold">
        <FormName form={form.form} />
      </Heading>
      <p className={MUTED}>
        <Rich k="accuracy.form.scored" nodes={{ elements: <CodeList items={form.elements} /> }} />
      </p>
      {form.notScored.length > 0 ? (
        <p className={cn("flex items-start gap-2", MUTED)}>
          <IconInfo className="mt-0.5 shrink-0" />
          <span>
            <Rich
              k="accuracy.form.notScored"
              nodes={{ elements: <CodeList items={form.notScored} /> }}
            />
          </span>
        </p>
      ) : null}
      <Summary
        total={form.total}
        label={t(llm ? "accuracy.llm.summaryLabel" : "accuracy.summary.label", values)}
      />
      {form.countries.length > 0 ? (
        <CountryTable
          rows={form.countries}
          caption={t(llm ? "accuracy.llm.tableCaption" : "accuracy.table.caption", values)}
          min={min}
        />
      ) : (
        <p>{t("accuracy.table.noCountries")}</p>
      )}
    </div>
  );
}

function ReferenceBlock({ set }: { set: AccuracySetReport }) {
  const t = useT();
  const { kind, labelledBy, ownerReviewedSample } = set.reference;
  const known = kind === "claude-draft-owner-sample-reviewed" || kind === "generator";
  return (
    <div>
      <p>
        <strong>{t("accuracy.reference.term")}</strong>{" "}
        {known ? (
          referenceLabel(t, kind)
        ) : (
          <Rich k="accuracy.reference.unknown" nodes={{ kind: <Code>{kind}</Code> }} />
        )}
      </p>
      {kind === "claude-draft-owner-sample-reviewed" ? (
        <p className={MUTED}>
          {t("accuracy.reference.handLabelledDrafted", {
            drafted: formatCount(labelledBy["claude-draft"] ?? 0),
          })}
          {ownerReviewedSample !== null ? (
            <>
              {" "}
              {t("accuracy.reference.handLabelledSample", {
                sample: formatCount(ownerReviewedSample),
              })}
            </>
          ) : null}
        </p>
      ) : kind === "generator" ? (
        <p className={MUTED}>{t("accuracy.reference.generatorDetail")}</p>
      ) : null}
    </div>
  );
}

function SetSection({ report, set }: { report: AccuracyReport; set: AccuracySetReport }) {
  const t = useT();
  const synthetic = set.id === "synthetic";
  return (
    <Section id={set.id} title={setTitle(t, set)}>
      <p>{t(synthetic ? "accuracy.synthetic.lead" : "accuracy.handLabelled.lead")}</p>
      <p>
        <Rich
          k={synthetic ? "accuracy.synthetic.about" : "accuracy.handLabelled.about"}
          values={{
            n: formatCount(set.n),
            countries: formatCount(set.countries),
            version: set.version,
            source: set.source,
          }}
        />
      </p>
      <ReferenceBlock set={set} />
      {set.deterministic.forms.length === 0 ? (
        <p>{t("accuracy.set.noForms")}</p>
      ) : (
        set.deterministic.forms.map((f) => (
          <FormBlock
            key={f.form}
            set={set}
            form={f}
            llm={false}
            min={report.smallSampleBelow}
            level={3}
          />
        ))
      )}
    </Section>
  );
}

function LlmSection({ report }: { report: AccuracyReport }) {
  const t = useT();
  const sets = [report.handLabelled, report.synthetic];
  return (
    <Section id="ai-assisted" title={t("accuracy.llm.title")}>
      <p>{t("accuracy.llm.lead")}</p>
      {sets.map((set) => (
        <div key={set.id} className="mt-3 flex flex-col gap-3" data-llm-set={set.id}>
          <h3 className="font-semibold">
            {t(
              set.id === "synthetic"
                ? "accuracy.llm.syntheticTitle"
                : "accuracy.llm.handLabelledTitle",
            )}
          </h3>
          {set.llmAssisted.status !== "measured" ? (
            <div
              role="note"
              className="flex items-start gap-2 rounded-panel border border-line bg-panel-raised p-4"
            >
              <IconInfo className="mt-1 shrink-0" />
              <p>
                <strong>{t("accuracy.llm.notMeasured")}</strong> {t("accuracy.llm.notMeasuredBody")}
              </p>
            </div>
          ) : set.llmAssisted.forms.length === 0 ? (
            <p>{t("accuracy.set.noForms")}</p>
          ) : (
            set.llmAssisted.forms.map((f) => (
              <FormBlock
                key={f.form}
                set={set}
                form={f}
                llm
                min={report.smallSampleBelow}
                level={4}
              />
            ))
          )}
        </div>
      ))}
    </Section>
  );
}

// --- Report line, key facts, about ------------------------------------------------------------

function CommitText({ commit }: { commit: string }) {
  const t = useT();
  const { short, linkable } = commitParts(commit);
  if (!linkable) return <Code>{short}</Code>;
  return (
    <a
      href={`${COMMIT_URL}${commit}`}
      aria-label={t("accuracy.meta.commitLinkName", { commit: short })}
      className={LINK}
    >
      <Code>{short}</Code>
    </a>
  );
}

function ReportLine({ report }: { report: AccuracyReport }) {
  const t = useT();
  const pair = (term: string, value: ReactNode) => (
    <div className="flex flex-wrap items-center gap-x-1">
      <dt>{term}</dt>
      <dd className="text-fg">{value}</dd>
    </div>
  );
  return (
    <dl
      aria-label={t("accuracy.meta.label")}
      className={cn("mt-3 flex flex-col gap-x-4 sm:flex-row sm:flex-wrap", MUTED)}
    >
      {pair(t("accuracy.meta.date"), <DateText iso={report.commitDate} />)}
      {pair(t("accuracy.meta.commit"), <CommitText commit={report.commit} />)}
      {pair(t("accuracy.meta.checkedAgainst"), <CodeList items={report.checkedAgainst} />)}
    </dl>
  );
}

function FactRow({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:grid sm:grid-cols-[180px_1fr] sm:gap-4">
      <dt className={MUTED}>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function PipelineValue({ id, on, off }: { id: string; on: MessageKey; off: MessageKey }) {
  const t = useT();
  if (id === "on") return <>{t(on)}</>;
  if (id === "off") return <>{t(off)}</>;
  return <Code>{id}</Code>;
}

function TimeToClear({ time }: { time: Accuracy["timeToClear500Rows"] }) {
  const t = useT();
  if (!time) return <span className="text-fg-muted">{t("accuracy.facts.timeNotMeasured")}</span>;
  const { minutes, seconds } = splitDuration(time.seconds);
  const duration =
    minutes === 0
      ? t("accuracy.duration.seconds", { seconds: formatCount(seconds) })
      : t("accuracy.duration.minutesSeconds", {
          minutes: formatCount(minutes),
          seconds: formatCount(seconds),
        });
  return <>{t("accuracy.facts.timeMeasured", { duration })}</>;
}

const PANEL = "mt-4 rounded-panel border border-line bg-panel p-4";

function KeyFacts({
  report,
  time,
}: {
  report: AccuracyReport;
  time: Accuracy["timeToClear500Rows"];
}) {
  const t = useT();
  return (
    <dl aria-label={t("accuracy.facts.label")} className={cn(PANEL, "flex flex-col gap-3")}>
      <FactRow term={t("accuracy.facts.pipeline")}>
        <ul>
          <li>{t("accuracy.pipeline.rules")}</li>
          <li>
            <PipelineValue
              id={report.pipeline.dataset}
              on="accuracy.pipeline.datasetOn"
              off="accuracy.pipeline.datasetOff"
            />
          </li>
          <li>
            <PipelineValue
              id={report.pipeline.llm}
              on="accuracy.pipeline.llmOn"
              off="accuracy.pipeline.llmOff"
            />
          </li>
        </ul>
      </FactRow>
      <FactRow term={t("accuracy.facts.invented")}>
        {t("accuracy.facts.inventedValue", {
          handLabelled: formatCount(report.handLabelled.invented),
          synthetic: formatCount(report.synthetic.invented),
        })}
      </FactRow>
      <FactRow term={t("accuracy.facts.timeToClear")}>
        <TimeToClear time={time} />
      </FactRow>
    </dl>
  );
}

function AboutReport({ report }: { report: AccuracyReport }) {
  const t = useT();
  return (
    <Section id="report" title={t("accuracy.report.title")}>
      <dl className="flex flex-col gap-3">
        <FactRow term={t("accuracy.meta.commit")}>
          <Code>{report.commit}</Code>
        </FactRow>
        <FactRow term={t("accuracy.meta.date")}>
          <DateText iso={report.commitDate} />
        </FactRow>
        <FactRow term={t("accuracy.meta.checkedAgainst")}>
          <CodeList items={report.checkedAgainst} />
        </FactRow>
        <FactRow term={t("accuracy.report.transformTable")}>
          <Code>{report.transformTable}</Code>
        </FactRow>
        <FactRow term={t("accuracy.report.autoApprovableRule")}>
          <Code>{report.autoApprovableRule}</Code>
        </FactRow>
        <FactRow term={t("accuracy.report.threshold")}>
          {report.threshold === null ? (
            t("accuracy.report.thresholdNone")
          ) : (
            <span className="tabular">{formatCount(report.threshold)}</span>
          )}
        </FactRow>
        <FactRow term={t("accuracy.report.format")}>
          {t("accuracy.report.formatValue", { version: report.schemaVersion })}
        </FactRow>
      </dl>
      <p className={MUTED}>{t("accuracy.report.generated")}</p>
    </Section>
  );
}

/** Static: renders from the bundle in every state; data fills `{{pack}}` and `{{min}}` when known. */
function Definitions({ report }: { report: AccuracyReport | undefined }) {
  const t = useT();
  const pack = report?.checkedAgainst[0];
  const packNode = pack ? <Code>{pack}</Code> : t("accuracy.definitions.packFallback");
  const rows: [string, ReactNode][] = [
    [t("accuracy.metric.n"), t("accuracy.definitions.n")],
    [t("accuracy.definitions.referenceTerm"), t("accuracy.definitions.reference")],
    [t("accuracy.metric.fieldExact"), t("accuracy.definitions.fieldExact")],
    [
      t("accuracy.metric.allMandatory"),
      <Rich key="m" k="accuracy.definitions.allMandatory" nodes={{ pack: packNode }} />,
    ],
    [
      t("accuracy.metric.autoApprovable"),
      <Rich key="a" k="accuracy.definitions.autoApprovable" nodes={{ pack: packNode }} />,
    ],
    [t("accuracy.metric.precision"), t("accuracy.definitions.precision")],
    [t("accuracy.metric.invented"), t("accuracy.definitions.invented")],
    [
      t("accuracy.country.smallSample"),
      report
        ? t("accuracy.definitions.smallSample", { min: formatCount(report.smallSampleBelow) })
        : t("accuracy.definitions.smallSampleFallback"),
    ],
    [t("accuracy.definitions.notScoredTerm"), t("accuracy.definitions.notScored")],
  ];
  return (
    <Section id="definitions" title={t("accuracy.definitions.title")}>
      <dl className="flex flex-col gap-3">
        {rows.map(([term, def]) => (
          <div key={term}>
            <dt className="font-semibold">{term}</dt>
            <dd>{def}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

// --- States -----------------------------------------------------------------------------------

function SkeletonSet({ id, title, caption }: { id: string; title: string; caption?: string }) {
  return (
    <Section id={id} title={title} busy>
      {caption ? <p className={MUTED}>{caption}</p> : null}
      <Skeleton variant="text" className="w-3/4" />
      <Skeleton variant="text" className="w-1/2" />
      <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="flex flex-col gap-2">
            <Skeleton variant="text" className="w-2/3" />
            <Skeleton variant="block" className="h-7 w-1/2" />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} variant="row" />
        ))}
      </div>
    </Section>
  );
}

function Loading({ slow }: { slow: boolean }) {
  const t = useT();
  return (
    <>
      <SkeletonSet
        id="hand-labelled"
        title={t("accuracy.handLabelled.title")}
        caption={t(slow ? "publicPage.loading.slow" : "accuracy.loading")}
      />
      <SkeletonSet id="synthetic" title={t("accuracy.synthetic.title")} />
      <Section id="ai-assisted" title={t("accuracy.llm.title")} busy>
        <p>{t("accuracy.llm.lead")}</p>
        <Skeleton variant="block" className="h-16 w-full" />
      </Section>
    </>
  );
}

const ALL_SECTIONS = ["hand-labelled", "synthetic", "ai-assisted", "definitions", "report"];

export function AccuracyPage() {
  const t = useT();
  const q = useAccuracy();
  const slow = useSlow(q.isPending);
  const offline = useRetryWhenOnline(q.isError, q.refetch);
  const retried = useRef(false);
  useEffect(() => {
    if (q.isSuccess && retried.current) {
      retried.current = false;
      document.getElementById("hand-labelled-h")?.focus();
    }
  }, [q.isSuccess]);

  const titles: Record<string, string> = {
    "hand-labelled": t("accuracy.handLabelled.title"),
    synthetic: t("accuracy.synthetic.title"),
    "ai-assisted": t("accuracy.llm.title"),
    definitions: t("accuracy.definitions.title"),
    report: t("accuracy.report.title"),
  };
  const raw = q.data?.report;
  const report = raw && isSupported(raw) ? raw : undefined;
  const shown = report
    ? ALL_SECTIONS
    : q.isPending
      ? ALL_SECTIONS.filter((id) => id !== "report")
      : ["definitions"];
  const links = shown.map((id) => ({ id, label: titles[id] ?? id }));

  let top: ReactNode = null;
  let sets: ReactNode = null;
  let about: ReactNode = null;
  if (q.isPending) {
    top = (
      <>
        <Skeleton variant="text" className="mt-3 w-2/3" />
        <p className="mt-4">{t("accuracy.page.intro")}</p>
        <div aria-busy="true" className={cn(PANEL, "flex flex-col gap-3")}>
          <Skeleton variant="text" className="w-3/4" />
          <Skeleton variant="text" className="w-2/3" />
          <Skeleton variant="text" className="w-1/2" />
        </div>
      </>
    );
    sets = <Loading slow={slow} />;
  } else if (q.isError) {
    top = (
      <>
        <p className="mt-4">{t("accuracy.page.intro")}</p>
        <ErrorState
          className="mt-4"
          problem={{
            ...(legalProblem(q.error) as object),
            title: t("accuracy.error.title"),
          }}
          lead={t("accuracy.error.body")}
          offline={offline}
          retrying={q.isFetching}
          onRetry={() => {
            retried.current = true;
            void q.refetch();
          }}
        />
      </>
    );
  } else if (raw && !report) {
    top = (
      <>
        <p className="mt-4">{t("accuracy.page.intro")}</p>
        <ErrorState
          className="mt-4"
          problem={{
            title: t("accuracy.error.unsupportedTitle"),
            detail: t("accuracy.error.unsupported", { version: raw.schemaVersion }),
          }}
        />
      </>
    );
  } else if (!report) {
    const time = q.data.timeToClear500Rows;
    top = (
      <>
        <p className="mt-4">{t("accuracy.page.intro")}</p>
        {time ? (
          <dl aria-label={t("accuracy.facts.label")} className={PANEL}>
            <FactRow term={t("accuracy.facts.timeToClear")}>
              <TimeToClear time={time} />
            </FactRow>
          </dl>
        ) : null}
        <EmptyState
          className="mt-4"
          title={t("accuracy.empty.title")}
          body={t("accuracy.empty.body")}
        />
      </>
    );
  } else {
    top = (
      <>
        <ReportLine report={report} />
        <p className="mt-4">{t("accuracy.page.intro")}</p>
        <KeyFacts report={report} time={q.data.timeToClear500Rows} />
      </>
    );
    sets = (
      <>
        <SetSection report={report} set={report.handLabelled} />
        <SetSection report={report} set={report.synthetic} />
        <LlmSection report={report} />
      </>
    );
    about = <AboutReport report={report} />;
  }

  return (
    <PublicFrame current="accuracy" aside={<OnThisPage links={links} />}>
      <PageHeading>{t("accuracy.page.title")}</PageHeading>
      {top}
      <OnThisPage links={links} className="mt-6 xl:hidden" />
      {sets}
      <Definitions report={report} />
      {about}
    </PublicFrame>
  );
}
