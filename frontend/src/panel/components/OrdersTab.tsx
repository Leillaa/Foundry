import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { LeadStatus } from "../../api/types";
import { PanelLocked, panelApi, type PanelLead } from "../api";
import { panelLocale } from "../i18n";
import { useMoney } from "./money";

const STATUSES: LeadStatus[] = ["new", "in_progress", "done", "rejected"];

type Filter = LeadStatus | "all";
type Kind = "all" | "request" | "shop";

/**
 * Orders: everything that came from the site — request forms and shop carts. On top, statuses
 * with counters; every order has contacts, the text, cart items, extra form fields, the client's
 * files (temporary links), a status switch and a private note.
 */
export function OrdersTab({ onLocked, onNewCount, focus, onFocusClear, onTask }: {
  onLocked: () => void;
  onNewCount: (count: number) => void;
  /** Show one order: came here from a task. */
  focus: number | null;
  onFocusClear: () => void;
  onTask: (lead: PanelLead) => void;
}) {
  const { t } = useTranslation("panel");
  const [leads, setLeads] = useState<PanelLead[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("new");
  const [kind, setKind] = useState<Kind>("all");
  const [query, setQuery] = useState("");
  // An order whose status changed stays in place until the filter changes, instead of vanishing.
  const [pinned, setPinned] = useState<number[]>([]);
  useEffect(() => setPinned([]), [filter, kind]);

  const handle = useCallback((failure: unknown) => {
    if (failure instanceof PanelLocked) onLocked();
    else setFailed(true);
  }, [onLocked]);

  const load = useCallback(() => {
    setFailed(false);
    panelApi.leads().then(setLeads).catch(handle);
  }, [handle]);

  useEffect(load, [load]);
  useEffect(() => onNewCount(leads?.filter((lead) => lead.status === "new").length ?? 0), [leads, onNewCount]);

  const ofKind = useMemo(() => (leads ?? []).filter((lead) => kind === "all" || lead.kind === kind), [leads, kind]);
  const countOf = (status: Filter) => ofKind.filter((lead) => status === "all" || lead.status === status).length;
  const visible = useMemo(() => {
    if (focus !== null) return (leads ?? []).filter((lead) => lead.id === focus);
    const words = query.trim().toLowerCase();
    return ofKind.filter((lead) => (filter === "all" || lead.status === filter || pinned.includes(lead.id))
      && (!words || [lead.name, lead.email, lead.phone, lead.contact, lead.description, lead.service_name, String(lead.id)].join(" ").toLowerCase().includes(words)));
  }, [leads, ofKind, filter, query, pinned, focus]);

  function replace(next: PanelLead) {
    setPinned((current) => (current.includes(next.id) ? current : [...current, next.id]));
    setLeads((current) => current?.map((lead) => (lead.id === next.id ? next : lead)) ?? null);
  }

  async function remove(lead: PanelLead) {
    if (!window.confirm(t("orders.confirmDelete", { id: lead.id, name: lead.name }))) return;
    try {
      await panelApi.deleteLead(lead.id);
      setLeads((current) => current?.filter((item) => item.id !== lead.id) ?? null);
    } catch (failure) {
      handle(failure);
    }
  }

  return (
    <section className="sp-wrap studio-section">
      <div className="studio-toolbar">
        <div className="studio-filters" role="group" aria-label={t("orders.status")}>
          {[...STATUSES, "all" as const].map((item) => (
            <button type="button" key={item} className={`chip${filter === item ? " is-active" : ""}`} onClick={() => setFilter(item)} aria-pressed={filter === item}>
              {t(`orders.filters.${item}`)} <span className="chip__count">{countOf(item)}</span>
            </button>
          ))}
        </div>
        <div className="studio-toolbar__tools">
          <label className="studio-select">
            <span className="visually-hidden">{t("orders.kind")}</span>
            <select value={kind} onChange={(event) => setKind(event.target.value as Kind)}>
              {(["all", "request", "shop"] as const).map((item) => <option key={item} value={item}>{t(`orders.kinds.${item}`)}</option>)}
            </select>
          </label>
          <label className="search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
            <input type="search" placeholder={t("orders.searchPlaceholder")} aria-label={t("orders.search")} value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <button type="button" className="chip" onClick={load}>{t("common.refresh")}</button>
        </div>
      </div>

      {failed && <p className="studio-error" role="alert">{t("orders.loadFailed")} <button type="button" className="link-btn" onClick={load}>{t("common.retry")}</button></p>}
      {leads === null && !failed && <div className="studio-empty"><span className="spinner" /></div>}
      {focus !== null && (
        <p className="studio-focus">{t("orders.focused", { id: focus })} <button type="button" className="chip" onClick={onFocusClear}>{t("orders.showAll")}</button></p>
      )}
      {leads && visible.length === 0 && <p className="studio-empty">{query ? t("common.nothingFound") : t("common.empty")}</p>}

      <div className="studio-orders">
        {visible.map((lead) => <OrderCard key={lead.id} lead={lead} onChange={replace} onDelete={() => remove(lead)} onError={handle} onTask={() => onTask(lead)} />)}
      </div>
    </section>
  );
}

function OrderCard({ lead, onChange, onDelete, onError, onTask }: {
  lead: PanelLead;
  onTask: () => void;
  onChange: (lead: PanelLead) => void;
  onDelete: () => void;
  onError: (failure: unknown) => void;
}) {
  const { t, i18n } = useTranslation("panel");
  const money = useMoney();
  const [note, setNote] = useState(lead.manager_note);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<"" | "status" | "note" | "saved">("");
  // A shop order starts with the cart lines (“Vase × 2”): they are shown above as a table already.
  const text = lead.items.length ? lead.description.split("\n\n").filter((block, index) => index > 0 || !block.split("\n").every((line) => /×\s*\d+$/.test(line))).join("\n\n") : lead.description;
  const long = text.split("\n").length > 8 || text.length > 600;
  const extra = Object.entries(lead.extra ?? {}).filter(([, value]) => value !== "" && value !== null && value !== undefined);

  async function save(data: Partial<Pick<PanelLead, "status" | "manager_note">>, what: "status" | "note") {
    setSaving(what);
    try {
      onChange(await panelApi.updateLead(lead.id, data));
      setSaving(what === "note" ? "saved" : "");
    } catch (failure) {
      setSaving("");
      onError(failure);
    }
  }

  const date = new Date(lead.created_at);
  const locale = panelLocale();

  return (
    <article className={`studio-order studio-order--${lead.status}`}>
      <header className="studio-order__head">
        <b className="studio-order__num">#{lead.id}</b>
        <span className="studio-order__service">{lead.kind === "shop" ? t("orders.kinds.shop") : lead.service_name || t("orders.kinds.request")}</span>
        <time dateTime={lead.created_at}>{date.toLocaleDateString(locale)} · {date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}</time>
        <label className={`studio-status studio-status--${lead.status}`}>
          <span className="visually-hidden">{t("orders.status")}</span>
          <select value={lead.status} disabled={saving === "status"} onChange={(event) => save({ status: event.target.value as LeadStatus }, "status")}>
            {STATUSES.map((status) => <option key={status} value={status}>{t(`orders.statuses.${status}`)}</option>)}
          </select>
        </label>
      </header>

      <div className="studio-order__body">
        <div className="studio-order__client">
          <span className="studio-order__name">{lead.name}</span>
          {lead.email && <a href={`mailto:${lead.email}`}>{lead.email}</a>}
          {lead.phone && <a href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`}>{lead.phone}</a>}
          {lead.contact && lead.contact !== lead.phone && lead.contact !== lead.email && <span>{lead.contact}</span>}
          {lead.account && <span className="studio-order__tag">{t("orders.hasAccount")}</span>}
          {lead.language && lead.language !== i18n.language && <span className="studio-order__tag">{t("orders.language", { code: lead.language.toUpperCase() })}</span>}
          {lead.delivery && (
            <span className="studio-order__delivery">
              <b>{lead.delivery_label}</b>
              {lead.delivery_address && <span>{lead.delivery_address}</span>}
            </span>
          )}
        </div>

        <div className="studio-order__main">
          {lead.items.length > 0 && (
            <ul className="studio-order__items">
              {lead.items.map((item, index) => (
                <li key={index}>
                  <span>{item.title}</span>
                  <span>× {item.quantity}</span>
                  <b>{item.price === null ? t("orders.onRequest") : money(item.price * item.quantity)}</b>
                </li>
              ))}
              {lead.total !== null && <li className="studio-order__total"><span>{t("orders.total")}</span><span /><b>{money(lead.total)}</b></li>}
            </ul>
          )}
          {extra.length > 0 && (
            <dl className="studio-order__extra">
              {extra.map(([key, value]) => (
                <div key={key}><dt>{key}</dt><dd>{typeof value === "object" ? JSON.stringify(value) : String(value)}</dd></div>
              ))}
            </dl>
          )}
          {text && (
            <div className={`studio-order__text${long && !open ? " is-clipped" : ""}`}>{text}</div>
          )}
          {long && <button type="button" className="link-btn" onClick={() => setOpen(!open)}>{open ? t("common.collapse") : t("common.showAll")}</button>}
          {lead.files.length > 0 && (
            <ul className="studio-order__files">
              {lead.files.map((file) => (
                <li key={file.id}>
                  <a href={file.url} target="_blank" rel="noreferrer" download={file.name}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11 M7.5 10.5 12 15l4.5-4.5 M5 19.5h14" /></svg>
                    {file.name}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="studio-order__note">
          <label className="studio-field">
            <span>{t("orders.note")}</span>
            <textarea rows={3} value={note} placeholder={t("orders.notePlaceholder")} onChange={(event) => { setNote(event.target.value); setSaving(""); }} />
          </label>
          <div className="studio-order__actions">
            <button type="button" className="chip" disabled={note === lead.manager_note || saving === "note"} onClick={() => save({ manager_note: note }, "note")}>
              {saving === "note" ? t("common.saving") : t("orders.saveNote")}
            </button>
            {saving === "saved" && note === lead.manager_note && <span className="studio-saved">{t("common.saved")}</span>}
            <button type="button" className="chip" onClick={onTask}>{t("orders.toTask")}</button>
            <button type="button" className="studio-danger" onClick={onDelete}>{t("common.delete")}</button>
          </div>
        </div>
      </div>
    </article>
  );
}
