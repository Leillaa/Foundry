import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { LANGUAGES, pathInLanguage, rememberLanguage } from "../i18n";

/** The site language: the same page in another language. Languages come from the server. */
export function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  if (LANGUAGES.length < 2) return null;

  return (
    <label className="lang-switch">
      <span className="visually-hidden">{t("nav.language")}</span>
      <select
        value={i18n.language}
        onChange={(event) => {
          rememberLanguage(event.target.value);
          navigate(pathInLanguage(location.pathname, event.target.value) + location.search);
        }}
      >
        {LANGUAGES.map((language) => <option key={language.code} value={language.code}>{language.code.toUpperCase()} · {language.name}</option>)}
      </select>
    </label>
  );
}
