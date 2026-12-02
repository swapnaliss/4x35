// Span labeller panel (M2-16, docs/design/screens/health-report.md "Span labeller panel"): the
// workspace's LLM opt-in. Owners get a switch that calls `PATCH /api/v1/workspaces/{id}/settings`
// and moves only after the server confirms (no optimistic flip). Reviewers see the state as text;
// no switch is rendered for them (the API answers 403 anyway).
import { useEffect, useId, useRef, useState } from "react";
import { Announce } from "../../app/ui";
import { useT } from "../../i18n";
import { ApiError, api } from "../../lib/api";
import { cn } from "../../lib/cn";
import { ErrorState } from "../ErrorState";

export function LlmPanel({
  workspaceId,
  optIn,
  canChange,
  onChanged,
}: {
  workspaceId: string;
  optIn: boolean;
  canChange: boolean;
  onChanged?: (optIn: boolean) => void;
}) {
  const t = useT();
  const labelId = useId();
  const descId = useId();
  const [value, setValue] = useState(optIn);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<unknown>(undefined);
  const [announce, setAnnounce] = useState("");
  const pending = useRef<{ want: boolean; key: string } | undefined>(undefined);
  const errorRef = useRef<HTMLDivElement>(null);

  // A new server value (a later poll or refetch) replaces the local one; a confirmed change stays.
  useEffect(() => {
    setValue(optIn);
  }, [optIn]);
  useEffect(() => {
    if (problem !== undefined) errorRef.current?.querySelector<HTMLElement>("button")?.focus();
  }, [problem]);

  async function send(want: boolean, retry = false) {
    if (!retry || !pending.current) pending.current = { want, key: crypto.randomUUID() };
    setBusy(true);
    setProblem(undefined);
    try {
      const r = await api.setLlmOptIn(workspaceId, pending.current.want, pending.current.key);
      setValue(r.llmOptIn);
      setAnnounce(t(r.llmOptIn ? "upload.llm.on" : "upload.llm.off"));
      pending.current = undefined;
      onChanged?.(r.llmOptIn);
    } catch (err) {
      setProblem(err instanceof ApiError ? err.problem : {});
    } finally {
      setBusy(false);
    }
  }

  const stateText = busy
    ? t("healthReport.llm.saving")
    : t(value ? "upload.llm.on" : "upload.llm.off");
  const title =
    problem &&
    typeof problem === "object" &&
    "title" in problem &&
    typeof problem.title === "string"
      ? problem.title
      : t("components.errorState.title");

  return (
    <section
      aria-labelledby="health-llm-title"
      className="rounded-panel border border-line bg-panel p-4"
    >
      <h2 id="health-llm-title" className="text-title font-semibold">
        {t("healthReport.llm.title")}
      </h2>
      <p className="mt-1 text-dense text-fg-muted">{t("healthReport.llm.intro")}</p>
      {canChange ? (
        <div className="mt-3 flex min-h-target flex-wrap items-center gap-3">
          <button
            type="button"
            role="switch"
            data-testid="health-llm-toggle"
            aria-checked={value}
            aria-labelledby={labelId}
            aria-describedby={descId}
            aria-busy={busy || undefined}
            aria-disabled={busy || undefined}
            onClick={() => {
              if (!busy) void send(!value);
            }}
            className={cn(
              "focus-ring relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-line-strong transition-colors motion-reduce:transition-none",
              value ? "bg-accent" : "bg-line-strong",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "inline-block h-5 w-5 rounded-full bg-canvas shadow-low transition-transform motion-reduce:transition-none",
                value ? "translate-x-5" : "translate-x-0.5",
              )}
            />
          </button>
          <span id={labelId} className="text-body">
            {t("healthReport.llm.switchLabel")}
          </span>
        </div>
      ) : null}
      <p data-testid="health-llm-state" className="mt-2 text-body">
        {stateText}
      </p>
      <div id={descId} className="mt-2 flex flex-col gap-1 text-dense text-fg-muted">
        <p>{t("healthReport.llm.disclosure")}</p>
        <p>{t("healthReport.llm.futureOnly")}</p>
      </div>
      <a
        href="/privacy#ai"
        className="focus-ring mt-1 inline-flex min-h-target items-center rounded-chip text-dense text-accent underline lg:min-h-6"
      >
        {t("healthReport.llm.privacyLink")}
      </a>
      {canChange ? null : <p className="mt-2 text-dense">{t("healthReport.llm.ownerOnly")}</p>}
      {problem !== undefined ? (
        <div ref={errorRef} data-testid="health-llm-error" className="mt-3">
          <ErrorState
            problem={problem}
            lead={t("healthReport.llm.saveFailed", { title })}
            assertive
            headingLevel={3}
            memberRole="owner"
            onRetry={() => void send(!value, true)}
            retrying={busy}
          />
        </div>
      ) : null}
      <Announce message={announce} />
    </section>
  );
}
