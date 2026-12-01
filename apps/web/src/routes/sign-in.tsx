// Sign in (M1-07, docs/design/screens/sign-in-and-invite.md "Thin slice").
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { LegalLinks } from "../app/public";
import { ME_KEY, safeNext } from "../app/session";
import { PageHeading } from "../app/ui";
import { ErrorState } from "../components/ErrorState";
import { IconFail } from "../components/icons";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { useT } from "../i18n";
import { ApiError, api, setCsrfToken } from "../lib/api";

/** The centred 400px column of the sign-in and invite pages. */
export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  const t = useT();
  return (
    <main
      id="main"
      className="mx-auto w-full max-w-[400px] px-4 pb-12 pt-8 md:pt-[15vh] lg:pt-[20vh]"
    >
      <p className="text-title font-semibold">{t("app.name")}</p>
      <p className="mt-1 text-dense text-fg-muted">{t("signIn.page.statement")}</p>
      <div className="mt-6 rounded-panel border border-line bg-panel p-4 md:p-6">
        <PageHeading>{title}</PageHeading>
        {children}
      </div>
      <p className="mt-4 text-dense text-fg-muted">{t("signIn.page.inviteOnly")}</p>
      <p className="mt-1 text-dense text-fg-muted">{t("signIn.page.retention")}</p>
      <LegalLinks className="mt-4 flex justify-center text-dense" />
    </main>
  );
}

/** Password field with the show/hide toggle (a 44 x 44 button inside the input's right edge). */
export function PasswordInput(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: "current-password" | "new-password";
  error?: string;
  hint?: string;
  readOnly?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  id?: string;
}) {
  const t = useT();
  const [shown, setShown] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <Input
        ref={props.inputRef}
        label={props.label}
        {...(props.id ? { id: props.id } : {})}
        type={shown ? "text" : "password"}
        autoComplete={props.autoComplete}
        value={props.value}
        readOnly={props.readOnly}
        onChange={(e) => props.onChange(e.target.value)}
        {...(props.error ? { error: props.error } : {})}
        {...(props.hint ? { hint: props.hint } : {})}
      />
      <Button
        variant="ghost"
        size="sm"
        className="self-end"
        aria-pressed={shown}
        onClick={() => setShown((s) => !s)}
      >
        {shown ? t("signIn.form.hidePassword") : t("signIn.form.showPassword")}
      </Button>
    </div>
  );
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function SignInPage() {
  const t = useT();
  const search = useSearch({ strict: false }) as { next?: string; notice?: string };
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [problem, setProblem] = useState<unknown>(undefined);
  const summary = useRef<HTMLDivElement>(null);

  const emailError = !submitted
    ? undefined
    : email.trim() === ""
      ? t("signIn.error.emailRequired")
      : EMAIL.test(email.trim())
        ? undefined
        : t("signIn.error.emailInvalid");
  const passwordError =
    submitted && password === "" ? t("signIn.error.passwordRequired") : undefined;

  useEffect(() => {
    if ((mismatch || (submitted && (emailError || passwordError))) && summary.current) {
      summary.current.focus();
    }
  }, [mismatch, submitted, emailError, passwordError]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    setMismatch(false);
    setProblem(undefined);
    if (email.trim() === "" || !EMAIL.test(email.trim()) || password === "") return;
    setBusy(true);
    try {
      const me = await api.login(email.trim(), password);
      setCsrfToken(me.csrfToken);
      qc.setQueryData(ME_KEY, me);
      await navigate({ to: safeNext(search.next) });
    } catch (err) {
      setPassword("");
      if (err instanceof ApiError && err.status === 401) {
        setSubmitted(false); // the cleared password is ours, not a field error
        setMismatch(true);
      } else setProblem(err instanceof ApiError ? err.problem : {});
    } finally {
      setBusy(false);
    }
  }

  const fieldErrors = [
    emailError ? { id: "email", text: emailError } : null,
    passwordError ? { id: "password", text: passwordError } : null,
  ].filter((x): x is { id: string; text: string } => x !== null);

  return (
    <AuthLayout title={t("signIn.page.title")}>
      {search.notice === "accepted" ? (
        <p
          role="status"
          className="mt-3 rounded-control border border-st-pass-line bg-st-pass-bg p-3 text-dense"
        >
          {t("signIn.invite.acceptedSignIn")}
        </p>
      ) : null}
      {search.notice === "ended" ? (
        <p role="status" className="mt-3 rounded-control border border-line-strong p-3 text-dense">
          {t("signIn.error.sessionEnded")}
        </p>
      ) : null}
      <form
        noValidate
        onSubmit={submit}
        aria-busy={busy || undefined}
        className="mt-4 flex flex-col gap-4"
      >
        {mismatch || fieldErrors.length > 0 ? (
          <div
            ref={summary}
            tabIndex={-1}
            role="alert"
            className="rounded-control border border-st-fail-line bg-st-fail-bg p-3 text-dense outline-none"
          >
            {mismatch ? (
              <p className="flex items-start gap-2">
                <IconFail aria-hidden="true" className="mt-0.5 shrink-0 text-st-fail" />
                <span>{t("signIn.error.mismatch")}</span>
              </p>
            ) : (
              <>
                <p>{t("signIn.form.errorSummary")}</p>
                <ul className="mt-1 list-disc pl-5">
                  {fieldErrors.map((f) => (
                    <li key={f.id}>
                      <a
                        className="focus-ring inline-flex min-h-6 items-center underline"
                        href={`#signin-${f.id}`}
                      >
                        {f.text}
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        ) : null}
        {problem !== undefined ? <ErrorState problem={problem} assertive headingLevel={2} /> : null}
        <Input
          id="signin-email"
          label={t("signIn.form.email")}
          type="email"
          autoComplete="username"
          value={email}
          readOnly={busy}
          onChange={(e) => setEmail(e.target.value)}
          {...(emailError ? { error: emailError } : {})}
        />
        <PasswordInput
          id="signin-password"
          label={t("signIn.form.password")}
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          readOnly={busy}
          {...(passwordError ? { error: passwordError } : {})}
        />
        <Button type="submit" loading={busy} className="w-full">
          {busy ? t("signIn.form.submitting") : t("signIn.form.submit")}
        </Button>
        <p className="text-dense text-fg-muted">{t("signIn.form.forgotThin")}</p>
      </form>
    </AuthLayout>
  );
}
