import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./locales/en.json";
import ru from "./locales/ru.json";

/**
 * The team panel has its own language, independent of the site: English or Russian.
 * The choice is kept in the browser. Add a language: put <code>.json next to en.json
 * and list it in PANEL_LANGUAGES.
 */
export const PANEL_LANGUAGES = [
  { code: "en", name: "EN", title: "English" },
  { code: "ru", name: "RU", title: "Русский" },
] as const;
export type PanelLanguage = (typeof PANEL_LANGUAGES)[number]["code"];

const STORAGE_KEY = "panel-language";

function initial(): PanelLanguage {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (PANEL_LANGUAGES.some((item) => item.code === stored)) return stored as PanelLanguage;
  } catch {
    // no storage: pick by the browser
  }
  return navigator.language?.toLowerCase().startsWith("ru") ? "ru" : "en";
}

// Russian must have every key of English (the build fails otherwise).
const russian: typeof en = ru;

export const panelI18n = i18next.createInstance();
panelI18n.use(initReactI18next).init({
  resources: { en: { panel: en }, ru: { panel: russian } },
  lng: initial(),
  fallbackLng: "en",
  ns: ["panel"],
  defaultNS: "panel",
  interpolation: { escapeValue: false },
});

export function setPanelLanguage(language: PanelLanguage) {
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // the choice lasts until reload
  }
  return panelI18n.changeLanguage(language);
}

/** Locale for dates and numbers in the panel. */
export const panelLocale = () => (panelI18n.language === "ru" ? "ru-RU" : "en-GB");

/** Panel texts outside React components (dates, sizes, page names). */
export const panelT = panelI18n.getFixedT(null, "panel");
