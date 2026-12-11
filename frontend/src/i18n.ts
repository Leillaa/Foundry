import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import enJson from "./locales/en.json";
import type panelJson from "./panel/locales/en.json";

/**
 * Site languages.
 *
 * - Built-in languages are the JSON files in src/locales (en.json, ru.json…): add a file and
 *   the language is in the build. en.json is the reference for TypeScript keys.
 * - More languages can be added in the Django admin ("Site languages"): their dictionaries
 *   are loaded from /api/languages/<code>/.
 * - The main language (SITE_DEFAULT_LANGUAGE in .env) lives at the root of the site (/),
 *   the others at /<code>/.
 */
export type Language = string;
export interface LanguageInfo { code: Language; name: string; version: number }

const bundled = import.meta.glob<{ default: Record<string, unknown> }>("./locales/*.json", { eager: true });
const BUILTIN_BUNDLES: Record<string, Record<string, unknown>> = Object.fromEntries(
  Object.entries(bundled).map(([path, module]) => [path.match(/([a-z]{2})\.json$/)![1], module.default]),
);
const NATIVE: Record<string, string> = { en: "English", ru: "Русский", de: "Deutsch", es: "Español", fr: "Français", it: "Italiano", pl: "Polski", pt: "Português", uk: "Українська" };

/** Main language of the site; it comes from the server at start (loadLanguages). */
export let DEFAULT_LANGUAGE: Language = "en";
/** All site languages, the main one first. Filled at start before the first render. */
export let LANGUAGES: LanguageInfo[] = Object.keys(BUILTIN_BUNDLES).map((code) => ({ code, name: NATIVE[code] ?? code.toUpperCase(), version: 0 }));

declare module "i18next" {
  interface CustomTypeOptions {
    resources: { translation: typeof enJson; panel: typeof panelJson };
  }
}

const PREFIX_RE = /^\/([a-z]{2})(?=\/|$)/;

function isPrefixed(code: string | undefined): code is Language {
  return !!code && code !== DEFAULT_LANGUAGE && LANGUAGES.some((language) => language.code === code);
}

export function languageFromPath(pathname: string): Language {
  const code = PREFIX_RE.exec(pathname)?.[1];
  return isPrefixed(code) ? code : DEFAULT_LANGUAGE;
}

/** The address without the language prefix: /es/shop → /shop. */
export function stripLanguage(pathname: string): string {
  const code = PREFIX_RE.exec(pathname)?.[1];
  return isPrefixed(code) ? pathname.slice(code.length + 1) || "/" : pathname;
}

/** The same address in another language. The main language lives at the root, others under /<code>/. */
export function pathInLanguage(pathname: string, language: Language): string {
  const path = stripLanguage(pathname);
  if (language === DEFAULT_LANGUAGE) return path;
  return `/${language}${path === "/" ? "" : path}`;
}

const CHOSEN_LANGUAGE_KEY = "site-language";

/** Remembers the choice in the language switch: from then on it beats the browser language. */
export function rememberLanguage(language: Language) {
  try {
    localStorage.setItem(CHOSEN_LANGUAGE_KEY, language);
  } catch {
    // Browser storage may be off; then the choice is simply not remembered.
  }
}

function chosenLanguage(): Language | null {
  try {
    const stored = localStorage.getItem(CHOSEN_LANGUAGE_KEY);
    return LANGUAGES.find((language) => language.code === stored)?.code ?? null;
  } catch {
    return null;
  }
}

/** The first site language among the browser settings, or the main language. */
function browserLanguage(): Language {
  for (const tag of navigator.languages ?? []) {
    const match = LANGUAGES.find((language) => tag.toLowerCase().split("-")[0] === language.code);
    if (match) return match.code;
  }
  return DEFAULT_LANGUAGE;
}

/**
 * Language when the site opens:
 * 1. /<code>/ in the address: that language, and it is remembered;
 * 2. otherwise the language chosen before, or the browser one.
 */
function initialLanguage(): Language {
  const { pathname, search, hash } = window.location;
  const fromPath = languageFromPath(pathname);
  if (fromPath !== DEFAULT_LANGUAGE) {
    rememberLanguage(fromPath);
    return fromPath;
  }
  const language = chosenLanguage() ?? browserLanguage();
  if (language !== DEFAULT_LANGUAGE) window.history.replaceState(null, "", pathInLanguage(pathname, language) + search + hash);
  return language;
}

const loading = new Map<Language, Promise<void>>();

/** Loads the dictionary of a language added in the admin (built-in ones are in the build). */
export function ensureLanguage(language: Language): Promise<void> {
  if (i18n.hasResourceBundle(language, "translation")) return Promise.resolve();
  const info = LANGUAGES.find((item) => item.code === language);
  if (!info) return Promise.resolve();
  let promise = loading.get(language);
  if (!promise) {
    promise = fetch(`/api/languages/${language}/?v=${info.version}`)
      .then((response) => (response.ok ? response.json() : {}))
      .then((bundle) => { i18n.addResourceBundle(language, "translation", bundle, true, true); })
      .catch(() => { loading.delete(language); });
    loading.set(language, promise);
  }
  return promise;
}

i18n.use(initReactI18next).init({
  resources: Object.fromEntries(Object.entries(BUILTIN_BUNDLES).map(([code, bundle]) => [code, { translation: bundle }])),
  lng: "en",
  // What is missing in a translation is shown in English, then in the main language.
  fallbackLng: (code) => ["en", DEFAULT_LANGUAGE].filter((item) => item !== code),
  interpolation: { escapeValue: false },
  react: { transKeepBasicHtmlNodesFor: ["br", "b", "strong", "i", "em"] },
});

/**
 * Start: learn the site languages (with the ones enabled in the admin) and the main language,
 * pick the language by the address or preferences and load its dictionary.
 * If the server does not answer, the built-in languages stay.
 */
export async function loadLanguages(): Promise<void> {
  try {
    const response = await fetch("/api/languages/", { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(4000) });
    if (response.ok) {
      const data = (await response.json()) as { default: Language; languages: LanguageInfo[] };
      if (data?.default) DEFAULT_LANGUAGE = data.default;
      if (Array.isArray(data?.languages) && data.languages.length) LANGUAGES = data.languages;
    }
  } catch {
    // The site works without the list: in the built-in languages.
  }
  const language = initialLanguage();
  await ensureLanguage(language);
  await i18n.changeLanguage(language);
  document.documentElement.lang = language;
}

export default i18n;
