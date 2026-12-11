import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { trackStep } from "../analytics";
import { api, errorText, leadForm } from "../api/client";
import type { Service } from "../api/types";
import { useAuth } from "../store/auth";
import { useSite } from "../store/site";

const MAX_FILES = 5;
const FORM_NAME = "contact";

/**
 * Starter contact form. It sends a request to /api/leads/: the team sees it in the panel
 * (Orders), with the service, files and any extra fields. Add your own fields to `extra`.
 */
export function ContactPage() {
  const { t, i18n } = useTranslation();
  const { settings } = useSite();
  const { account } = useAuth();
  const [params] = useSearchParams();
  const [services, setServices] = useState<Service[]>([]);
  const [form, setForm] = useState({ name: "", email: "", phone: "", service: params.get("service") ?? "", budget: "", message: "", website: "" });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api.services(controller.signal).then(setServices).catch(() => undefined);
    return () => controller.abort();
  }, [i18n.language]);

  useEffect(() => {
    if (account) setForm((current) => ({ ...current, name: current.name || account.name, email: current.email || account.email, phone: current.phone || account.phone }));
  }, [account]);

  const set = (field: keyof typeof form) => (event: { target: { value: string } }) => {
    trackStep("form", FORM_NAME);
    setForm({ ...form, [field]: event.target.value });
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const payload = {
      name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim(),
      service: form.service || null, description: form.message.trim(), website: form.website,
      // Extra fields land in the order as they are: the panel shows them as a list.
      extra: form.budget.trim() ? { [t("contact.budget")]: form.budget.trim() } : undefined,
    };
    try {
      if (files.length) await api.createLeadWithFiles(leadForm(payload, files));
      else await api.createLead(payload);
      trackStep("lead", FORM_NAME);
      setSent(true);
    } catch (failure) {
      setError(errorText(failure, t("form.failed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="section">
      <div className="wrap contact">
        <div className="contact__intro">
          <h1>{t("contact.title")}</h1>
          <p className="lead">{t("contact.lead")}</p>
          <ul className="contact__list">
            {settings?.email && <li><span>{t("form.email")}</span><a href={`mailto:${settings.email}`}>{settings.email}</a></li>}
            {settings?.phone && <li><span>{t("form.phone")}</span><a href={`tel:${settings.phone.replace(/[^+\d]/g, "")}`}>{settings.phone}</a></li>}
            {settings?.address && <li><span>{t("contact.address")}</span>{settings.address}</li>}
          </ul>
        </div>

        {sent ? (
          <div className="notice notice--ok contact__done">
            <b>{t("contact.sent")}</b>
            <p>{t("contact.sentText")}</p>
          </div>
        ) : (
          <form className="form card" onSubmit={submit}>
            <label className="field"><span>{t("form.name")}</span><input required maxLength={120} autoComplete="name" value={form.name} onChange={set("name")} /></label>
            <div className="form__row">
              <label className="field"><span>{t("form.email")}</span><input type="email" maxLength={254} autoComplete="email" value={form.email} onChange={set("email")} /></label>
              <label className="field"><span>{t("form.phone")}</span><input type="tel" maxLength={40} autoComplete="tel" value={form.phone} onChange={set("phone")} /></label>
            </div>
            {services.length > 0 && (
              <label className="field">
                <span>{t("contact.service")}</span>
                <select value={form.service} onChange={set("service")}>
                  <option value="">{t("contact.anyService")}</option>
                  {services.map((service) => <option key={service.slug} value={service.slug}>{service.name}</option>)}
                </select>
              </label>
            )}
            <label className="field"><span>{t("contact.budget")} <em>{t("form.optional")}</em></span><input maxLength={60} value={form.budget} onChange={set("budget")} /></label>
            <label className="field"><span>{t("contact.message")}</span><textarea rows={5} maxLength={5000} value={form.message} onChange={set("message")} /></label>
            <label className="field">
              <span>{t("contact.files")} <em>{t("contact.filesHint", { count: MAX_FILES })}</em></span>
              <input type="file" multiple onChange={(event) => setFiles(Array.from(event.target.files ?? []).slice(0, MAX_FILES))} />
            </label>
            <input className="trap" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website} onChange={set("website")} />
            {error && <p className="notice notice--error" role="alert">{error}</p>}
            <button type="submit" className="button" disabled={busy}>{busy ? t("form.sending") : t("contact.send")}</button>
            <p className="muted small">{t("form.contactNote")}</p>
          </form>
        )}
      </div>
    </section>
  );
}
