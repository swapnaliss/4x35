// The columns of the file and the 4x35 input each one fills (M2-05, upload-and-mapping.md "Column
// mapping"): a table from 768px up, one card per column below. Each column has a Select of inputs
// (`mapping-role-<column>`), up to three sample values (mono, `dir="auto"`) and its match: the
// confidence band as text plus the reason; a low band adds the `review` badge.
import { useEffect, useState } from "react";
import { StatusBadge } from "../../components/StatusBadge";
import { Select } from "../../components/ui/Select";
import { Skeleton } from "../../components/ui/Skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/Table";
import { useT } from "../../i18n";
import { type ColumnMapping, TARGET_ROLES, type TargetRole } from "../../lib/api";
import { CONFIDENCE_LABEL, REASON_LABEL, ROLE_LABEL } from "./roles";

const SAMPLES = 3;

/** True from 768px up (the table layout); the cards below. */
export function useWide(query = "(min-width: 768px)"): boolean {
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return wide;
}

export interface MappingTableProps {
  data: ColumnMapping;
  roles: readonly TargetRole[];
  /** Columns whose input the person changed (their match reads "You chose this input"). */
  touched: ReadonlySet<number>;
  onRole: (column: number, role: TargetRole) => void;
  editable: boolean;
}

export function MappingTable({ data, roles, touched, onRole, editable }: MappingTableProps) {
  const t = useT();
  const wide = useWide();
  const rows = data.columns.map((c) => {
    const name =
      c.header.trim() === "" ? t("mapping.column.unnamed", { n: c.column + 1 }) : c.header;
    const samples = data.sampleRows
      .map((r) => r[c.column] ?? "")
      .filter((v) => v.trim() !== "")
      .slice(0, SAMPLES);
    const s = data.suggestions.find((x) => x.column === c.column);
    const role = roles[c.column] ?? "ignore";
    return { ...c, name, samples, suggestion: s, role };
  });
  const options = TARGET_ROLES.map((r) => ({ value: r, label: t(ROLE_LABEL[r]) }));

  const roleControl = (r: (typeof rows)[number]) =>
    editable ? (
      <div data-testid={`mapping-role-${r.column}`}>
        <Select
          label={t("mapping.column.roleLabel", { column: r.name })}
          options={options}
          value={r.role}
          onValueChange={(v) => onRole(r.column, v as TargetRole)}
          {...(wide ? { className: "[&>label]:sr-only" } : {})}
        />
      </div>
    ) : (
      <span data-testid={`mapping-role-${r.column}`}>{t(ROLE_LABEL[r.role])}</span>
    );

  const match = (r: (typeof rows)[number]) => {
    if (touched.has(r.column)) {
      return <span className="text-fg-muted">{t(REASON_LABEL.chosen)}</span>;
    }
    const s = r.suggestion;
    if (!s) return null;
    const ignored = s.role === "ignore";
    return (
      <span className="flex flex-col gap-1">
        {ignored ? null : <span className="font-medium">{t(CONFIDENCE_LABEL[s.confidence])}</span>}
        <span className="text-fg-muted">{t(REASON_LABEL[s.reason])}</span>
        {!ignored && editable && s.confidence === "low" ? (
          <span className="inline-flex w-fit">
            <StatusBadge status="review" size="sm" label={t("upload.mapping.checkThis")} />
          </span>
        ) : null}
      </span>
    );
  };

  const sampleList = (r: (typeof rows)[number]) =>
    r.samples.length === 0 ? (
      <span className="text-fg-muted">{t("mapping.column.noSamples")}</span>
    ) : (
      <ul className="flex flex-col gap-1.5">
        {r.samples.map((v, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: samples are positional and may repeat
          <li key={i} dir="auto" className="font-code [overflow-wrap:anywhere] pl-3 -indent-3">
            {v}
          </li>
        ))}
      </ul>
    );

  const columnName = (r: (typeof rows)[number]) => (
    <span dir="auto" className="font-medium break-words">
      {r.name}
    </span>
  );

  if (!wide) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-dense text-fg-muted">{t("mapping.table.caption")}</p>
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.column} className="flex flex-col gap-2 rounded-panel border border-line p-3">
              <h3 className="text-body">{columnName(r)}</h3>
              <div className="text-dense">{sampleList(r)}</div>
              {roleControl(r)}
              <div className="text-dense">{match(r)}</div>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <Table caption={t("mapping.table.caption")}>
      <TableHeader>
        <TableRow>
          <TableHead>{t("mapping.table.column")}</TableHead>
          <TableHead className="min-w-56">{t("mapping.table.samples")}</TableHead>
          <TableHead className="min-w-52">{t("mapping.table.role")}</TableHead>
          <TableHead>{t("mapping.table.match")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.column}>
            <TableCell className="align-top lg:whitespace-nowrap">{columnName(r)}</TableCell>
            <TableCell className="min-w-56 align-top">{sampleList(r)}</TableCell>
            <TableCell className="align-top">{roleControl(r)}</TableCell>
            <TableCell className="align-top">{match(r)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** The table's loading state: four skeleton rows under the named caption. */
export function MappingTableLoading() {
  const t = useT();
  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <p role="status" className="text-dense text-fg-muted">
        {t("upload.progress.matchingColumns")}
      </p>
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} variant="row" className="h-10" />
      ))}
    </div>
  );
}
