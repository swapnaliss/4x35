// Attributions (M3-12, docs/design/screens/privacy-and-attributions.md "Attributions page content").
// Public: no session. The data sources are the core registry served by `GET /api/v1/legal` (the
// same registry NOTICE is checked against, P-ATTR-1); the software list is the bundled
// `generated/licences.json` written by `scripts/licences.mjs` at build time.
import { type ReactNode, useEffect, useRef } from "react";
import {
  DateText,
  legalProblem,
  OnThisPage,
  PublicFrame,
  Section,
  useLegal,
  useRetryWhenOnline,
  useSlow,
} from "../app/public";
import { PageHeading } from "../app/ui";
import { ErrorState } from "../components/ErrorState";
import { Skeleton } from "../components/ui/Skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/ui/Table";
import licences from "../generated/licences.json";
import { type MessageKey, useT } from "../i18n";
import type { DataSource } from "../lib/api";

export interface LicenceEntry {
  name: string;
  version: string;
  licence: string;
}
export const PACKAGES: readonly LicenceEntry[] = licences.packages;

/** Licence strings with their package counts, most common first, then by licence. */
export function licenceSummary(pkgs: readonly LicenceEntry[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const p of pkgs) counts.set(p.licence, (counts.get(p.licence) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const LICENCE_KEY: Record<string, MessageKey> = {
  "CC-BY-4.0": "attributions.licence.ccBy4",
  "japan-post-terms": "attributions.licence.japanPost",
  "iso20022-unstated": "attributions.licence.iso20022Unstated",
};
const DISTRIBUTION_KEY: Record<string, MessageKey> = {
  committed: "attributions.distribution.committed",
  "fetched-at-seed": "attributions.distribution.fetchedAtSeed",
  "fetched-at-build": "attributions.distribution.fetchedAtBuild",
};
const USED_FOR_KEY: Record<string, MessageKey> = {
  countryDetection: "attributions.usedFor.countryDetection",
  postcodeLookup: "attributions.usedFor.postcodeLookup",
  japanAddresses: "attributions.usedFor.japanAddresses",
  schemaValidation: "attributions.usedFor.schemaValidation",
  rulePacks: "attributions.usedFor.rulePacks",
};

/** A row header cell: package or licence names as written (mono, no caps), wrapping anywhere. */
const ROW_HEADER =
  "px-3 py-2 text-left align-top font-code font-normal text-dense text-fg [overflow-wrap:anywhere]";

const LINK =
  "focus-ring inline-flex min-h-target items-center rounded-control text-accent underline lg:min-h-6";

/** Copy for a known id, or the `unknown` copy with the raw id in mono (a newer server). */
function Mapped({
  map,
  id,
  unknown,
}: {
  map: Record<string, MessageKey>;
  id: string;
  unknown: MessageKey;
}) {
  const t = useT();
  const key = map[id];
  if (key) return <>{t(key)}</>;
  const [before = "", after = ""] = t(unknown, { id: "\u0000" }).split("\u0000");
  return (
    <>
      {before}
      <code translate="no" className="font-code text-dense">
        {id}
      </code>
      {after}
    </>
  );
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="md:grid md:grid-cols-[160px_1fr] md:gap-4">
      <dt className="text-dense text-fg-muted">{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function SourceCard({ source }: { source: DataSource }) {
  const t = useT();
  return (
    <li className="rounded-panel border border-line bg-panel p-5" data-source-id={source.id}>
      <h3 dir="auto" className="font-semibold">
        {source.name}
      </h3>
      <dl className="mt-3 flex flex-col gap-2">
        <Row term={t("attributions.source.publisher")}>
          <span dir="auto">{source.publisher}</span>
        </Row>
        <Row term={t("attributions.source.licence")}>
          <Mapped map={LICENCE_KEY} id={source.licence} unknown="attributions.licence.unknown" />
        </Row>
        <Row term={t("attributions.source.distribution")}>
          <Mapped
            map={DISTRIBUTION_KEY}
            id={source.distribution}
            unknown="attributions.distribution.unknown"
          />
        </Row>
        {source.retrieved ? (
          <Row term={t("attributions.source.retrieved")}>
            <DateText iso={source.retrieved} />
          </Row>
        ) : null}
        <Row term={t("attributions.source.usedFor")}>
          <ul>
            {source.usedBy.map((u) => (
              <li key={u}>
                <Mapped map={USED_FOR_KEY} id={u} unknown="attributions.usedFor.unknown" />
              </li>
            ))}
          </ul>
        </Row>
      </dl>
      <div className="mt-3 flex flex-wrap gap-x-4">
        <a
          href={source.url}
          aria-label={t("attributions.source.sourceLinkName", { name: source.name })}
          className={LINK}
        >
          {t("attributions.source.sourceLink")}
        </a>
        {source.licenceUrl && source.licence !== "iso20022-unstated" ? (
          <a
            href={source.licenceUrl}
            aria-label={t("attributions.source.licenceLinkName", { name: source.name })}
            className={LINK}
          >
            {t("attributions.source.licenceLink")}
          </a>
        ) : null}
      </div>
    </li>
  );
}

function SkeletonCard() {
  return (
    <li className="rounded-panel border border-line bg-panel p-5">
      <Skeleton variant="text" className="w-1/2 text-lead" />
      <div className="mt-4 flex flex-col gap-3">
        <Skeleton variant="text" className="w-2/3" />
        <Skeleton variant="text" className="w-1/2" />
        <Skeleton variant="text" className="w-3/4" />
        <Skeleton variant="text" className="w-1/3" />
      </div>
    </li>
  );
}

function Sources() {
  const t = useT();
  const legal = useLegal();
  const slow = useSlow(legal.isPending);
  const offline = useRetryWhenOnline(legal.isError, legal.refetch);
  const retried = useRef(false);
  useEffect(() => {
    if (legal.isSuccess && retried.current) {
      retried.current = false;
      document.getElementById("sources-h")?.focus();
    }
  }, [legal.isSuccess]);

  let body: ReactNode;
  if (legal.isPending) {
    body = (
      <>
        <p className="text-dense text-fg-muted">
          {t(slow ? "publicPage.loading.slow" : "attributions.sources.loading")}
        </p>
        <ul aria-busy="true" className="flex flex-col gap-4">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </ul>
      </>
    );
  } else if (legal.isError) {
    body = (
      <ErrorState
        problem={{
          ...(legalProblem(legal.error) as object),
          title: t("attributions.sources.errorTitle"),
        }}
        offline={offline}
        headingLevel={3}
        retrying={legal.isFetching}
        onRetry={() => {
          retried.current = true;
          void legal.refetch();
        }}
      />
    );
  } else if (legal.data.sources.length === 0) {
    body = <p>{t("attributions.sources.empty")}</p>;
  } else {
    const sorted = [...legal.data.sources].sort((a, b) => a.name.localeCompare(b.name));
    body = (
      <ul className="flex flex-col gap-4">
        {sorted.map((s) => (
          <SourceCard key={s.id} source={s} />
        ))}
      </ul>
    );
  }
  return (
    <Section id="sources" title={t("attributions.sources.title")}>
      <p>{t("attributions.sources.intro")}</p>
      {body}
    </Section>
  );
}

function Software() {
  const t = useT();
  const count = PACKAGES.length;
  return (
    <Section id="software" title={t("attributions.software.title")}>
      <p>{t("attributions.software.intro", { count })}</p>
      <Table caption={t("attributions.software.summaryCaption")}>
        <TableHeader>
          <TableRow>
            <TableHead>{t("attributions.software.licenceColumn")}</TableHead>
            <TableHead numeric>{t("attributions.software.countColumn")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {licenceSummary(PACKAGES).map(([licence, n]) => (
            <TableRow key={licence}>
              <th scope="row" className={ROW_HEADER}>
                <span translate="no">{licence}</span>
              </th>
              <TableCell numeric>{n}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <details className="rounded-panel border border-line">
        <summary className="focus-ring flex min-h-target cursor-pointer items-center rounded-panel px-3 lg:min-h-8">
          {t("attributions.software.showAll", { count })}
        </summary>
        <div className="border-t border-line p-3">
          <div className="hidden sm:block">
            <Table caption={t("attributions.software.tableCaption")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("attributions.software.package")}</TableHead>
                  <TableHead>{t("attributions.software.version")}</TableHead>
                  <TableHead>{t("attributions.software.licenceColumn")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {PACKAGES.map((p) => (
                  <TableRow key={`${p.name}@${p.version}`}>
                    <th scope="row" className={ROW_HEADER}>
                      <span translate="no">{p.name}</span>
                    </th>
                    <TableCell className="font-code tabular">
                      <span translate="no">{p.version}</span>
                    </TableCell>
                    <TableCell>
                      <span translate="no">{p.licence}</span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="sm:hidden">
            <p id="packages-caption" className="text-dense text-fg-muted">
              {t("attributions.software.tableCaption")}
            </p>
            <ul
              aria-labelledby="packages-caption"
              className="mt-2 flex flex-col divide-y divide-line"
            >
              {PACKAGES.map((p) => (
                <li key={`${p.name}@${p.version}`} className="py-2">
                  <p translate="no" className="font-code text-dense [overflow-wrap:anywhere]">
                    {p.name}
                  </p>
                  <p className="flex flex-wrap gap-x-3 text-dense text-fg-muted">
                    <span>{t("attributions.software.cardVersion", { version: p.version })}</span>
                    <span translate="no">{p.licence}</span>
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </details>
      <p className="text-dense text-fg-muted">{t("attributions.software.generated")}</p>
    </Section>
  );
}

export function AttributionsPage() {
  const t = useT();
  const links = [
    { id: "sources", label: t("attributions.sources.title") },
    { id: "packs", label: t("attributions.packs.title") },
    { id: "software", label: t("attributions.software.title") },
  ];
  return (
    <PublicFrame current="attributions" aside={<OnThisPage links={links} />}>
      <PageHeading>{t("attributions.page.title")}</PageHeading>
      <p className="mt-4">{t("attributions.page.intro")}</p>
      <OnThisPage links={links} className="mt-6 xl:hidden" />
      <Sources />
      <Section id="packs" title={t("attributions.packs.title")}>
        <p>{t("attributions.packs.text")}</p>
        <p>{t("attributions.packs.encoded")}</p>
        <p>{t("attributions.packs.results")}</p>
        <p>{t("attributions.packs.swift")}</p>
      </Section>
      <Software />
    </PublicFrame>
  );
}
