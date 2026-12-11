import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { panelApi, type PanelLanguages, type TranslationChanges, type Translations } from "../api";

let languagesRequest: Promise<PanelLanguages> | null = null;

/** Content languages: the main one and those the editor translates into. One request per visit. */
export function useContentLanguages() {
  const [languages, setLanguages] = useState<PanelLanguages | null>(null);
  useEffect(() => {
    languagesRequest ??= panelApi.languages().catch((failure) => { languagesRequest = null; throw failure; });
    let alive = true;
    languagesRequest.then((value) => alive && setLanguages(value)).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return languages;
}

/**
 * Translations being edited: what the server has plus what was changed here.
 * Only changes are sent; an empty text gives the field back to machine translation.
 */
export function useTranslationDraft(saved: Translations | undefined) {
  const [changes, setChanges] = useState<TranslationChanges>({});
  const value = useCallback((language: string, field: string) =>
    changes[language]?.[field] ?? saved?.[language]?.[field]?.text ?? "", [changes, saved]);
  const manual = useCallback((language: string, field: string) =>
    changes[language]?.[field] !== undefined ? changes[language][field].trim() !== "" : Boolean(saved?.[language]?.[field]?.manual), [changes, saved]);
  const set = useCallback((language: string, field: string, text: string) =>
    setChanges((current) => ({ ...current, [language]: { ...current[language], [field]: text } })), []);
  const reset = useCallback(() => setChanges({}), []);
  return { changes, hasChanges: Object.keys(changes).length > 0, value, manual, set, reset };
}

/** Language tabs over an editor: the main language edits the original, others edit translations. */
export function LanguageTabs({ languages, value, onChange }: {
  languages: PanelLanguages | null;
  value: string;
  onChange: (code: string) => void;
}) {
  const { t } = useTranslation("panel");
  if (!languages || languages.targets.length === 0) return null;
  const items = [{ code: languages.default, name: languages.default.toUpperCase() }, ...languages.targets.map((item) => ({ code: item.code, name: item.code.toUpperCase() }))];
  return (
    <div className="lang-tabs" role="group" aria-label={t("translations.language")}>
      {items.map((item, index) => (
        <button key={item.code} type="button" className={`chip${value === item.code ? " is-active" : ""}`} aria-pressed={value === item.code} onClick={() => onChange(item.code)}>
          {item.name}{index === 0 && <em>{t("translations.original")}</em>}
        </button>
      ))}
    </div>
  );
}

/** A small mark next to a translated field: written by hand or machine translated. */
export function TranslationMark({ manual, empty }: { manual: boolean; empty: boolean }) {
  const { t } = useTranslation("panel");
  if (empty) return <em className="tr-mark tr-mark--empty">{t("translations.missing")}</em>;
  return <em className={`tr-mark${manual ? " tr-mark--manual" : ""}`}>{manual ? t("translations.manual") : t("translations.auto")}</em>;
}
