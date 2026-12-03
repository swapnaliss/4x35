import i18next, { type i18n as I18n } from "i18next";
import { useCallback, useSyncExternalStore } from "react";
import en from "./en.json";

/** Dotted paths to every string leaf of the message catalogue, e.g. `status.pass.label`. */
type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

export type MessageKey = Leaves<typeof en>;
export type MessageValues = Record<string, string | number>;

export const i18n: I18n = i18next.createInstance();

// Synchronous init: the `en` catalogue is bundled, so the first render already has its strings.
void i18n.init({
  lng: "en",
  fallbackLng: "en",
  supportedLngs: ["en", "en-XA"],
  resources: { en: { translation: en } },
  initAsync: false,
  interpolation: { escapeValue: false }, // React escapes text nodes itself.
  returnNull: false,
});

/** Locales other than `en` that a `?lng=` query can select (M3-10: the en-XA pseudo-locale only). */
export const PSEUDO_LOCALE = "en-XA";
const LNG_KEY = "4x35.lng";

/** The locale asked for by `?lng=` (remembered for the tab, so reloads keep it), else `en`. */
export function requestedLocale(search: string, remembered: string | null): string {
  const asked = new URLSearchParams(search).get("lng");
  if (asked === PSEUDO_LOCALE || asked === "en") return asked;
  return remembered === PSEUDO_LOCALE ? PSEUDO_LOCALE : "en";
}

/** Loads the pseudo-locale on demand (kept out of the main bundle) and switches to it. */
export async function startLocale(search: string): Promise<void> {
  let remembered: string | null = null;
  try {
    remembered = sessionStorage.getItem(LNG_KEY);
  } catch {
    // Storage blocked: the query alone decides.
  }
  const lng = requestedLocale(search, remembered);
  try {
    sessionStorage.setItem(LNG_KEY, lng);
  } catch {
    // Storage blocked: nothing to remember.
  }
  if (lng !== PSEUDO_LOCALE) return;
  const xa = (await import("./en-XA.json")).default;
  i18n.addResourceBundle(PSEUDO_LOCALE, "translation", xa);
  await i18n.changeLanguage(PSEUDO_LOCALE);
  document.documentElement.lang = PSEUDO_LOCALE;
}

/** Translates a typed key outside React (tests, non-component helpers). */
export function t(key: MessageKey, values?: MessageValues): string {
  return i18n.t(key, values ?? {});
}

function subscribe(onChange: () => void): () => void {
  i18n.on("languageChanged", onChange);
  return () => i18n.off("languageChanged", onChange);
}

/** The React binding: re-renders on a language change and returns a typed `t`. */
export function useT(): (key: MessageKey, values?: MessageValues) => string {
  const lng = useSyncExternalStore(
    subscribe,
    () => i18n.language,
    () => i18n.language,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: lng is the re-render trigger
  return useCallback((key: MessageKey, values?: MessageValues) => t(key, values), [lng]);
}
