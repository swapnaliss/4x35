// The mapping screen's body (M2-05, docs/design/screens/upload-and-mapping.md "Column mapping"):
// loads `GET …/mapping`, keeps one input per source column, the sheet, the pack and the form, and
// confirms with `PUT …/mapping`, then opens batch status. Ctrl/Cmd+Enter confirms from anywhere.
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { useEndOnUnauthorized } from "../../app/session";
import { Announce, formatNumber, PageHeading, Panel, useToast, WithCode } from "../../app/ui";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { IconFail, IconInfo } from "../../components/icons";
import { Button } from "../../components/ui/Button";
import { Select } from "../../components/ui/Select";
import { Skeleton } from "../../components/ui/Skeleton";
import { type MessageKey, useT } from "../../i18n";
import { ApiError, api, type Batch, type ColumnMapping, type TargetRole } from "../../lib/api";
import { MappingTable, MappingTableLoading } from "./MappingTable";
import { assignRole, checkRoles } from "./roles";

const FORMAT_LABEL: Record<Batch["format"], MessageKey> = {
  csv: "mapping.summary.formatCsv",
  xlsx: "mapping.summary.formatXlsx",
  pain001: "mapping.summary.formatPain001",
  mt101: "mapping.summary.formatMt101",
};

type Form = "structured" | "hybrid";

/** What went wrong on Confirm, as the screen shows it. */
type ConfirmError =
  | { kind: "message"; key: MessageKey; link?: "status" }
  | { kind: "duplicate"; batchId: string }
  | { kind: "problem"; problem: unknown };

const CONFIRM_REASONS: Record<string, MessageKey> = {
  "mapping.form_not_allowed": "mapping.error.form",
  "mapping.pack_unknown": "mapping.error.pack",
  "mapping.sheet_unknown": "mapping.error.sheet",
  "mapping.no_address": "upload.actions.mapRequired",
  "mapping.address_order": "mapping.error.addressOrder",
};

export function MappingScreen({ workspaceId, batchId }: { workspaceId: string; batchId: string }) {
  const t = useT();
  const [sheet, setSheet] = useState<string | undefined>();
  const [sheets, setSheets] = useState<string[]>([]);
  const q = useQuery({
    queryKey: ["mapping", workspaceId, batchId, sheet ?? null],
    queryFn: () => api.mapping(workspaceId, batchId, sheet),
    retry: false,
    refetchOnWindowFocus: false,
  });
  useEndOnUnauthorized(q.error);
  useEffect(() => {
    if (q.data && q.data.sheets.length > 0) setSheets(q.data.sheets);
  }, [q.data]);

  const heading = <PageHeading>{t("mapping.page.title")}</PageHeading>;
  const lead = <p className="mt-2 text-body text-fg-muted">{t("mapping.page.lead")}</p>;

  if (q.isPending) {
    return (
      <>
        {heading}
        {lead}
        <div className="mt-6 grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <MappingTableLoading />
          </div>
          <div className="flex flex-col gap-3 lg:col-span-4" aria-hidden="true">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        </div>
      </>
    );
  }

  if (q.isError) {
    const err = q.error instanceof ApiError ? q.error : undefined;
    const unreadable = err?.status === 422;
    return (
      <>
        {heading}
        {lead}
        <div className="mt-6 flex max-w-2xl flex-col gap-4">
          {unreadable ? (
            <p role="alert" className="flex items-start gap-2 text-body text-st-fail">
              <IconFail aria-hidden="true" className="mt-1 shrink-0" />
              <span>{t(sheet ? "mapping.error.sheet" : "mapping.error.unreadable")}</span>
            </p>
          ) : (
            <ErrorState
              problem={err?.problem}
              onRetry={() => void q.refetch()}
              retrying={q.isFetching}
              headingLevel={2}
            />
          )}
          {unreadable && sheets.length > 0 ? (
            <SheetSelect sheets={sheets} value={sheet} onChange={setSheet} />
          ) : null}
          <a
            href={`/w/${workspaceId}#upload`}
            className="focus-ring w-fit rounded-control text-accent underline"
          >
            {t("upload.actions.chooseAnother")}
          </a>
        </div>
      </>
    );
  }

  return (
    <>
      {q.data.batch.format === "csv" || q.data.batch.format === "xlsx" ? (
        <>
          {heading}
          <p className="mt-2 text-body text-fg-muted">
            {t(q.data.editable ? "mapping.page.lead" : "mapping.page.leadConfirmed")}
          </p>
        </>
      ) : (
        <>
          <PageHeading>{t("mapping.page.titleFixed")}</PageHeading>
          <p className="mt-2 text-body text-fg-muted">{t("mapping.page.leadFixed")}</p>
        </>
      )}
      <MappingForm
        key={`${q.data.sheet ?? ""}|${q.dataUpdatedAt}`}
        workspaceId={workspaceId}
        data={q.data}
        onSheet={setSheet}
      />
    </>
  );
}

