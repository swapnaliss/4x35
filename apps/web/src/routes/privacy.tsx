// Privacy notice (M3-12, docs/design/screens/privacy-and-attributions.md "Privacy page content").
// Public: no session. Everything renders from the bundle except the two retention sentences, which
// read `GET /api/v1/legal`: the server answers the constants the purge job decides with
// (`RETENTION_DAYS`, `SANDBOX_PROTECTED_UNTIL`), so this page never states a number of its own.
import { useEffect, useRef } from "react";
import {
  formatDay,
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
import { IconWarning } from "../components/icons";
import { Skeleton } from "../components/ui/Skeleton";
import { type MessageKey, useT } from "../i18n";
import type { Legal } from "../lib/api";

/** The date the notice's text was last changed (data that belongs to the text, not the server). */
export const PRIVACY_LAST_UPDATED = "2026-12-01";
/** `apps/server/src/identity/sessions.ts` `SESSION_COOKIE`. */
export const SESSION_COOKIE = "__Host-4x35_session";
/** Anthropic's published retention article (docs/evidence/llm-providers.md, re-read 2026-12-01). */
export const ANTHROPIC_RETENTION_URL =
  "https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data";
/** Where privacy questions go: a new issue on the project's repository. */
export const CONTACT_URL = "https://github.com/swapnaliss/4x35/issues/new";

const SECTIONS = [
  ["operator", "privacy.operator.title"],
  ["processed", "privacy.processed.title"],
  ["purpose", "privacy.purpose.title"],
  ["retention", "privacy.retention.title"],
  ["hosting", "privacy.hosting.title"],
  ["ai", "privacy.ai.title"],
  ["cookies", "privacy.cookies.title"],
  ["rights", "privacy.rights.title"],
  ["contact", "privacy.contact.title"],
] as const satisfies readonly (readonly [string, MessageKey])[];

const LINK = "focus-ring rounded-control text-accent underline";

/**
 * The sandbox sentence: `SANDBOX_PROTECTED_UNTIL` is the exclusive instant the protection ends, so
 * the last protected day is one millisecond earlier (2027-01-30T00:00Z → 29 Jan 2027).
 */
export function sandboxSentence(
  retention: Legal["retention"],
  now: Date,
): { key: "privacy.retention.sandbox" | "privacy.retention.sandboxEnded"; date: string } | null {
  const until = Date.parse(retention.sandboxProtectedUntil);
  if (Number.isNaN(until)) return null;
  const date = formatDay(new Date(until - 1));
  return {
    key: now.getTime() < until ? "privacy.retention.sandbox" : "privacy.retention.sandboxEnded",
    date,
  };
}

function RetentionFacts() {
  const t = useT();
  const legal = useLegal();
  const slow = useSlow(legal.isPending);
  const offline = useRetryWhenOnline(legal.isError, legal.refetch);
  const retried = useRef(false);
  useEffect(() => {
    if (legal.isSuccess && retried.current) {
      retried.current = false;
      document.getElementById("retention-h")?.focus();
    }
  }, [legal.isSuccess]);

  const caption = (
    <p className="text-dense text-fg-muted">
      {t(slow ? "publicPage.loading.slow" : "privacy.retention.loading")}
    </p>
  );
  const lines = (
    <div className="flex flex-col gap-2 py-1">
      <Skeleton variant="text" />
      <Skeleton variant="text" className="w-2/3" />
    </div>
  );
  const fixed = (
    <>
      <p>{t("privacy.retention.locked")}</p>
      <p>{t("privacy.retention.kept")}</p>
    </>
  );

  if (legal.isPending) {
    return (
      <Section id="retention" title={t("privacy.retention.title")} busy>
        {caption}
        {lines}
        {fixed}
        {lines}
      </Section>
    );
  }
  if (legal.isError) {
    return (
      <Section id="retention" title={t("privacy.retention.title")}>
        <div>
          <p className="mb-2">{t("privacy.retention.errorBody")}</p>
          <ErrorState
            problem={{
              ...(legalProblem(legal.error) as object),
              title: t("privacy.retention.errorTitle"),
            }}
            offline={offline}
            headingLevel={3}
            retrying={legal.isFetching}
            onRetry={() => {
              retried.current = true;
              void legal.refetch();
            }}
          />
        </div>
        {fixed}
      </Section>
    );
  }
  const sandbox = sandboxSentence(legal.data.retention, new Date());
  return (
    <Section id="retention" title={t("privacy.retention.title")}>
      <p>{t("privacy.retention.uploads", { days: legal.data.retention.days })}</p>
      {fixed}
      {sandbox ? <p>{t(sandbox.key, { date: sandbox.date })}</p> : null}
    </Section>
  );
}

export function PrivacyPage() {
  const t = useT();
  const links = SECTIONS.map(([id, key]) => ({ id, label: t(key) }));
  const updated = new Date(`${PRIVACY_LAST_UPDATED}T00:00:00Z`);
  return (
    <PublicFrame current="privacy" aside={<OnThisPage links={links} />}>
      <PageHeading>{t("privacy.page.title")}</PageHeading>
      <p className="mt-1 text-dense text-fg-muted">
        {t("privacy.page.lastUpdated", { date: formatDay(updated) })}
      </p>
      <p className="mt-4">{t("privacy.page.intro")}</p>
      <div
        role="note"
        className="mt-4 flex gap-2 rounded-panel border border-st-warning-line bg-st-warning-bg p-4"
      >
        <IconWarning className="mt-1 shrink-0 text-st-warning" aria-hidden="true" />
        <p>
          <strong className="font-semibold">{t("privacy.synthetic.title")}</strong>{" "}
          {t("privacy.synthetic.body")}
        </p>
      </div>
      <OnThisPage links={links} className="mt-6 xl:hidden" />

      <Section id="operator" title={t("privacy.operator.title")}>
        <p>{t("privacy.operator.body")}</p>
      </Section>
      <Section id="processed" title={t("privacy.processed.title")}>
        <p>{t("privacy.processed.intro")}</p>
        <ul className="list-disc pl-6">
          <li>{t("privacy.processed.uploads")}</li>
          <li className="mt-2">{t("privacy.processed.accounts")}</li>
        </ul>
      </Section>
      <Section id="purpose" title={t("privacy.purpose.title")}>
        <p>{t("privacy.purpose.body")}</p>
        <p>{t("privacy.purpose.not")}</p>
      </Section>
      <RetentionFacts />
      <Section id="hosting" title={t("privacy.hosting.title")}>
        <p>{t("privacy.hosting.body")}</p>
        <p>{t("privacy.hosting.backups")}</p>
      </Section>
      <Section id="ai" title={t("privacy.ai.title")}>
        <p>{t("privacy.ai.off")}</p>
        <p>{t("privacy.ai.sent")}</p>
        <p>{t("privacy.ai.returns")}</p>
        <p>{t("privacy.ai.region")}</p>
        <p>{t("privacy.ai.retention")}</p>
        <p>
          <a href={ANTHROPIC_RETENTION_URL} className={LINK}>
            {t("privacy.ai.policyLink")}
          </a>
        </p>
      </Section>
      <Section id="cookies" title={t("privacy.cookies.title")}>
        <p>
          {t("privacy.cookies.session", { cookie: "\u0000" })
            .split("\u0000")
            .flatMap((part, i) =>
              i === 0
                ? [part]
                : [
                    <code key="cookie" translate="no" className="font-code text-dense">
                      {SESSION_COOKIE}
                    </code>,
                    part,
                  ],
            )}
        </p>
        <p>{t("privacy.cookies.none")}</p>
      </Section>
      <Section id="rights" title={t("privacy.rights.title")}>
        <p>{t("privacy.rights.ask")}</p>
        <p>{t("privacy.rights.uploads")}</p>
      </Section>
      <Section id="contact" title={t("privacy.contact.title")}>
        <p>{t("privacy.contact.body")}</p>
        <p>
          <a href={CONTACT_URL} className={LINK}>
            {t("privacy.contact.link")}
          </a>
        </p>
      </Section>
    </PublicFrame>
  );
}
