import { useTranslation } from "react-i18next";
import { LocalLink } from "../components/LocalLink";

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <section className="section not-found">
      <div className="wrap wrap--narrow">
        <span className="eyebrow">404</span>
        <h1>{t("notFound.title")}</h1>
        <p className="lead">{t("notFound.text")}</p>
        <LocalLink to="/" className="button">{t("notFound.home")}</LocalLink>
      </div>
    </section>
  );
}
