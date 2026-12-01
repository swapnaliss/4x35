// Small app-level helpers shared by the M1-07 screens: page heading with focus on arrival, document
// title, toasts across navigation, formatting, the copy-hash button and the live region.
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { IconCopy } from "../components/icons";
import { Button } from "../components/ui/Button";
import { Toast, ToastProvider, type ToastVariant } from "../components/ui/Toast";
import { i18n, t, useT } from "../i18n";
import { cn } from "../lib/cn";

/** `h1` that takes focus when its page opens (route change), and sets `document.title`. */
export function PageHeading({ children, title }: { children: ReactNode; title?: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  const text = title ?? (typeof children === "string" ? children : "");
  useEffect(() => {
    if (text) document.title = t("app.documentTitle", { page: text });
  }, [text]);
  useEffect(() => {
    ref.current?.focus({ preventScroll: false });
  }, []);
  return (
    <h1 ref={ref} tabIndex={-1} className="text-headline font-semibold outline-none">
      {children}
    </h1>
  );
}

interface ToastItem {
  id: number;
  title: string;
  variant: ToastVariant;
}
const ToastContext = createContext<(title: string, variant?: ToastVariant) => void>(() => {});

/** One toast region for the app; `useToast()` shows a toast that survives a navigation. */
export function AppToasts({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const show = useCallback((title: string, variant: ToastVariant = "success") => {
    const id = next.current++;
    setItems((xs) => [...xs, { id, title, variant }]);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      <ToastProvider>
        {children}
        {items.map((it) => (
          <Toast
            key={it.id}
            variant={it.variant}
            title={it.title}
            onOpenChange={(open) => {
              if (!open) setItems((xs) => xs.filter((x) => x.id !== it.id));
            }}
          />
        ))}
      </ToastProvider>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

export function formatTime(iso: string): string {
  return new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(iso),
  );
}

export function formatClock(d: Date): string {
  return new Intl.DateTimeFormat(i18n.language, { timeStyle: "medium" }).format(d);
}

/**
 * A size and a limit that never read the same when they differ: rounded units first, exact bytes
 * when rounding would make them equal ("10 MB. The limit is 10 MB" contradicts itself).
 */
export function formatSizeAgainst(size: number, limit: number): { size: string; limit: string } {
  const s = formatBytes(size);
  const l = formatBytes(limit);
  if (s !== l || size === limit) return { size: s, limit: l };
  const exact = (n: number) =>
    new Intl.NumberFormat(i18n.language, {
      style: "unit",
      unit: "byte",
      unitDisplay: "long",
    }).format(n);
  return { size: exact(size), limit: exact(limit) };
}

export function formatBytes(n: number): string {
  const units = ["byte", "kilobyte", "megabyte"] as const;
  let v = n;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return new Intl.NumberFormat(i18n.language, {
    style: "unit",
    unit: units[u],
    unitDisplay: "short",
    maximumFractionDigits: u === 0 ? 0 : 1,
  }).format(v);
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat(i18n.language).format(n);
}

/** First 12 characters of a SHA-256, the short form every screen shows. */
export const shortHash = (sha: string) => sha.slice(0, 12);

/** The short hash in mono with a copy button that copies all 64 characters. */
export function HashWithCopy({
  sha256,
  label,
  copyLabel,
  copiedMessage,
}: {
  sha256: string;
  /** e.g. "SHA-256 starting {{hash}}" (already translated). */
  label: string;
  copyLabel: string;
  copiedMessage: string;
}) {
  const [announce, setAnnounce] = useState("");
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <code className="font-code text-dense break-all">
        <span aria-hidden="true">{shortHash(sha256)}</span>
        <span className="sr-only">{label}</span>
      </code>
      <Button
        variant="ghost"
        size="sm"
        aria-label={copyLabel}
        onClick={() => {
          void navigator.clipboard?.writeText(sha256).then(
            () => setAnnounce(copiedMessage),
            () => setAnnounce(""),
          );
        }}
      >
        <IconCopy aria-hidden="true" />
      </Button>
      <span role="status" className="sr-only">
        {announce}
      </span>
    </span>
  );
}

/** A polite live region that announces `message` once each time it changes. */
export function Announce({ message }: { message: string }) {
  return (
    <div role="status" aria-live="polite" className="sr-only">
      {message}
    </div>
  );
}

export function Panel({
  children,
  className,
  labelledBy,
  id,
  busy,
}: {
  children: ReactNode;
  className?: string;
  labelledBy?: string;
  id?: string;
  busy?: boolean;
}) {
  return (
    <section
      id={id}
      aria-labelledby={labelledBy}
      aria-busy={busy || undefined}
      className={cn("rounded-panel border border-line bg-panel p-4 md:p-5", className)}
    >
      {children}
    </section>
  );
}

/** Pauses work while the tab is hidden (polling, M1-07 specs). */
export function useVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  useEffect(() => {
    const on = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return visible;
}

/** Translated role word in a sentence ("owner", "reviewer"). */
export function useRoleWord() {
  const tr = useT();
  return useMemo(
    () => (role: string) =>
      role === "owner" ? tr("signIn.invite.roleOwner") : tr("signIn.invite.roleReviewer"),
    [tr],
  );
}

const LAST_WORKSPACE = "4x35.lastWorkspace";
export function rememberWorkspace(id: string): void {
  try {
    localStorage.setItem(LAST_WORKSPACE, id);
  } catch {
    // storage blocked: the first membership is used instead
  }
}
export function lastWorkspace(): string | undefined {
  try {
    return localStorage.getItem(LAST_WORKSPACE) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Codes in running text (pack ids, ISO element names) set in mono and never broken across lines. */
// M3-01: the API tokens screen adds the header name, the scheme and the scope codes. M2-05: any
// `<pack>@<version>` (the mapping screen offers every rule pack).
const CODE_TOKENS =
  /(\b[a-z][a-z0-9-]*@\d+\.\d+\.\d+|\bTwnNm\b|\bCtry\b|\bAuthorization\b|\bBearer\b|\b(?:batches|records):[a-z_]+)/;
export function WithCode({ text }: { text: string }) {
  return (
    <>
      {text.split(CODE_TOKENS).map((part, i) =>
        i % 2 === 1 ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts are positional
          <code key={i} className="font-code whitespace-nowrap">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}
