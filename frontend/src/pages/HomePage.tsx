import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api/client";
import type { Faq, Service } from "../api/types";
import { LocalLink } from "../components/LocalLink";
import { useSite } from "../store/site";

/**
 * Starter home page. Everything on it comes from the admin (Site settings, Services, FAQ),
 * so it works in every language. Replace it with your own design.
 */
export function HomePage() {
  const { t, i18n } = useTranslation();
  const { settings } = useSite();
  const [services, setServices] = useState<Service[]>([]);
  const [faqs, setFaqs] = useState<Faq[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    api.services(controller.signal).then(setServices).catch(() => undefined);
    api.faqs(controller.signal).then(setFaqs).catch(() => undefined);
    return () => controller.abort();
  }, [i18n.language]);

  return (
    <>
      <section className="hero">
        <div className="wrap">
          <span className="eyebrow">{settings?.tagline || t("home.eyebrow")}</span>
          <h1>{settings?.site_name || t("meta.title")}</h1>
          <p className="lead">{settings?.description || t("home.lead")}</p>
          <div className="hero__actions">
            <LocalLink to="/shop" className="button">{t("home.toShop")}</LocalLink>
            <LocalLink to="/contact" className="button button--ghost">{t("home.toContact")}</LocalLink>
          </div>
        </div>
      </section>

      {services.length > 0 && (
        <section className="section">
          <div className="wrap">
            <h2>{t("home.services")}</h2>
            <div className="cards">
              {services.map((service) => (
                <article key={service.slug} className="card">
                  <h3>{service.name}</h3>
                  {service.description && <p>{service.description}</p>}
                  <LocalLink to={`/contact?service=${service.slug}`} className="link">{t("home.ask")} →</LocalLink>
                </article>
              ))}
            </div>
          </div>
        </section>
      )}

      {faqs.length > 0 && (
        <section className="section">
          <div className="wrap">
            <h2>{t("home.faq")}</h2>
            <div className="faq">
              {faqs.map((faq) => (
                <details key={faq.id}>
                  <summary>{faq.question}</summary>
                  <p>{faq.answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      )}
    </>
  );
}
