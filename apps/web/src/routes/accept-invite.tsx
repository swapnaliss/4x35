// Accept an invite (M1-07, docs/design/screens/sign-in-and-invite.md "Thin slice"). The link is
// `/invite#token=<token>`: the token rides in the fragment (never sent to a server), is read once,
// kept in memory, and removed from the address bar at once so it stays out of history.
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { ErrorState } from "../components/ErrorState";
import { Button } from "../components/ui/Button";
import { useT } from "../i18n";
import { ApiError, api } from "../lib/api";
import { AuthLayout, PasswordInput } from "./sign-in";

const MIN_PASSWORD = 12;
const TOKEN = /^[A-Za-z0-9_-]{20,256}$/;

/** Reads `#token=` once per page load and clears the fragment. */
function takeToken(): string | undefined {
  const hash = window.location.hash.replace(/^#/, "");
  const token = new URLSearchParams(hash).get("token") ?? undefined;
  if (hash) window.history.replaceState(window.history.state, "", window.location.pathname);
  return token && TOKEN.test(token) ? token : undefined;
}

let captured: { token: string | undefined } | undefined;

export function AcceptInvitePage() {
  const t = useT();
  const navigate = useNavigate();
  // Read before the first render; kept for this page's lifetime only (module memory, not storage).
  captured ??= { token: takeToken() };
  const [token, setToken] = useState(() => captured?.token);
  // A link opened in a tab that already shows this page arrives as a fragment change only.
  useEffect(() => {
    const onHash = () => {
      if (!window.location.hash.includes("token=")) return;
      captured = { token: takeToken() };
      setToken(captured.token);
      setGone(false);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState(false);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [problem, setProblem] = useState<unknown>(undefined);
  const field = useRef<HTMLInputElement>(null);

  if (!token) {
    return (
      <AuthLayout title={t("signIn.invite.titleThin")}>
        <p role="alert" className="mt-3 text-body">
          {t("signIn.invite.incomplete")}
        </p>
      </AuthLayout>
    );
  }
  if (gone) {
    return (
      <AuthLayout title={t("signIn.invite.titleThin")}>
        <p role="alert" className="mt-3 text-body">
          {t("signIn.invite.expiredThin")}
        </p>
      </AuthLayout>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setProblem(undefined);
    const tooShort = [...password.normalize("NFC")].length < MIN_PASSWORD;
    if (password === "" || tooShort) {
      setFieldError(
        password === ""
          ? t("signIn.error.passwordRequired")
          : t("signIn.error.passwordShort", { min: MIN_PASSWORD }),
      );
      field.current?.focus();
      return;
    }
    setFieldError(undefined);
    setBusy(true);
    try {
      const r = await api.acceptInvite(token ?? "", password);
      captured = undefined;
      await navigate({
        to: "/sign-in",
        search: { next: `/w/${r.workspaceId}`, notice: "accepted" },
      });
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      if (status === 410) setGone(true);
      else if (status === 422) {
        setFieldError(t("signIn.error.passwordWeak", { min: MIN_PASSWORD }));
        field.current?.focus();
      } else if (status === 401) {
        setPassword("");
        setFieldError(t("signIn.invite.wrongPassword"));
        field.current?.focus();
      } else setProblem(err instanceof ApiError ? err.problem : {});
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title={t("signIn.invite.titleThin")}>
      <p className="mt-3 text-body">{t("signIn.invite.bodyThin")}</p>
      <form
        noValidate
        onSubmit={submit}
        aria-busy={busy || undefined}
        className="mt-4 flex flex-col gap-4"
      >
        {problem !== undefined ? <ErrorState problem={problem} assertive headingLevel={2} /> : null}
        <ul className="text-dense text-fg-muted">
          <li>{t("signIn.invite.passwordRule", { min: MIN_PASSWORD })}</li>
          <li>{t("signIn.invite.passwordRuleEmail")}</li>
        </ul>
        <PasswordInput
          id="invite-password"
          inputRef={field}
          label={t("signIn.invite.password")}
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          readOnly={busy}
          {...(fieldError ? { error: fieldError } : {})}
        />
        <Button type="submit" loading={busy} className="w-full">
          {busy ? t("signIn.invite.accepting") : t("signIn.invite.submitThin")}
        </Button>
      </form>
    </AuthLayout>
  );
}