function SheetSelect({
  sheets,
  value,
  onChange,
}: {
  sheets: readonly string[];
  value: string | undefined;
  onChange: (s: string) => void;
}) {
  const t = useT();
  return (
    <Select
      label={t("mapping.sheet.label")}
      hint={t("mapping.sheet.hint")}
      options={sheets.map((s) => ({ value: s, label: s }))}
      {...(value === undefined ? {} : { value })}
      onValueChange={onChange}
    />
  );
}

function initialRoles(data: ColumnMapping): TargetRole[] {
  const roles: TargetRole[] = data.columns.map(() => "ignore");
  const source = data.confirmed ?? data.suggestions;
  for (const a of source) roles[a.column] = a.role;
  return roles;
}

function MappingForm({
  workspaceId,
  data,
  onSheet,
}: {
  workspaceId: string;
  data: ColumnMapping;
  onSheet: (s: string) => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const toast = useToast();
  const summaryId = useId();
  const formLegendId = useId();
  const errorRef = useRef<HTMLDivElement>(null);
  const { batch } = data;
  const [roles, setRoles] = useState<TargetRole[]>(() => initialRoles(data));
  const [touched, setTouched] = useState<Set<number>>(() => new Set());
  const [announce, setAnnounce] = useState("");
  const startPack =
    data.packs.find((p) => p.id === batch.pack.id && p.version === batch.pack.version) ??
    data.packs[0];
  const [packRef, setPackRef] = useState(startPack?.ref ?? "");
  const pack = data.packs.find((p) => p.ref === packRef);
  const [form, setForm] = useState<Form>(batch.form);
  const [error, setError] = useState<ConfirmError | undefined>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const nameOf = useCallback(
    (column: number) => {
      const c = data.columns[column];
      if (!c) return "";
      return c.header.trim() === "" ? t("mapping.column.unnamed", { n: column + 1 }) : c.header;
    },
    [data.columns, t],
  );

  function onRole(column: number, role: TargetRole) {
    const r = assignRole(roles, column, role);
    setRoles(r.roles);
    setTouched((prev) => {
      const next = new Set(prev).add(column);
      if (r.swappedWith !== undefined) next.add(r.swappedWith);
      return next;
    });
    setError(undefined);
    if (r.swappedWith !== undefined) {
      setAnnounce(t("mapping.swapped", { first: nameOf(column), second: nameOf(r.swappedWith) }));
    }
  }

  function onPack(ref: string) {
    setPackRef(ref);
    const next = data.packs.find((p) => p.ref === ref);
    if (next && !next.forms.includes(form) && next.forms[0]) setForm(next.forms[0]);
    setError(undefined);
  }

  const submit = useCallback(async () => {
    if (busy || !pack) return;
    const check = checkRoles(roles);
    if (check !== "ok") {
      setError({
        kind: "message",
        key: check === "mapRequired" ? "upload.actions.mapRequired" : "mapping.error.addressOrder",
      });
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await api.confirmMapping(workspaceId, batch.id, {
        columns: roles.map((role, column) => ({ column, role })),
        ...(batch.format === "xlsx" && data.sheet ? { sheet: data.sheet } : {}),
        pack: { id: pack.id, version: pack.version },
        form,
      });
      toast(t("upload.success.toast", { pack: pack.ref }));
      await navigate({
        to: "/w/$workspaceId/batches/$batchId",
        params: { workspaceId, batchId: batch.id },
      });
    } catch (err) {
      const p = err instanceof ApiError ? err : undefined;
      const reason = p?.problem.reason;
      if (p?.status === 409 && p.problem.batchId) {
        setError({ kind: "duplicate", batchId: p.problem.batchId });
      } else if (p?.status === 409) {
        setError({ kind: "message", key: "mapping.error.notAwaiting", link: "status" });
      } else if (p?.status === 422 && reason && CONFIRM_REASONS[reason]) {
        setError({ kind: "message", key: CONFIRM_REASONS[reason] as MessageKey });
      } else {
        setError({ kind: "problem", problem: p?.problem ?? {} });
      }
    } finally {
      setBusy(false);
    }
  }, [
    busy,
    pack,
    roles,
    workspaceId,
    batch.id,
    batch.format,
    data.sheet,
    form,
    toast,
    t,
    navigate,
  ]);

  // Ctrl+Enter / Cmd+Enter starts the check from anywhere on the page (keyboard map). Captured on
  // the window first, so a focused Select does not also open on the same Enter.
  useEffect(() => {
    if (!data.editable) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        void submit();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [data.editable, submit]);

  const statusHref = `/w/${workspaceId}/batches/${batch.id}`;
  const isList = batch.format === "csv" || batch.format === "xlsx";

  if (isList && data.columns.length === 0) {
    return (
      <div className="mt-6 max-w-2xl">
        <EmptyState
          title={t("mapping.empty.title")}
          body={t("mapping.empty.body")}
          headingLevel={2}
          action={
            <a
              href={`/w/${workspaceId}#upload`}
              className="focus-ring inline-flex min-h-target items-center justify-center rounded-control bg-accent px-4 font-medium text-on-accent hover:bg-accent-hover lg:min-h-9"
            >
              {t("upload.actions.chooseAnother")}
            </a>
          }
        />
      </div>
    );
  }

  const records = formatNumber(data.rowCount);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit();
  };

  return (
    <form noValidate onSubmit={onSubmit} className="mt-6 grid gap-6 lg:grid-cols-12 lg:items-start">
      <Announce message={announce} />
      <div className="flex min-w-0 flex-col gap-3 lg:col-span-8">
        {!data.editable ? (
          <p className="flex items-start gap-2 rounded-control border border-line bg-panel-raised p-3 text-dense">
            <IconInfo aria-hidden="true" className="mt-0.5 shrink-0 text-fg-muted" />
            <span className="flex flex-col gap-1">
              <span>
                {isList ? (
                  t("mapping.readOnly.confirmed")
                ) : (
                  <WithCode
                    text={t("mapping.readOnly.fixed", {
                      pack: `${batch.pack.id}@${batch.pack.version}`,
                    })}
                  />
                )}
              </span>
              <a
                href={statusHref}
                className="focus-ring w-fit rounded-control text-accent underline"
              >
                {t("mapping.readOnly.status")}
              </a>
            </span>
          </p>
        ) : null}
        {isList ? (
          <MappingTable
            data={data}
            roles={roles}
            touched={touched}
            onRole={onRole}
            editable={data.editable}
          />
        ) : null}
      </div>

      <Panel
        labelledBy={summaryId}
        busy={busy}
        className="flex flex-col gap-4 lg:sticky lg:top-4 lg:col-span-4"
      >
        <h2 id={summaryId} className="text-title font-semibold">
          {t("mapping.summary.title")}
        </h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-dense">
          {batch.fileName ? (
            <>
              <dt className="text-fg-muted">{t("mapping.summary.file")}</dt>
              <dd dir="auto" className="break-all">
                {batch.fileName}
              </dd>
            </>
          ) : null}
          <dt className="text-fg-muted">{t("mapping.summary.format")}</dt>
          <dd>{t(FORMAT_LABEL[batch.format])}</dd>
          <dt className="text-fg-muted">{t("mapping.summary.rows")}</dt>
          <dd>{records}</dd>
        </dl>
        {data.editable && batch.format === "xlsx" && data.sheets.length > 0 ? (
          <SheetSelect sheets={data.sheets} value={data.sheet ?? undefined} onChange={onSheet} />
        ) : null}
        {data.editable ? (
          <>
            <div data-testid="mapping-pack">
              <Select
                label={t("upload.pack.label")}
                {...(pack ? { hint: t("mapping.pack.hint", { pack: pack.ref }) } : {})}
                options={data.packs.map((p) => ({
                  value: p.ref,
                  label: p.ref,
                  description: t("mapping.pack.option", {
                    title: p.title,
                    effective: p.effectiveFrom
                      ? t("upload.pack.effectiveFrom", { date: p.effectiveFrom })
                      : t("upload.pack.effectiveNotSet"),
                  }),
                }))}
                value={packRef}
                onValueChange={onPack}
              />
            </div>
            <fieldset
              data-testid="mapping-form"
              aria-labelledby={formLegendId}
              className="flex flex-col gap-2"
            >
              <legend id={formLegendId} className="text-dense font-medium">
                {t("upload.form.label")}
              </legend>
              {(
                [
                  ["structured", "upload.form.structured", "upload.form.structuredHint"],
                  ["hybrid", "upload.form.hybrid", "upload.form.hybridHint"],
                ] as const
              ).map(([value, label, hint]) => {
                const allowed = pack?.forms.includes(value) ?? true;
                return (
                  <label
                    key={value}
                    className="flex min-h-target cursor-pointer items-start gap-3 rounded-control p-1 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
                  >
                    <input
                      type="radio"
                      name="mapping-form"
                      value={value}
                      checked={form === value}
                      disabled={!allowed}
                      onChange={() => setForm(value)}
                      className="focus-ring mt-1 size-5"
                    />
                    <span>
                      <span className="block text-body">{t(label)}</span>
                      <span className="block text-dense text-fg-muted">
                        {allowed ? t(hint) : t("mapping.form.notAllowed")}
                      </span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
            <div className="flex flex-col gap-2">
              <Button type="submit" loading={busy} data-testid="mapping-confirm" className="w-full">
                {busy ? (
                  t("mapping.actions.checking")
                ) : (
                  <span className="text-center">
                    <WithCode
                      text={t("upload.actions.check", { count: records, pack: pack?.ref ?? "" })}
                    />
                  </span>
                )}
              </Button>
              <p className="text-cap text-fg-muted">{t("mapping.actions.shortcut")}</p>
            </div>
          </>
        ) : (
          <p className="text-dense">
            <WithCode
              text={t("upload.pack.fixed", { pack: `${batch.pack.id}@${batch.pack.version}` })}
            />
          </p>
        )}
        {error ? (
          <div ref={errorRef} tabIndex={-1} className="outline-none">
            {error.kind === "problem" ? (
              <ErrorState
                problem={error.problem}
                assertive
                headingLevel={3}
                onRetry={() => void submit()}
              />
            ) : (
              <div role="alert" className="flex items-start gap-2 text-dense text-st-fail">
                <IconFail aria-hidden="true" className="mt-0.5 shrink-0" />
                <span className="flex flex-col gap-1">
                  <span>{t(error.kind === "duplicate" ? "mapping.duplicate" : error.key)}</span>
                  {error.kind === "duplicate" ? (
                    <a
                      href={`/w/${workspaceId}/batches/${error.batchId}`}
                      className="focus-ring w-fit rounded-control text-accent underline"
                    >
                      {t("upload.partial.openExisting")}
                    </a>
                  ) : error.link === "status" ? (
                    <a
                      href={statusHref}
                      className="focus-ring w-fit rounded-control text-accent underline"
                    >
                      {t("mapping.readOnly.status")}
                    </a>
                  ) : null}
                </span>
              </div>
            )}
          </div>
        ) : null}
      </Panel>
    </form>
  );
}
