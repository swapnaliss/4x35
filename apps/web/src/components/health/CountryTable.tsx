// By country (M2-16, docs/design/screens/health-report.md "By country table"): records by proposed
// country, failures before and after, and review groups. Every header sorts (button, Enter/Space,
// `aria-sort`); the sort is kept in the URL; "No country proposed" is always the last body row and the
// `tfoot` repeats the batch totals (equal to the band by H1).
import { useState } from "react";
import { Announce, formatNumber } from "../../app/ui";
import { i18n, type MessageKey, useT } from "../../i18n";
import type { BatchHealth, HealthCounts } from "../../lib/api";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/Table";
import { ScrollHint } from "./ScrollHint";

export const COUNTRY_COLUMNS = [
  "country",
  "records",
  "beforeFail",
  "afterFail",
  "autoApprovable",
  "needsReview",
  "alreadyValid",
] as const;
export type CountryColumn = (typeof COUNTRY_COLUMNS)[number];
type NumericColumn = Exclude<CountryColumn, "country">;

const HEADERS: Record<CountryColumn, MessageKey> = {
  country: "healthReport.country.country",
  records: "healthReport.country.records",
  beforeFail: "healthReport.country.beforeFail",
  afterFail: "healthReport.country.afterFail",
  autoApprovable: "healthReport.country.autoApprovable",
  needsReview: "healthReport.country.review",
  alreadyValid: "healthReport.country.alreadyValid",
};

/** Test-id suffix and queue `status` filter per numeric column. */
const CELL: Record<
  NumericColumn,
  { id: string; status?: string; value: (c: HealthCounts) => number }
> = {
  records: { id: "records", value: (c) => c.records },
  beforeFail: { id: "before_fail", status: "before_fail", value: (c) => c.before.fail },
  afterFail: { id: "after_fail", status: "after_fail", value: (c) => c.after.fail },
  autoApprovable: {
    id: "auto_approvable",
    status: "auto_approvable",
    value: (c) => c.review.auto_approvable,
  },
  needsReview: { id: "needs_review", status: "needs_review", value: (c) => c.review.needs_review },
  alreadyValid: {
    id: "already_valid",
    status: "already_valid",
    value: (c) => c.review.already_valid,
  },
};

export function countryName(code: string): string {
  try {
    const names = new Intl.DisplayNames([i18n.language || "en"], { type: "region" });
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

type Dir = "asc" | "desc";

function readSort(): { col: CountryColumn; dir: Dir } {
  const q = new URLSearchParams(window.location.search);
  const col = q.get("sort") as CountryColumn | null;
  const dir = q.get("dir") === "asc" ? "asc" : "desc";
  return col && (COUNTRY_COLUMNS as readonly string[]).includes(col)
    ? { col, dir: q.get("dir") ? dir : col === "country" ? "asc" : "desc" }
    : { col: "beforeFail", dir: "desc" };
}

export function CountryTable({
  rows,
  totals,
  linkFor,
}: {
  rows: BatchHealth["byCountry"];
  totals: HealthCounts;
  linkFor: (filter: Record<string, string>) => string;
}) {
  const t = useT();
  const [sort, setSort] = useState(readSort);
  const [announce, setAnnounce] = useState("");

  const nameOf = (code: string | null) =>
    code === null ? t("healthReport.country.none") : countryName(code);
  const known = rows.filter((r) => r.country !== null);
  const none = rows.filter((r) => r.country === null);
  const sign = sort.dir === "asc" ? 1 : -1;
  const sorted = [...known].sort((a, b) => {
    const byName = nameOf(a.country).localeCompare(nameOf(b.country));
    if (sort.col === "country") return sign * byName;
    const v = CELL[sort.col].value;
    return sign * (v(a) - v(b)) || byName;
  });

  function onSort(col: CountryColumn) {
    const dir: Dir =
      sort.col === col ? (sort.dir === "asc" ? "desc" : "asc") : col === "country" ? "asc" : "desc";
    setSort({ col, dir });
    const url = new URL(window.location.href);
    url.searchParams.set("sort", col);
    url.searchParams.set("dir", dir);
    window.history.replaceState(window.history.state, "", url);
    const column = t(HEADERS[col]);
    setAnnounce(
      col === "country"
        ? t(dir === "asc" ? "healthReport.country.sortedAToZ" : "healthReport.country.sortedZToA", {
            column,
          })
        : t(
            dir === "desc"
              ? "healthReport.country.sortedHighFirst"
              : "healthReport.country.sortedLowFirst",
            {
              column,
            },
          ),
    );
  }

  const cells = (key: string, c: HealthCounts, country: string | null, linked: boolean) =>
    (Object.keys(CELL) as NumericColumn[]).map((col) => {
      const { id, status, value } = CELL[col];
      const n = value(c);
      const text = formatNumber(n);
      const testId = `health-country-${key}-${id}`;
      const filter: Record<string, string> = {
        country: country ?? "none",
        ...(status ? { status } : {}),
      };
      return (
        <TableCell key={col} numeric className="align-middle">
          {linked && n > 0 ? (
            <a
              data-testid={testId}
              href={linkFor(filter)}
              aria-label={t("healthReport.country.countLink", {
                column: t(HEADERS[col]),
                country: country === null ? nameOf(null) : `${nameOf(country)} (${country})`,
                count: text,
              })}
              className="focus-ring inline-flex min-h-target items-center rounded-chip px-1 text-accent underline lg:min-h-6"
            >
              {text}
            </a>
          ) : (
            <span
              data-testid={testId}
              className="inline-flex min-h-target items-center px-1 lg:min-h-6"
            >
              {text}
            </span>
          )}
        </TableCell>
      );
    });

  const row = (r: BatchHealth["byCountry"][number]) => {
    const key = r.country ?? "none";
    return (
      <TableRow key={key} data-testid={`health-country-${key}`}>
        <th scope="row" className="px-3 py-2 text-left align-middle font-normal">
          {r.country === null ? (
            nameOf(null)
          ) : (
            <span>
              {countryName(r.country)} (<code className="font-code">{r.country}</code>)
            </span>
          )}
        </th>
        {cells(key, r, r.country, true)}
      </TableRow>
    );
  };

  return (
    <section aria-labelledby="health-country-title">
      <h2 id="health-country-title" className="text-title font-semibold">
        {t("healthReport.country.title")}
      </h2>
      <div className="mt-3">
        <ScrollHint>
          <Table caption={t("healthReport.country.captionFull")}>
            <TableHeader>
              <TableRow>
                {COUNTRY_COLUMNS.map((col) => (
                  <TableHead
                    key={col}
                    numeric={col !== "country"}
                    sort={
                      sort.col === col ? (sort.dir === "asc" ? "ascending" : "descending") : "none"
                    }
                    onSort={() => onSort(col)}
                  >
                    {t(HEADERS[col])}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map(row)}
              {none.map(row)}
            </TableBody>
            <tfoot>
              <TableRow
                data-testid="health-country-total"
                className="border-t border-line font-semibold"
              >
                <th scope="row" className="px-3 py-2 text-left align-top">
                  {t("healthReport.country.total")}
                </th>
                {cells("total", totals, null, false)}
              </TableRow>
            </tfoot>
          </Table>
        </ScrollHint>
      </div>
      <Announce message={announce} />
    </section>
  );
}
